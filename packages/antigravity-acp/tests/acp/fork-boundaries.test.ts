import { afterEach, describe, expect, test } from "vitest";
import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AgentContext,
  ForkSessionRequest,
  InitializeResponse,
  PromptResponse,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { AgyAcpAgent } from "../../src/acp/agent";
import { AcpClient } from "../../src/acp/client";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readCheckpointFromPrompt(
  response: PromptResponse,
): string | undefined {
  const meta = isRecord(response._meta) ? response._meta : null;
  const value = meta?.["cursor-acp/checkpoint"];
  return typeof value === "string" ? value : undefined;
}

function readForkCheckpointCap(init: InitializeResponse): boolean | undefined {
  const fork = init.agentCapabilities?.sessionCapabilities?.fork;
  if (!isRecord(fork) || !isRecord(fork._meta)) return undefined;
  const value = fork._meta["cursor-acp/checkpoint"];
  return typeof value === "boolean" ? value : undefined;
}

function readMidTurnSteering(init: InitializeResponse): boolean {
  const meta = isRecord(init._meta) ? init._meta : null;
  return meta?.midTurnSteering === true;
}

interface FakeAgyOptions {
  version: string;
  acpFork?: "default" | "checkpoint" | "checkpoint_false" | "none";
  hooks?: "enabled" | "missing" | "disabled" | "fail";
  forkBehavior?: "exact" | "ignore_checkpoint" | "drop_selected_turn";
  rpcLogFile?: string;
}

function writeStatefulFakeAgy(dir: string, opts: FakeAgyOptions): string {
  const binary = path.join(dir, "agy");
  const script = path.join(dir, "agy-fake.mjs");
  const config = {
    version: opts.version,
    acpFork: opts.acpFork ?? "default",
    hooks: opts.hooks ?? "enabled",
    forkBehavior: opts.forkBehavior ?? "exact",
    rpcLogFile: opts.rpcLogFile ?? null,
  };
  fs.writeFileSync(
    script,
    `import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";

const cfg = ${JSON.stringify(config)};
const home = process.env.HOME;
if (!home) throw new Error("HOME is required");
const convDir = process.env.AGY_CONVERSATIONS_DIR || join(home, ".gemini", "antigravity-cli", "conversations");
const args = process.argv.slice(2);

function encodeVarint(value) {
  const bytes = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function encodeBytes(tag, payload) {
  return Buffer.concat([encodeVarint(tag), encodeVarint(payload.length), payload]);
}

function encodeUserPrompt(text) {
  return encodeBytes(154, encodeBytes(18, Buffer.from(text, "utf8")));
}

function encodeAgentText(text) {
  return encodeBytes(162, encodeBytes(10, Buffer.from(text, "utf8")));
}

function extractMarkersFromSteps(db) {
  const rows = db.prepare("SELECT step_type, step_payload FROM steps ORDER BY idx ASC").all();
  const markers = [];
  for (const row of rows) {
    if (row.step_type !== 14) continue;
    const text = Buffer.from(row.step_payload).toString("utf8");
    const match = text.match(/Remember marker ([A-Z0-9-]+)/);
    if (match && !markers.includes(match[1])) markers.push(match[1]);
  }
  return markers;
}

if (args[0] === "--version") {
  process.stdout.write(cfg.version + "\\n");
  process.exit(0);
}

if (args[0] === "models") {
  process.stdout.write("selected Selected Model\\n");
  process.exit(0);
}

if (args[0] === "plugin" && args[1] === "list") {
  if (cfg.hooks === "fail") {
    process.stderr.write("plugin store corrupted\\n");
    process.exit(1);
  }
  if (cfg.hooks === "missing") {
    process.stdout.write("[]\\n");
    process.exit(0);
  }
  process.stdout.write(JSON.stringify([{
    name: "agy-acp-steer",
    enabled: cfg.hooks === "enabled",
    path: join(home, "hook"),
    hooks: ["agy-acp-steer"],
  }]) + "\\n");
  process.exit(0);
}

if (args[0] === "acp") {
  const forkCap =
    cfg.acpFork === "none"
      ? undefined
      : cfg.acpFork === "checkpoint"
        ? { _meta: { "cursor-acp/checkpoint": true } }
        : cfg.acpFork === "checkpoint_false"
          ? { _meta: { "cursor-acp/checkpoint": false } }
          : {};
  const initResult = {
    protocolVersion: 1,
    agentInfo: { name: "Antigravity ACP Server", version: cfg.version },
    agentCapabilities: {
      sessionCapabilities: {
        resume: {},
        ...(forkCap === undefined ? {} : { fork: forkCap }),
      },
    },
  };
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (cfg.rpcLogFile) {
      appendFileSync(cfg.rpcLogFile, JSON.stringify({ method: msg.method, params: msg.params }) + "\\n");
    }
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: initResult }) + "\\n");
    } else if (msg.method === "session/new") {
      const newId = "conv-" + randomUUID().slice(0, 8);
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: newId } }) + "\\n");
    } else if (msg.method === "session/resume" || msg.method === "session/load") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId } }) + "\\n");
    } else if (msg.method === "session/set_config_option") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\\n");
    } else if (msg.method === "session/prompt") {
      const cid = msg.params.sessionId;
      const prompt = Array.isArray(msg.params.prompt)
        ? msg.params.prompt.map((b) => (typeof b?.text === "string" ? b.text : "")).join("\\n")
        : "";
      mkdirSync(convDir, { recursive: true });
      const db = new DatabaseSync(join(convDir, cid + ".db"));
      db.exec("CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)");
      const rowCount = db.prepare("SELECT COUNT(*) AS count FROM steps").get();
      const nextIdx = Number(rowCount?.count ?? 0);

      if (process.env.AGY_ACP_STEER_IPC) {
        await new Promise((resolve) => {
          const body = JSON.stringify({ conversationId: cid, initialNumSteps: nextIdx });
          const req = httpRequest(
            {
              socketPath: process.env.AGY_ACP_STEER_IPC,
              path: "/claim?event=pre",
              method: "POST",
              headers: {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body).toString(),
                "x-agy-acp-owner": process.env.AGY_ACP_STEER_OWNER || "",
              },
            },
            (res) => {
              res.resume();
              res.on("end", resolve);
            },
          );
          req.on("error", resolve);
          req.end(body);
        });
      }

      const existingMarkers = extractMarkersFromSteps(db);
      const remember = prompt.match(/Remember marker ([A-Z0-9-]+)/);
      let reply;
      if (remember) {
        reply = "ACK " + remember[1];
      } else {
        reply = existingMarkers.length > 0 ? "MARKERS:" + existingMarkers.join(",") : "MARKERS:NONE";
      }

      const insert = db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)");
      insert.run(nextIdx, 14, 3, encodeUserPrompt(prompt));
      insert.run(nextIdx + 1, 15, 3, encodeAgentText(reply));
      db.close();

      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: cid,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } },
        },
      }) + "\\n");
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\\n");
    } else if (msg.method === "session/fork") {
      const sourceId = msg.params.sessionId;
      const messageId = msg.params._meta?.jetbrains?.air?.fork?.messageId;
      const newId = "conv-" + randomUUID().slice(0, 8);
      const srcDb = new DatabaseSync(join(convDir, sourceId + ".db"), { readOnly: true });
      const dstDb = new DatabaseSync(join(convDir, newId + ".db"));
      dstDb.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)");
      const parsedIdx =
        typeof messageId === "string" && /^step-\\d+$/.test(messageId)
          ? Number(messageId.slice(5))
          : null;
      const maxIdx =
        parsedIdx === null || cfg.forkBehavior === "ignore_checkpoint"
          ? Number.MAX_SAFE_INTEGER
          : cfg.forkBehavior === "drop_selected_turn"
            ? parsedIdx - 1
            : parsedIdx;
      const rows = srcDb
        .prepare("SELECT idx, step_type, status, step_payload, error_details, permissions, task_details FROM steps WHERE idx <= ? ORDER BY idx ASC")
        .all(maxIdx);
      const insert = dstDb.prepare("INSERT INTO steps (idx, step_type, status, step_payload, error_details, permissions, task_details) VALUES (?, ?, ?, ?, ?, ?, ?)");
      for (const row of rows) {
        insert.run(row.idx, row.step_type, row.status, row.step_payload, row.error_details, row.permissions, row.task_details);
      }
      srcDb.close();
      dstDb.close();
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: newId } }) + "\\n");
    } else if (msg.id !== undefined) {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
    }
  }
  process.exit(0);
}

let conversationId = null;
let prompt = "";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--conversation" && args[i + 1]) {
    conversationId = args[++i];
  } else if (args[i] === "-p" && args[i + 1] !== undefined) {
    prompt = args[++i];
  }
}
if (!prompt) process.exit(1);

mkdirSync(convDir, { recursive: true });
const cid = conversationId || ("conv-" + randomUUID().slice(0, 8));
const db = new DatabaseSync(join(convDir, cid + ".db"));
db.exec("CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)");
const rowCount = db.prepare("SELECT COUNT(*) AS count FROM steps").get();
const nextIdx = Number(rowCount?.count ?? 0);

if (process.env.AGY_ACP_STEER_IPC) {
  await new Promise((resolve) => {
    const body = JSON.stringify({ conversationId: cid, initialNumSteps: nextIdx });
    const req = httpRequest(
      {
        socketPath: process.env.AGY_ACP_STEER_IPC,
        path: "/claim?event=pre",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body).toString(),
          "x-agy-acp-owner": process.env.AGY_ACP_STEER_OWNER || "",
        },
      },
      (res) => {
        res.resume();
        res.on("end", resolve);
      },
    );
    req.on("error", resolve);
    req.end(body);
  });
}

const existingMarkers = extractMarkersFromSteps(db);
const remember = prompt.match(/Remember marker ([A-Z0-9-]+)/);
let reply;
if (remember) {
  reply = "ACK " + remember[1];
} else {
  reply = existingMarkers.length > 0 ? "MARKERS:" + existingMarkers.join(",") : "MARKERS:NONE";
}

const insert = db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)");
insert.run(nextIdx, 14, 3, encodeUserPrompt(prompt));
insert.run(nextIdx + 1, 15, 3, encodeAgentText(reply));
db.close();
`,
  );
  fs.writeFileSync(
    binary,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return binary;
}

function createRecordingClient() {
  const chunksBySession = new Map<string, string[]>();
  const ctx = {
    notify: async (_method: string, params: unknown) => {
      if (!isRecord(params) || typeof params.sessionId !== "string") return;
      const update = params.update as SessionUpdate | undefined;
      if (
        update?.sessionUpdate === "agent_message_chunk" &&
        update.content.type === "text"
      ) {
        const list = chunksBySession.get(params.sessionId) ?? [];
        list.push(update.content.text);
        chunksBySession.set(params.sessionId, list);
      }
    },
    request: async () => ({}),
  } as unknown as AgentContext;
  const client = new AcpClient(ctx);

  return {
    client,
    takeReply(sessionId: string): string {
      const text = (chunksBySession.get(sessionId) ?? []).join("");
      chunksBySession.set(sessionId, []);
      return text;
    },
  };
}

function createTestAgyHarness(prefix: string, opts: FakeAgyOptions) {
  const dir = makeTempDir(prefix);
  const home = path.join(dir, "home");
  const convDir = path.join(
    home,
    ".gemini",
    "antigravity-cli",
    "conversations",
  );
  const stateDir = path.join(dir, "state");
  const rpcLogFile = path.join(dir, "acp-rpc.jsonl");
  fs.mkdirSync(home, { recursive: true });
  const binary = writeStatefulFakeAgy(dir, { ...opts, rpcLogFile });
  const env = {
    HOME: home,
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    AGY_CONVERSATIONS_DIR: convDir,
  };
  const agent = new AgyAcpAgent({
    binary,
    conversationsDir: convDir,
    workingDir: dir,
    skipNarration: false,
    version: "test",
    stateDir,
    env,
  });
  return { agent, dir, rpcLogFile, recorder: createRecordingClient() };
}

function forkRequest(
  sessionId: string,
  cwd: string,
  checkpoint?: string,
): ForkSessionRequest {
  return {
    sessionId,
    cwd,
    mcpServers: [],
    ...(checkpoint === undefined
      ? {}
      : { _meta: { "cursor-acp/checkpoint": checkpoint } }),
  };
}

describe.skipIf(process.platform === "win32")(
  "AGY checkpoint fork boundaries and branch independence",
  () => {
    test("preserves checkpoint boundaries for checkpoint fork and Side Chat, includes both in tip fork, and keeps continued branches independent", async () => {
      const { agent, dir, rpcLogFile, recorder } = createTestAgyHarness(
        "agy-fork-e2e-",
        { version: "1.6.1", hooks: "missing" },
      );

      const init = await agent.initialize();
      expect(readMidTurnSteering(init)).toBe(false);
      expect(readForkCheckpointCap(init)).toBe(true);

      const created = await agent.newSession({ cwd: dir }, recorder.client);
      const rootSessionId = created.sessionId;

      const turn1 = await agent.prompt(
        {
          sessionId: rootSessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
        },
        recorder.client,
      );
      expect(recorder.takeReply(rootSessionId)).toContain("ALPHA-1111");
      const turn1Checkpoint = readCheckpointFromPrompt(turn1);
      expect(turn1Checkpoint).toBe("step-1");

      const turn2 = await agent.prompt(
        {
          sessionId: rootSessionId,
          prompt: [{ type: "text", text: "Remember marker BRAVO-2222." }],
        },
        recorder.client,
      );
      expect(recorder.takeReply(rootSessionId)).toContain("BRAVO-2222");
      expect(readCheckpointFromPrompt(turn2)).toBe("step-3");

      const checkpointFork = await agent.forkSession(
        forkRequest(rootSessionId, dir, turn1Checkpoint),
        recorder.client,
      );
      await agent.prompt(
        {
          sessionId: checkpointFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const checkpointReply = recorder.takeReply(checkpointFork.sessionId);
      expect(checkpointReply).toContain("ALPHA-1111");
      expect(checkpointReply).not.toContain("BRAVO-2222");

      const sideChatFork = await agent.forkSession(
        forkRequest(rootSessionId, dir, turn1Checkpoint),
        recorder.client,
      );
      await agent.prompt(
        {
          sessionId: sideChatFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const sideChatReply = recorder.takeReply(sideChatFork.sessionId);
      expect(sideChatReply).toContain("ALPHA-1111");
      expect(sideChatReply).not.toContain("BRAVO-2222");

      const tipFork = await agent.forkSession(
        forkRequest(rootSessionId, dir),
        recorder.client,
      );
      await agent.prompt(
        {
          sessionId: tipFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const tipReply = recorder.takeReply(tipFork.sessionId);
      expect(tipReply).toContain("ALPHA-1111");
      expect(tipReply).toContain("BRAVO-2222");

      await agent.prompt(
        {
          sessionId: checkpointFork.sessionId,
          prompt: [{ type: "text", text: "Remember marker CHARLIE-3333." }],
        },
        recorder.client,
      );
      recorder.takeReply(checkpointFork.sessionId);

      await agent.prompt(
        {
          sessionId: sideChatFork.sessionId,
          prompt: [{ type: "text", text: "Remember marker DELTA-4444." }],
        },
        recorder.client,
      );
      recorder.takeReply(sideChatFork.sessionId);

      await agent.prompt(
        {
          sessionId: checkpointFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const cpContinued = recorder.takeReply(checkpointFork.sessionId);
      expect(cpContinued).toContain("ALPHA-1111");
      expect(cpContinued).toContain("CHARLIE-3333");
      expect(cpContinued).not.toContain("BRAVO-2222");
      expect(cpContinued).not.toContain("DELTA-4444");

      await agent.prompt(
        {
          sessionId: sideChatFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const sideContinued = recorder.takeReply(sideChatFork.sessionId);
      expect(sideContinued).toContain("ALPHA-1111");
      expect(sideContinued).toContain("DELTA-4444");
      expect(sideContinued).not.toContain("BRAVO-2222");
      expect(sideContinued).not.toContain("CHARLIE-3333");

      await agent.prompt(
        {
          sessionId: tipFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const tipAfter = recorder.takeReply(tipFork.sessionId);
      expect(tipAfter).toContain("ALPHA-1111");
      expect(tipAfter).toContain("BRAVO-2222");
      expect(tipAfter).not.toContain("CHARLIE-3333");
      expect(tipAfter).not.toContain("DELTA-4444");

      await agent.prompt(
        {
          sessionId: rootSessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const originalAfter = recorder.takeReply(rootSessionId);
      expect(originalAfter).toContain("ALPHA-1111");
      expect(originalAfter).toContain("BRAVO-2222");
      expect(originalAfter).not.toContain("CHARLIE-3333");
      expect(originalAfter).not.toContain("DELTA-4444");

      const forkCalls = fs
        .readFileSync(rpcLogFile, "utf8")
        .trim()
        .split("\n")
        .map(
          (line) => JSON.parse(line) as { method?: string; params?: unknown },
        )
        .filter((call) => call.method === "session/fork");
      expect(forkCalls).toHaveLength(3);
      expect((forkCalls[0]?.params as Record<string, unknown>)?._meta).toEqual({
        jetbrains: { air: { fork: { messageId: "step-1" } } },
      });
      expect((forkCalls[1]?.params as Record<string, unknown>)?._meta).toEqual({
        jetbrains: { air: { fork: { messageId: "step-1" } } },
      });
      expect(
        (forkCalls[2]?.params as Record<string, unknown>)?._meta,
      ).toBeUndefined();
    }, 15_000);

    test("rejects forks that silently convert to tip or drop the selected completed turn", async () => {
      for (const tc of [
        {
          forkBehavior: "ignore_checkpoint" as const,
          expected: /forked past requested checkpoint/i,
        },
        {
          forkBehavior: "drop_selected_turn" as const,
          expected: /omitted history before requested checkpoint/i,
        },
      ]) {
        const { agent, dir, recorder } = createTestAgyHarness(
          `agy-fork-${tc.forkBehavior}-`,
          { version: "1.6.1", forkBehavior: tc.forkBehavior },
        );

        await agent.initialize();
        const { sessionId } = await agent.newSession(
          { cwd: dir },
          recorder.client,
        );

        const turn1 = await agent.prompt(
          {
            sessionId,
            prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
          },
          recorder.client,
        );
        const checkpoint1 = readCheckpointFromPrompt(turn1);
        expect(checkpoint1).toBe("step-1");

        await agent.prompt(
          {
            sessionId,
            prompt: [{ type: "text", text: "Remember marker BRAVO-2222." }],
          },
          recorder.client,
        );

        const sessionsBefore = (await agent.listSessions({})).sessions.length;
        await expect(
          agent.forkSession(
            forkRequest(sessionId, dir, checkpoint1),
            recorder.client,
          ),
        ).rejects.toThrow(tc.expected);
        const sessionsAfter = (await agent.listSessions({})).sessions.length;
        expect(sessionsAfter).toBe(sessionsBefore);
      }
    });

    test("on old CLI 1.5.24 omits checkpoint metadata, refuses historical fork, and preserves tip fork and steering", async () => {
      const { agent, dir, recorder } = createTestAgyHarness(
        "agy-fork-old-cli-",
        { version: "1.5.24", hooks: "enabled" },
      );

      const init = await agent.initialize();
      expect(readMidTurnSteering(init)).toBe(true);
      expect(init.agentCapabilities?.sessionCapabilities?.fork).toEqual({});

      const { sessionId } = await agent.newSession(
        { cwd: dir },
        recorder.client,
      );

      const turn1 = await agent.prompt(
        {
          sessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
        },
        recorder.client,
      );
      expect(readCheckpointFromPrompt(turn1)).toBeUndefined();
      recorder.takeReply(sessionId);

      await agent.prompt(
        {
          sessionId,
          prompt: [{ type: "text", text: "Remember marker BRAVO-2222." }],
        },
        recorder.client,
      );
      recorder.takeReply(sessionId);

      await expect(
        agent.forkSession(
          forkRequest(sessionId, dir, "step-1"),
          recorder.client,
        ),
      ).rejects.toThrow(/1\.5\.28/);

      const tipFork = await agent.forkSession(
        forkRequest(sessionId, dir),
        recorder.client,
      );
      await agent.prompt(
        {
          sessionId: tipFork.sessionId,
          prompt: [{ type: "text", text: "Recall all markers." }],
        },
        recorder.client,
      );
      const tipReply = recorder.takeReply(tipFork.sessionId);
      expect(tipReply).toContain("ALPHA-1111");
      expect(tipReply).toContain("BRAVO-2222");
    });

    test("forks through the adapter ACP request while another SQLite writer holds rows", async () => {
      const { agent, dir, recorder } = createTestAgyHarness(
        "agy-concurrent-fork-",
        { version: "1.6.1", hooks: "missing" },
      );
      await agent.initialize();
      const created = await agent.newSession({ cwd: dir }, recorder.client);
      await agent.prompt(
        {
          sessionId: created.sessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-3333." }],
        },
        recorder.client,
      );
      const convDir = path.join(
        dir,
        "home",
        ".gemini",
        "antigravity-cli",
        "conversations",
      );
      const lock = path.join(dir, "writer.lock");
      const release = path.join(dir, "writer.release");
      const committed = path.join(dir, "writer.committed");
      const sourceFile = fs
        .readdirSync(convDir)
        .find((file) => file.endsWith(".db"));
      if (sourceFile === undefined)
        throw new Error("Source conversation DB was not created");
      const writerScript = path.join(dir, "writer.mjs");
      fs.writeFileSync(
        writerScript,
        `import { DatabaseSync } from "node:sqlite";
import { existsSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
const [dbPath, lockPath, releasePath, committedPath] = process.argv.slice(2);
const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");
db.exec("BEGIN IMMEDIATE");
writeFileSync(lockPath, "ready");
while (!existsSync(releasePath)) await sleep(10);
db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)").run(2, 14, 3, new Uint8Array());
db.prepare("INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)").run(3, 15, 3, new Uint8Array());
writeFileSync(committedPath, "1");
db.exec("COMMIT");
db.close();
`,
      );
      const writer = spawn(
        process.execPath,
        [
          writerScript,
          path.join(convDir, sourceFile),
          lock,
          release,
          committed,
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let writerErrors = "";
      writer.stderr.on("data", (chunk: Buffer) => {
        writerErrors += chunk.toString();
      });
      const closed = once(writer, "close");
      try {
        const deadline = Date.now() + 10_000;
        while (!fs.existsSync(lock)) {
          if (writer.exitCode !== null)
            throw new Error(`Writer exited early: ${writerErrors}`);
          if (Date.now() > deadline) throw new Error("Writer did not acquire");
          await new Promise((done) => setTimeout(done, 25));
        }
        const forked = await agent.forkSession(
          forkRequest(created.sessionId, dir, "step-1"),
          recorder.client,
        );
        expect(fs.existsSync(committed)).toBe(false);
        fs.writeFileSync(release, "go");
        const [code] = await closed;
        expect(code, writerErrors).toBe(0);
        const forkFile = fs
          .readdirSync(convDir)
          .find((file) => file.endsWith(".db") && file !== sourceFile);
        if (forkFile === undefined) throw new Error("Fork DB was not created");
        const db = new DatabaseSync(path.join(convDir, forkFile), {
          readOnly: true,
        });
        try {
          const row = db
            .prepare("SELECT MAX(idx) AS last FROM steps")
            .get() as {
            last: number;
          };
          expect(row.last).toBe(1);
        } finally {
          db.close();
        }
      } finally {
        fs.writeFileSync(release, "cleanup");
        if (writer.exitCode === null) writer.kill("SIGTERM");
        await Promise.race([
          closed,
          new Promise((done) => setTimeout(done, 2_000)),
        ]);
      }
    });
  },
);
