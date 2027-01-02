// @ts-nocheck
import * as fs from "node:fs";
import { Agent as HttpAgent, request } from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Adapter } from "../../src/acp/adapter";
import type { AcpClient } from "../../src/acp/client";
import { SteerIpc, SteerQueue, steerIpcPath } from "../../src/acp/steering";
import * as processUtils from "../../src/agy/process";
import { newSession } from "../../src/types/session";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(
  predicate: () => boolean,
  timeout = 5000,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(15);
  }
  throw new Error("timed out");
}

function within<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function claimRawBody(
  socketPath: string,
  body: string,
  owner: string,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: "/claim?event=pre",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body).toString(),
          "x-agy-acp-owner": owner,
        },
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: data }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

function claimRaw(
  socketPath: string,
  conversationId: string,
  initialNumSteps: number,
  owner: string,
): Promise<{ status: number; body: string }> {
  return claimRawBody(
    socketPath,
    JSON.stringify({ conversationId, initialNumSteps }),
    owner,
  );
}

async function claim(
  socketPath: string,
  conversationId: string,
  initialNumSteps: number,
  owner: string,
): Promise<any> {
  const result = await claimRaw(
    socketPath,
    conversationId,
    initialNumSteps,
    owner,
  );
  if (result.status !== 200) throw new Error(`claim failed: ${result.status}`);
  return JSON.parse(result.body);
}

interface FakePromptCall {
  id: unknown;
  sessionId: string;
  prompt: unknown[];
  finish(stopReason?: "end_turn" | "cancelled"): void;
  fail(message: string): void;
}

interface FakeAcpHarness {
  env: Record<string, string>;
  prompts: FakePromptCall[];
  cancels: string[];
  emitUserChunk(sessionId: string, text: string): void;
  emitAgentChunk(sessionId: string, text: string): void;
  crash(code?: number): void;
}

function fakeAgyAcp() {
  const instances: FakeAcpHarness[] = [];
  vi.spyOn(processUtils, "spawnAgyAcp").mockImplementation(((
    _binary: string,
    _cwd: string,
    env: Record<string, string>,
  ) => {
    const clientToAgent = new PassThrough();
    const agentToClient = new PassThrough();
    const stderr = new PassThrough();
    let resolveExit!: (code: number) => void;
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });

    const write = (payload: unknown) => {
      agentToClient.write(`${JSON.stringify(payload)}\n`);
    };

    const prompts: FakePromptCall[] = [];
    const cancels: string[] = [];
    let sessionSeq = 0;

    const harness: FakeAcpHarness = {
      env,
      prompts,
      cancels,
      emitUserChunk(sessionId, text) {
        write({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "user_message_chunk",
              content: { type: "text", text },
            },
          },
        });
      },
      emitAgentChunk(sessionId, text) {
        write({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text },
            },
          },
        });
      },
      crash(code = 1) {
        stderr.end("crashed");
        agentToClient.end();
        clientToAgent.end();
        resolveExit(code);
      },
    };
    instances.push(harness);

    let buf = "";
    clientToAgent.on("data", (chunk: Buffer | string) => {
      buf += chunk.toString();
      let idx: number;
      while ((idx = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.method === "initialize") {
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: 1,
              agentInfo: { name: "Antigravity ACP Server", version: "1.6.7" },
              agentCapabilities: {
                mcpCapabilities: { http: true },
                sessionCapabilities: { fork: {}, resume: {}, load: {} },
              },
            },
          });
        } else if (msg.method === "session/new") {
          sessionSeq += 1;
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: `c${sessionSeq}` },
          });
        } else if (
          msg.method === "session/resume" ||
          msg.method === "session/load"
        ) {
          write({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: msg.params.sessionId },
          });
        } else if (msg.method === "session/set_config_option") {
          write({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } });
        } else if (msg.method === "session/cancel") {
          cancels.push(msg.params.sessionId);
          for (const p of prompts) {
            if (p.sessionId === msg.params.sessionId) {
              p.finish("cancelled");
            }
          }
        } else if (msg.method === "session/prompt") {
          let settled = false;
          prompts.push({
            id: msg.id,
            sessionId: msg.params.sessionId,
            prompt: msg.params.prompt,
            finish(stopReason = "end_turn") {
              if (settled) return;
              settled = true;
              write({ jsonrpc: "2.0", id: msg.id, result: { stopReason } });
            },
            fail(message: string) {
              if (settled) return;
              settled = true;
              write({
                jsonrpc: "2.0",
                id: msg.id,
                error: { code: -32603, message },
              });
            },
          });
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
  }) as any);
  return instances;
}

function clientFor(updates: any[]): AcpClient {
  return {
    update: async (_sessionId: string, update: any) => {
      updates.push(update);
    },
  } as unknown as AcpClient;
}

function tempSetup(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-steer-test-"));
  dirs.push(dir);
  return dir;
}

let dirs: string[] = [];
let adapters: Adapter[] = [];

function createAdapter(dir: string): Adapter {
  const adapter = new Adapter({
    workingDir: dir,
    binary: "agy",
    conversationsDir: dir,
    skipNarration: false,
  });
  adapters.push(adapter);
  return adapter;
}

afterEach(() => {
  for (const a of adapters.splice(0)) a.dispose();
  vi.restoreAllMocks();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

describe("steerIpcPath", () => {
  test("selects a Windows named pipe on win32 and a Unix socket elsewhere", () => {
    expect(steerIpcPath("win32", 4242, "abcd1234", "/tmp")).toBe(
      "\\\\.\\pipe\\agy-acp-steer-4242-abcd1234",
    );
    expect(steerIpcPath("linux", 4242, "abcd1234", "/tmp")).toBe(
      path.join("/tmp", "agy-acp-steer-4242-abcd1234.sock"),
    );
    expect(steerIpcPath("darwin", 4242, "abcd1234", "/var/tmp")).toBe(
      path.join("/var/tmp", "agy-acp-steer-4242-abcd1234.sock"),
    );
  });
});

describe("SteerIpc lifecycle", () => {
  test("closes cleanly with an active keep-alive client connection and removes the Unix socket", async () => {
    const queue = new SteerQueue();
    const ipc = await SteerIpc.create(
      "owner-1",
      queue,
      () => true,
      () => 0,
    );
    const agent = new HttpAgent({ keepAlive: true });
    try {
      const status = await new Promise<number>((resolve, reject) => {
        const body = JSON.stringify({
          conversationId: "c1",
          initialNumSteps: 0,
        });
        const req = request(
          {
            agent,
            socketPath: ipc.socketPath,
            path: "/claim?event=pre",
            method: "POST",
            headers: {
              "content-type": "application/json",
              "content-length": Buffer.byteLength(body).toString(),
              "x-agy-acp-owner": "owner-1",
              connection: "keep-alive",
            },
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve(res.statusCode ?? 0));
          },
        );
        req.on("error", reject);
        req.end(body);
      });
      expect(status).toBe(200);
      ipc.close();
      if (process.platform !== "win32") {
        expect(fs.existsSync(ipc.socketPath)).toBe(false);
      }
    } finally {
      ipc.close();
      agent.destroy();
    }
  });
});

describe("SteerQueue chunk confirmation", () => {
  test("confirms exact and split user_message_chunk sequences in FIFO order", async () => {
    const queue = new SteerQueue();
    const p1 = queue.enqueue("FIRST STEER", clientFor([]));
    const p2 = queue.enqueue("SECOND STEER", clientFor([]));
    const claimed = queue.claim(0);
    expect(claimed.map((e) => e.text)).toEqual(["FIRST STEER", "SECOND STEER"]);
    expect(queue.confirmChunk("FIRST ")).toBeNull();
    const m1 = queue.confirmChunk("STEER");
    expect(m1?.text).toBe("FIRST STEER");
    m1?.entry.resolve("confirmed");
    expect(await p1).toBe("confirmed");

    const m2 = queue.confirmChunk("SECOND STEER");
    expect(m2?.text).toBe("SECOND STEER");
    m2?.entry.resolve("confirmed");
    expect(await p2).toBe("confirmed");
  });
});

describe.skipIf(process.platform === "win32")(
  "Adapter mid-turn steering over agy acp",
  () => {
    test("does not spawn a second agy acp and resolves only after user_message_chunk confirmation", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";
      const updates: any[] = [];

      const first = adapter.runPrompt(
        "s1",
        session,
        "FIRST",
        clientFor(updates),
      );
      await waitFor(() => instances[0]?.prompts.length === 1);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;
      const steer = adapter.runPrompt(
        "s1",
        session,
        "STEER_ONE",
        clientFor(updates),
      );

      const stale = await claimRaw(socketPath, "c1", 1, "stale-owner");
      expect(stale.status).toBe(409);

      const claimed = await claim(socketPath, "c1", 1, owner);
      expect(claimed.messages).toHaveLength(1);
      expect(claimed.messages[0].text).toBe("STEER_ONE");

      const duplicateClaim = await claim(socketPath, "c1", 1, owner);
      expect(duplicateClaim.messages).toHaveLength(0);

      let settled = false;
      void steer.then(() => {
        settled = true;
      });
      await sleep(50);
      expect(settled).toBe(false);

      instances[0]!.emitUserChunk("c1", "STEER_ONE");
      const steerOutcome = await within(steer, 1500, "steer confirmation");
      expect(steerOutcome.steered).toBe(true);
      expect(steerOutcome.error).toBeUndefined();
      expect(instances).toHaveLength(1);
      expect(
        updates.some(
          (u) =>
            u.sessionUpdate === "user_message_chunk" &&
            u.content?.text === "STEER_ONE",
        ),
      ).toBe(true);

      instances[0]!.prompts[0]!.finish("end_turn");
      const firstOutcome = await first;
      expect(firstOutcome.stopReason).toBe("end_turn");
    });

    test("injects every queued steer from one claim in FIFO order", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;
      const steerOne = adapter.runPrompt("s1", session, "ONE", clientFor([]));
      const steerTwo = adapter.runPrompt("s1", session, "TWO", clientFor([]));

      const claimed = await claim(socketPath, "c1", 1, owner);
      expect(claimed.messages.map((m: any) => m.text)).toEqual(["ONE", "TWO"]);

      instances[0]!.emitUserChunk("c1", "ONE");
      instances[0]!.emitUserChunk("c1", "TWO");

      const [r1, r2] = await within(
        Promise.all([steerOne, steerTwo]),
        1500,
        "fifo steers",
      );
      expect(r1.error).toBeUndefined();
      expect(r2.error).toBeUndefined();

      instances[0]!.prompts[0]!.finish("end_turn");
      await first;
    });

    test("hands unclaimed late input back as queueRequired when bridgeQueuesLateInputs is true", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt(
        "s1",
        session,
        "FIRST",
        clientFor([]),
        true,
      );
      await waitFor(() => instances[0]?.prompts.length === 1);

      const lateSteer = adapter.runPrompt("s1", session, "LATE", clientFor([]));
      instances[0]!.prompts[0]!.finish("end_turn");

      const [firstOutcome, lateOutcome] = await Promise.all([first, lateSteer]);
      expect(firstOutcome.stopReason).toBe("end_turn");
      expect(lateOutcome.steered).toBe(true);
      expect(lateOutcome.queueRequired).toBe(true);
      expect(lateOutcome.error).toBeUndefined();
    });

    test("continues the same conversation with a follow-up prompt when bridgeQueuesLateInputs is false", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt(
        "s1",
        session,
        "FIRST",
        clientFor([]),
        false,
      );
      await waitFor(() => instances[0]?.prompts.length === 1);

      const lateSteer = adapter.runPrompt("s1", session, "LATE", clientFor([]));
      instances[0]!.prompts[0]!.finish("end_turn");

      await waitFor(() => instances[0]?.prompts.length === 2);
      expect(instances[0]!.prompts[1]!.prompt).toEqual([
        { type: "text", text: "LATE" },
      ]);
      instances[0]!.prompts[1]!.finish("end_turn");

      const [firstOutcome, lateOutcome] = await Promise.all([first, lateSteer]);
      expect(firstOutcome.stopReason).toBe("end_turn");
      expect(lateOutcome.steered).toBe(true);
      expect(lateOutcome.queueRequired).toBe(false);
      expect(lateOutcome.error).toBeUndefined();
    });

    test("keeps concurrent session queues isolated across conversations", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const s1 = newSession(dir);
      s1.conversationId = "c1";
      const s2 = newSession(dir);
      s2.conversationId = "c2";

      const run1 = adapter.runPrompt("s1", s1, "FIRST_1", clientFor([]));
      const run2 = adapter.runPrompt("s2", s2, "FIRST_2", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 2);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;

      const steer1 = adapter.runPrompt("s1", s1, "SAME_TEXT", clientFor([]));
      const steer2 = adapter.runPrompt("s2", s2, "SAME_TEXT", clientFor([]));

      const claim1 = await claim(socketPath, "c1", 1, owner);
      const claim2 = await claim(socketPath, "c2", 1, owner);
      expect(claim1.messages).toHaveLength(1);
      expect(claim2.messages).toHaveLength(1);

      let twoDone = false;
      void steer2.then(() => {
        twoDone = true;
      });
      instances[0]!.emitUserChunk("c1", "SAME_TEXT");
      const out1 = await within(steer1, 1200, "steer1");
      expect(out1.error).toBeUndefined();
      await sleep(50);
      expect(twoDone).toBe(false);

      instances[0]!.emitUserChunk("c2", "SAME_TEXT");
      const out2 = await within(steer2, 1200, "steer2");
      expect(out2.error).toBeUndefined();

      for (const p of instances[0]!.prompts) p.finish("end_turn");
      await Promise.all([run1, run2]);
    });

    test("rejects a steer and keeps the active run when no hook is available", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(false);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const steerOutcome = await adapter.runPrompt(
        "s1",
        session,
        "STEER",
        clientFor([]),
      );
      expect(steerOutcome.steered).toBe(true);
      expect(steerOutcome.error).toMatch(/not accepting/i);
      expect(adapter.hasActiveRun("s1")).toBe(true);

      instances[0]!.prompts[0]!.finish("end_turn");
      const firstOutcome = await first;
      expect(firstOutcome.stopReason).toBe("end_turn");
    });

    test("cancels pending steers, notifies session/cancel, and allows a fresh run", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const steer = adapter.runPrompt("s1", session, "PENDING", clientFor([]));
      adapter.cancel("s1");

      const [firstOutcome, steerOutcome] = await Promise.all([first, steer]);
      expect(firstOutcome.stopReason).toBe("cancelled");
      expect(steerOutcome.error).toMatch(/cancelled/i);
      expect(instances[0]!.cancels).toContain("c1");

      const second = adapter.runPrompt("s1", session, "SECOND", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 2);
      instances[0]!.prompts[1]!.finish("end_turn");
      const secondOutcome = await second;
      expect(secondOutcome.stopReason).toBe("end_turn");
    });

    test("marks claimed steers as steerSubmitted when turn finishes without user_message_chunk confirmation", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;
      const steer = adapter.runPrompt("s1", session, "CLAIMED", clientFor([]));

      await claim(socketPath, "c1", 1, owner);
      instances[0]!.prompts[0]!.finish("end_turn");

      const [, steerOutcome] = await Promise.all([first, steer]);
      expect(steerOutcome.error).toBeDefined();
      expect(steerOutcome.steerSubmitted).toBe(true);
    });

    test("rejects malformed IPC payloads and returns empty messages for unknown conversations", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;

      const badJson = await claimRawBody(socketPath, "{not-json", owner);
      expect(badJson.status).toBe(400);

      const badStep = await claimRawBody(
        socketPath,
        JSON.stringify({ conversationId: "c1", initialNumSteps: "bad" }),
        owner,
      );
      expect(badStep.status).toBe(400);

      const otherConv = await claim(socketPath, "c-other", 1, owner);
      expect(otherConv.messages).toEqual([]);

      instances[0]!.prompts[0]!.finish("end_turn");
      await first;
    });

    test("matches literal XML and resource text without display parsing", async () => {
      const dir = tempSetup();
      const instances = fakeAgyAcp();
      const adapter = createAdapter(dir);
      adapter.setSteerAvailable(true);
      const session = newSession(dir);
      session.conversationId = "c1";

      const first = adapter.runPrompt("s1", session, "FIRST", clientFor([]));
      await waitFor(() => instances[0]?.prompts.length === 1);

      const socketPath = instances[0]!.env.AGY_ACP_STEER_IPC as string;
      const owner = instances[0]!.env.AGY_ACP_STEER_OWNER as string;
      const literal =
        '<user_text>\nliteral <resource_link uri="file:///tmp/a" title="A"/>\n</user_text>';
      const steer = adapter.runPrompt("s1", session, literal, clientFor([]));
      const claimed = await claim(socketPath, "c1", 1, owner);
      expect(claimed.messages.map((m: any) => m.text)).toEqual([literal]);

      instances[0]!.emitUserChunk("c1", literal);
      const outcome = await within(steer, 1500, "literal steer");
      expect(outcome.error).toBeUndefined();

      instances[0]!.prompts[0]!.finish("end_turn");
      await first;
    });
  },
);
