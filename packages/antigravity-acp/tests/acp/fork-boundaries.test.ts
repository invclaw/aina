import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { AgyAcpAgent } from "../../src/acp/agent";
import type { AcpClient } from "../../src/acp/client";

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

interface FakeAgyOptions {
  version: string;
  acpFork?: "default" | "checkpoint" | "checkpoint_false" | "none";
  hooks?: "enabled" | "missing" | "disabled" | "fail";
  ignoreCheckpointOnFork?: boolean;
  rpcLogFile?: string;
}

function writeStatefulFakeAgy(dir: string, opts: FakeAgyOptions): string {
  const binary = path.join(dir, "agy");
  const config = {
    version: opts.version,
    acpFork: opts.acpFork ?? "default",
    hooks: opts.hooks ?? "enabled",
    ignoreCheckpointOnFork: opts.ignoreCheckpointOnFork ?? false,
    rpcLogFile: opts.rpcLogFile ?? null,
  };
  fs.writeFileSync(
    binary,
    `#!/usr/bin/env bun
import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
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
  const rows = db.query("SELECT step_type, step_payload FROM steps ORDER BY idx ASC").all();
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
      sessionCapabilities: forkCap === undefined ? {} : { fork: forkCap },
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
    } else if (msg.method === "session/fork") {
      const sourceId = msg.params.sessionId;
      const messageId = msg.params._meta?.jetbrains?.air?.fork?.messageId;
      const newId = "conv-" + randomUUID().slice(0, 8);
      const srcDb = new Database(join(convDir, sourceId + ".db"), { readonly: true });
      const dstDb = new Database(join(convDir, newId + ".db"));
      dstDb.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)");
      const maxIdx =
        !cfg.ignoreCheckpointOnFork && typeof messageId === "string" && /^step-\\d+$/.test(messageId)
          ? Number(messageId.slice(5))
          : Number.MAX_SAFE_INTEGER;
      const rows = srcDb
        .query("SELECT idx, step_type, status, step_payload, error_details, permissions, task_details FROM steps WHERE idx <= ? ORDER BY idx ASC")
        .all(maxIdx);
      const insert = dstDb.prepare("INSERT INTO steps (idx, step_type, status, step_payload, error_details, permissions, task_details) VALUES (?, ?, ?, ?, ?, ?, ?)");
      for (const row of rows) {
        insert.run(row.idx, row.step_type, row.status, row.step_payload, row.error_details, row.permissions, row.task_details);
      }
      srcDb.close();
      dstDb.close();
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: newId } }) + "\\n");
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
const db = new Database(join(convDir, cid + ".db"));
db.exec("CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)");
const rowCount = db.query("SELECT COUNT(*) AS count FROM steps").get();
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
    { mode: 0o755 },
  );
  return binary;
}

function createRecordingClient() {
  const chunksBySession = new Map<string, string[]>();
  const client: AcpClient = {
    async update(sessionId: string, update: SessionUpdate) {
      if (
        update.sessionUpdate === "agent_message_chunk" &&
        update.content.type === "text"
      ) {
        const list = chunksBySession.get(sessionId) ?? [];
        list.push(update.content.text);
        chunksBySession.set(sessionId, list);
      }
    },
  } as AcpClient;

  return {
    client,
    takeReply(sessionId: string): string {
      const text = (chunksBySession.get(sessionId) ?? []).join("");
      chunksBySession.set(sessionId, []);
      return text;
    },
  };
}

describe.skipIf(process.platform === "win32")(
  "AGY checkpoint fork boundaries and branch independence",
  () => {
    test("preserves checkpoint boundaries for checkpoint fork and Side Chat, includes both in tip fork, and keeps continued branches independent", async () => {
      const dir = makeTempDir("agy-fork-e2e-");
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
      const binary = writeStatefulFakeAgy(dir, {
        version: "1.6.1",
        hooks: "missing",
        rpcLogFile,
      });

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

      const init = await agent.initialize();
      expect((init as any)._meta?.midTurnSteering).not.toBe(true);
      expect(
        (init.agentCapabilities?.sessionCapabilities?.fork as any)?._meta?.[
          "cursor-acp/checkpoint"
        ],
      ).toBe(true);

      const recorder = createRecordingClient();
      const created = agent.newSession({ cwd: dir }, recorder.client);
      const rootSessionId = created.sessionId;

      const turn1 = await agent.prompt(
        {
          sessionId: rootSessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
        },
        recorder.client,
      );
      expect(recorder.takeReply(rootSessionId)).toContain("ALPHA-1111");
      const turn1Checkpoint = (turn1 as any)._meta?.["cursor-acp/checkpoint"];
      expect(turn1Checkpoint).toBe("step-1");

      const turn2 = await agent.prompt(
        {
          sessionId: rootSessionId,
          prompt: [{ type: "text", text: "Remember marker BRAVO-2222." }],
        },
        recorder.client,
      );
      expect(recorder.takeReply(rootSessionId)).toContain("BRAVO-2222");
      expect((turn2 as any)._meta?.["cursor-acp/checkpoint"]).toBe("step-3");

      const checkpointFork = await agent.forkSession(
        {
          sessionId: rootSessionId,
          cwd: dir,
          mcpServers: [],
          _meta: { "cursor-acp/checkpoint": turn1Checkpoint },
        } as any,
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
        {
          sessionId: rootSessionId,
          cwd: dir,
          mcpServers: [],
          _meta: { "cursor-acp/checkpoint": turn1Checkpoint },
        } as any,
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
        {
          sessionId: rootSessionId,
          cwd: dir,
          mcpServers: [],
        } as any,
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
        .map((line) => JSON.parse(line))
        .filter((call) => call.method === "session/fork");
      expect(forkCalls).toHaveLength(3);
      expect(forkCalls[0]?.params?._meta).toEqual({
        jetbrains: { air: { fork: { messageId: "step-1" } } },
      });
      expect(forkCalls[1]?.params?._meta).toEqual({
        jetbrains: { air: { fork: { messageId: "step-1" } } },
      });
      expect(forkCalls[2]?.params?._meta).toBeUndefined();
    });

    test("rejects a silently converted tip fork when agy acp ignores jetbrains.air.fork.messageId", async () => {
      const dir = makeTempDir("agy-fork-silent-tip-");
      const home = path.join(dir, "home");
      const convDir = path.join(
        home,
        ".gemini",
        "antigravity-cli",
        "conversations",
      );
      const stateDir = path.join(dir, "state");
      fs.mkdirSync(home, { recursive: true });
      const binary = writeStatefulFakeAgy(dir, {
        version: "1.6.1",
        ignoreCheckpointOnFork: true,
      });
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

      await agent.initialize();
      const recorder = createRecordingClient();
      const { sessionId } = agent.newSession({ cwd: dir }, recorder.client);

      const turn1 = await agent.prompt(
        {
          sessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
        },
        recorder.client,
      );
      const checkpoint1 = (turn1 as any)._meta?.["cursor-acp/checkpoint"];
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
          {
            sessionId,
            cwd: dir,
            mcpServers: [],
            _meta: { "cursor-acp/checkpoint": checkpoint1 },
          } as any,
          recorder.client,
        ),
      ).rejects.toThrow(/checkpoint boundary/i);
      const sessionsAfter = (await agent.listSessions({})).sessions.length;
      expect(sessionsAfter).toBe(sessionsBefore);
    });

    test("on old CLI 1.5.24 omits checkpoint metadata, refuses historical fork, and preserves tip fork and steering", async () => {
      const dir = makeTempDir("agy-fork-old-cli-");
      const home = path.join(dir, "home");
      const convDir = path.join(
        home,
        ".gemini",
        "antigravity-cli",
        "conversations",
      );
      const stateDir = path.join(dir, "state");
      fs.mkdirSync(home, { recursive: true });
      const binary = writeStatefulFakeAgy(dir, {
        version: "1.5.24",
        hooks: "enabled",
      });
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

      const init = await agent.initialize();
      expect((init as any)._meta?.midTurnSteering).toBe(true);
      expect(init.agentCapabilities?.sessionCapabilities?.fork).toEqual({});

      const recorder = createRecordingClient();
      const { sessionId } = agent.newSession({ cwd: dir }, recorder.client);

      const turn1 = await agent.prompt(
        {
          sessionId,
          prompt: [{ type: "text", text: "Remember marker ALPHA-1111." }],
        },
        recorder.client,
      );
      expect((turn1 as any)._meta?.["cursor-acp/checkpoint"]).toBeUndefined();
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
          {
            sessionId,
            cwd: dir,
            mcpServers: [],
            _meta: { "cursor-acp/checkpoint": "step-1" },
          } as any,
          recorder.client,
        ),
      ).rejects.toThrow(/1\.5\.28/);

      const tipFork = await agent.forkSession(
        {
          sessionId,
          cwd: dir,
          mcpServers: [],
        } as any,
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
  },
);
