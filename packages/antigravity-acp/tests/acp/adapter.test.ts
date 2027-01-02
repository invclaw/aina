import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Adapter, formatQuotaError } from "../../src/acp/adapter";
import * as processUtils from "../../src/agy/process";
import { newSession } from "../../src/types/session";

interface MockUpstream {
  env: Record<string, string>;
  extraArgs: readonly string[];
  received: Array<{ method?: string; id?: unknown; params?: unknown }>;
  sendUpdate(sessionId: string, update: Record<string, unknown>): void;
  sendRequest(
    id: number,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown>;
  crash(code?: number): void;
}

function mockAgyAcp(options?: {
  onPrompt?: (
    msg: { id: unknown; params: Record<string, unknown> },
    upstream: MockUpstream,
  ) => void;
  mcpCapabilities?: Record<string, unknown>;
  initMeta?: Record<string, unknown>;
}): MockUpstream[] {
  const instances: MockUpstream[] = [];
  vi.spyOn(processUtils, "spawnAgyAcp").mockImplementation(((
    _binary: string,
    _cwd: string,
    env: Record<string, string>,
    extraArgs: readonly string[] = [],
  ) => {
    const clientToAgent = new PassThrough();
    const agentToClient = new PassThrough();
    const stderr = new PassThrough();
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    const received: Array<{ method?: string; id?: unknown; params?: unknown }> =
      [];
    const responseWaiters = new Map<number, (result: unknown) => void>();
    let sessionCounter = 0;

    const write = (payload: unknown) => {
      agentToClient.write(`${JSON.stringify(payload)}\n`);
    };

    const upstream: MockUpstream = {
      env,
      extraArgs,
      received,
      sendUpdate(sessionId, update) {
        write({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId, update },
        });
      },
      sendRequest(id, method, params) {
        return new Promise((resolve) => {
          responseWaiters.set(id, resolve);
          write({ jsonrpc: "2.0", id, method, params });
        });
      },
      crash(code = 1) {
        stderr.end("fatal crash");
        agentToClient.end();
        clientToAgent.end();
        resolveExit(code);
      },
    };
    instances.push(upstream);

    let buf = "";
    clientToAgent.on("data", (chunk: Buffer | string) => {
      buf += chunk.toString();
      let idx: number;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as {
          id?: unknown;
          method?: string;
          params?: Record<string, unknown>;
          result?: unknown;
        };
        if (
          msg.method === undefined &&
          typeof msg.id === "number" &&
          responseWaiters.has(msg.id)
        ) {
          const resolve = responseWaiters.get(msg.id)!;
          responseWaiters.delete(msg.id);
          resolve(msg.result);
          continue;
        }
        received.push(msg);
        if (msg.method === "initialize") {
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: 1,
              agentInfo: { name: "Antigravity ACP Server", version: "1.6.7" },
              agentCapabilities: {
                mcpCapabilities: options?.mcpCapabilities ?? { http: true },
                promptCapabilities: {
                  image: true,
                  audio: true,
                  embeddedContext: true,
                },
                sessionCapabilities: { fork: {}, resume: {}, load: {} },
                ...(options?.initMeta ? { _meta: options.initMeta } : {}),
              },
            },
          });
        } else if (msg.method === "session/new") {
          sessionCounter += 1;
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: `agy-conv-${sessionCounter}` },
          });
        } else if (
          msg.method === "session/resume" ||
          msg.method === "session/load"
        ) {
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: msg.params?.sessionId },
          });
        } else if (msg.method === "session/set_config_option") {
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { configOptions: [] },
          });
        } else if (msg.method === "session/prompt") {
          if (options?.onPrompt) {
            options.onPrompt(
              { id: msg.id, params: msg.params ?? {} },
              upstream,
            );
          } else {
            write({
              jsonrpc: "2.0",
              id: msg.id,
              result: { stopReason: "end_turn" },
            });
          }
        } else if (msg.id !== undefined) {
          write({ jsonrpc: "2.0", id: msg.id, result: {} });
        }
      }
    });

    const stream = ndJsonStream(
      Writable.toWeb(clientToAgent) as WritableStream<Uint8Array>,
      Readable.toWeb(agentToClient) as unknown as ReadableStream<Uint8Array>,
    );
    return {
      child: { kill: () => true } as never,
      stream,
      stderr,
      exited,
      spawnFailed: new Promise<never>(() => {}),
      getSpawnError: () => null,
      cleanup: () => {
        agentToClient.end();
        clientToAgent.end();
        resolveExit(0);
      },
    };
  }) as never);
  return instances;
}

describe("formatQuotaError", () => {
  test("formats the message, Error ID, and refresh time like the IDE", () => {
    const now = new Date(2026, 8, 16, 16, 41, 44).getTime();
    const text = formatQuotaError(
      {
        message: "",
        detail:
          "API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 7m11s.",
        stackTrace: "",
        id: "error-id-1",
      },
      now,
    );
    const refresh = new Date(2026, 8, 16, 16, 48, 55).toLocaleString("en-US");
    expect(text).toBe(
      "Individual quota reached. Please upgrade your subscription to increase your limits.\n\n" +
        "Error ID: error-id-1\n\n" +
        `Your plan's baseline quota will refresh on ${refresh}.`,
    );
  });
});

describe("formatQuotaError reset times", () => {
  const now = new Date(2026, 8, 16, 16, 41, 44).getTime();
  const format = (tail: string) =>
    formatQuotaError(
      {
        message: "",
        detail: `API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual quota reached. ${tail}`,
        stackTrace: "",
      },
      now,
    );

  test("counts days in the reset time", () => {
    const refresh = new Date(2026, 8, 17, 18, 44, 44).toLocaleString("en-US");
    expect(format("Resets in 1d2h3m.")).toBe(
      `Individual quota reached.\n\nYour plan's baseline quota will refresh on ${refresh}.`,
    );
  });

  test("keeps a reset time it cannot parse", () => {
    expect(format("Resets in about a week.")).toBe(
      "Individual quota reached. Resets in about a week.",
    );
  });
});

describe("Adapter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("cancel should handle non-existent session gracefully", () => {
    const adapter = new Adapter({
      workingDir: process.cwd(),
      binary: "agy",
      conversationsDir: "/tmp",
      skipNarration: false,
    });
    adapter.cancel("non-existent");
    adapter.dispose();
    expect(true).toBe(true);
  });

  test("runPrompt handles async ENOENT spawn failure cleanly without unhandled errors", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-enoent-test-"));
    try {
      const adapter = new Adapter({
        workingDir: tempDir,
        binary: path.join(tempDir, "missing-agy-binary"),
        conversationsDir: tempDir,
        skipNarration: false,
      });
      const client = { update: async () => {} };
      const outcome = await adapter.runPrompt(
        "s-missing",
        newSession(tempDir),
        "hello",
        client,
      );
      expect(outcome.error).toMatch(/failed to run agy:.*ENOENT/i);
      expect(outcome.hadUpdates).toBe(false);
      expect(adapter.hasActiveRun("s-missing")).toBe(false);
      adapter.dispose();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test("forwards mcpServers, _meta.antigravity.systemPrompt.append, updates, and reverse permission requests with rewritten sessionId", async () => {
    const instances = mockAgyAcp();
    const adapter = new Adapter({
      workingDir: "/workspace",
      binary: "agy",
      conversationsDir: "/tmp",
      skipNarration: false,
    });
    const updates: Array<{ sessionId: string; update: unknown }> = [];
    const permissionRequests: unknown[] = [];
    const client = {
      update: async (sessionId: string, update: unknown) => {
        updates.push({ sessionId, update });
      },
      requestPermission: async (params: unknown) => {
        permissionRequests.push(params);
        return { outcome: { outcome: "selected", optionId: "allow" } };
      },
    };

    try {
      const mcpServers = [
        {
          name: "bb-bridge",
          command: "/usr/bin/node",
          args: ["--mcp-stdio"],
          env: [],
        },
      ];
      const meta = {
        antigravity: {
          systemPrompt: { append: "Use render_ui when helpful." },
        },
      };
      const created = await adapter.newSession(
        {
          cwd: "/workspace",
          mcpServers,
          additionalDirectories: ["/extra"],
          _meta: meta,
        },
        client,
      );
      expect(created.agySessionId).toBe("agy-conv-1");
      adapter.registerRoute(
        "bb-sess-1",
        created.agySessionId,
        client,
        { cwd: "/workspace", mcpServers, additionalDirectories: ["/extra"] },
        true,
      );

      const newReq = instances[0]!.received.find(
        (m) => m.method === "session/new",
      );
      expect(newReq?.params).toEqual({
        cwd: "/workspace",
        mcpServers,
        additionalDirectories: ["/extra"],
        _meta: meta,
      });
      expect(instances[0]!.extraArgs).toContain(
        "--dangerously-skip-permissions",
      );

      instances[0]!.sendUpdate("agy-conv-1", {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi from agy acp" },
      });
      const permRes = await instances[0]!.sendRequest(
        99,
        "session/request_permission",
        {
          sessionId: "agy-conv-1",
          toolCall: { toolCallId: "tc-1", title: "Run" },
          options: [],
        },
      );
      expect(updates).toEqual([
        {
          sessionId: "bb-sess-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "hi from agy acp" },
          },
        },
      ]);
      expect(permissionRequests[0]).toMatchObject({ sessionId: "bb-sess-1" });
      expect(permRes).toEqual({
        outcome: { outcome: "selected", optionId: "allow" },
      });
    } finally {
      adapter.dispose();
    }
  });

  test("respawns agy acp and re-attaches via session/resume with saved mcpServers after an unexpected crash", async () => {
    const instances = mockAgyAcp();
    const adapter = new Adapter({
      workingDir: "/workspace",
      binary: "agy",
      conversationsDir: "/tmp",
      skipNarration: false,
    });
    const client = { update: async () => {} };
    const mcpServers = [{ name: "bb-bridge", command: "node", args: [] }];

    try {
      const created = await adapter.newSession(
        { cwd: "/workspace", mcpServers },
        client,
      );
      adapter.registerRoute(
        "bb-sess-1",
        created.agySessionId,
        client,
        { cwd: "/workspace", mcpServers },
        true,
      );

      instances[0]!.crash(1);
      await new Promise((r) => setTimeout(r, 30));

      const session = newSession("/workspace");
      session.conversationId = created.agySessionId;
      const outcome = await adapter.runPrompt(
        "bb-sess-1",
        session,
        "after crash",
        client,
      );
      expect(outcome.error).toBeUndefined();
      expect(instances).toHaveLength(2);
      const resumeReq = instances[1]!.received.find(
        (m) => m.method === "session/resume",
      );
      expect(resumeReq?.params).toMatchObject({
        sessionId: created.agySessionId,
        cwd: "/workspace",
        mcpServers,
      });
    } finally {
      adapter.dispose();
    }
  });
});
