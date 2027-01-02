import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AgyAcpAgent } from "../../src/acp/agent";
import { SessionStore } from "../../src/store/sessionStore";

let dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

function writeCompactFakeAgy(opts: {
  dir: string;
  conversationsDir: string;
  supportsResume?: boolean;
  authError?: boolean;
  logFile: string;
}): string {
  const binary = path.join(opts.dir, "agy");
  const script = path.join(opts.dir, "agy-fake.mjs");
  const supportsResume = opts.supportsResume ?? true;
  const authError = opts.authError ?? false;
  fs.writeFileSync(
    script,
    `
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(opts.logFile)}, args.join(" ") + "\\n");

if (args[0] === "--version") {
  console.log("1.6.1");
  process.exit(0);
}
if (args[0] === "models") {
  console.log("gemini-4-neon-high\\tGemini Neon (High)");
  process.exit(0);
}
if (args[0] === "plugin" && args[1] === "list") {
  console.log("[]");
  process.exit(0);
}
if (args[0] === "acp") {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: "Antigravity ACP Server", version: "1.6.1" },
          agentCapabilities: {
            sessionCapabilities: ${supportsResume ? "{ fork: {}, resume: {} }" : "{ fork: {} }"}
          },
        },
      }));
    } else if (msg.method === "session/new") {
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { sessionId: "conv-new-empty" },
      }));
    } else if (msg.method === "session/resume") {
      if (${authError}) {
        console.log(JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: "Authentication required" },
        }));
        return;
      }
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { sessionId: msg.params.sessionId },
      }));
    } else if (msg.method === "session/prompt") {
      appendFileSync(${JSON.stringify(opts.logFile)}, "rpc:session/prompt\\n");
      const dbPath = join(${JSON.stringify(opts.conversationsDir)}, msg.params.sessionId + ".db");
      if (existsSync(dbPath)) {
        const db = new DatabaseSync(dbPath);
        db.prepare("INSERT INTO steps (idx, step_type, status) VALUES (?, ?, ?)").run(5, 14, 3);
        db.prepare("INSERT INTO steps (idx, step_type, status) VALUES (?, ?, ?)").run(6, 101, 3);
        db.close();
      }
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Compacted conversation." },
          },
        },
      }));
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: "usage_update",
            used: 1200,
            size: 1048576,
          },
        },
      }));
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          stopReason: "end_turn",
          usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 },
        },
      }));
    }
  });
}
`,
  );
  fs.writeFileSync(
    binary,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return binary;
}

describe.skipIf(process.platform === "win32")(
  "manual compaction via internal agy acp",
  () => {
    test("compacts an active conversation via agy acp, forwards usage_update, advances lastStepIdx, and never invokes agy -p /compact", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-compact-ok-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const convDir = path.join(home, "conversations");
      fs.mkdirSync(convDir, { recursive: true });
      const logFile = path.join(work, "calls.log");

      const db = new DatabaseSync(path.join(convDir, "conv-compact.db"));
      db.exec(
        "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER)",
      );
      db.prepare(
        "INSERT INTO steps (idx, step_type, status) VALUES (?, ?, ?)",
      ).run(0, 14, 3);
      db.prepare(
        "INSERT INTO steps (idx, step_type, status) VALUES (?, ?, ?)",
      ).run(1, 15, 3);
      db.close();

      const store = new SessionStore(
        path.join(stateDir, "sessions.json"),
        stateDir,
      );
      await store.persist("sess-1", {
        conversationId: "conv-compact",
        lastStepIdx: 1,
        modelId: "gemini-4-neon-high",
        thoughtLevel: null,
        permissionMode: null,
        sandbox: false,
        cwd: work,
        additionalDirs: [],
        title: null,
        updatedAt: new Date().toISOString(),
      });

      const binary = writeCompactFakeAgy({
        dir: work,
        conversationsDir: convDir,
        supportsResume: true,
        logFile,
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const updates: unknown[] = [];
      const client = {
        async update(_sessionId: string, update: unknown) {
          updates.push(update);
        },
      };

      const res = await agent.prompt(
        {
          sessionId: "sess-1",
          prompt: [{ type: "text", text: "/compact" }],
        },
        client as never,
      );

      expect(res.stopReason).toBe("end_turn");
      expect((res as any).usage?.totalTokens).toBe(1200);
      expect(
        updates.some(
          (u: any) =>
            u?.sessionUpdate === "agent_message_chunk" &&
            u?.content?.text === "Compacted conversation.",
        ),
      ).toBe(true);
      expect(
        updates.some(
          (u: any) => u?.sessionUpdate === "usage_update" && u?.used === 1200,
        ),
      ).toBe(true);

      const persisted = await store.restore("sess-1");
      expect(persisted?.lastStepIdx).toBe(6);

      const calls = fs.readFileSync(logFile, "utf8");
      expect(calls).toContain("acp");
      expect(calls).not.toMatch(/(?:^|\s)-p(?:\s|$)/);
      agent.dispose();
    });

    test("refuses /compact before any conversation has started without invoking agy", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-compact-empty-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const convDir = path.join(home, "conversations");
      fs.mkdirSync(convDir, { recursive: true });
      const logFile = path.join(work, "calls.log");

      const binary = writeCompactFakeAgy({
        dir: work,
        conversationsDir: convDir,
        supportsResume: true,
        logFile,
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const client = { async update() {} };
      const created = await agent.newSession({ cwd: work }, client as never);

      await expect(
        agent.prompt(
          {
            sessionId: created.sessionId,
            prompt: [{ type: "text", text: "/compact" }],
          },
          client as never,
        ),
      ).rejects.toThrow(/conversation/i);

      const calls = fs.readFileSync(logFile, "utf8");
      expect(calls).not.toContain("rpc:session/prompt");
      expect(calls).not.toMatch(/(?:^|\s)-p(?:\s|$)/);
      agent.dispose();
    });

    test("refuses /compact cleanly when the resolved CLI lacks ACP resume support", async () => {
      const work = fs.mkdtempSync(
        path.join(os.tmpdir(), "agy-compact-noresume-"),
      );
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const convDir = path.join(home, "conversations");
      fs.mkdirSync(convDir, { recursive: true });
      const logFile = path.join(work, "calls.log");

      const store = new SessionStore(
        path.join(stateDir, "sessions.json"),
        stateDir,
      );
      await store.persist("sess-2", {
        conversationId: "conv-old",
        lastStepIdx: 1,
        modelId: "gemini-4-neon-high",
        thoughtLevel: null,
        permissionMode: null,
        sandbox: false,
        cwd: work,
        additionalDirs: [],
        title: null,
        updatedAt: new Date().toISOString(),
      });

      const binary = writeCompactFakeAgy({
        dir: work,
        conversationsDir: convDir,
        supportsResume: false,
        logFile,
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const client = { async update() {} };
      await expect(
        agent.prompt(
          {
            sessionId: "sess-2",
            prompt: [{ type: "text", text: "/compact" }],
          },
          client as never,
        ),
      ).rejects.toThrow(/compaction/i);

      const calls = fs.readFileSync(logFile, "utf8");
      expect(calls).not.toMatch(/(?:^|\s)-p(?:\s|$)/);
      agent.dispose();
    });

    test("preserves -32000 Authentication required errors during compaction", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-compact-auth-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const convDir = path.join(home, "conversations");
      fs.mkdirSync(convDir, { recursive: true });
      const logFile = path.join(work, "calls.log");

      const store = new SessionStore(
        path.join(stateDir, "sessions.json"),
        stateDir,
      );
      await store.persist("sess-3", {
        conversationId: "conv-auth",
        lastStepIdx: 1,
        modelId: "gemini-4-neon-high",
        thoughtLevel: null,
        permissionMode: null,
        sandbox: false,
        cwd: work,
        additionalDirs: [],
        title: null,
        updatedAt: new Date().toISOString(),
      });

      const binary = writeCompactFakeAgy({
        dir: work,
        conversationsDir: convDir,
        supportsResume: true,
        authError: true,
        logFile,
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const client = { async update() {} };
      let caught: any;
      try {
        await agent.prompt(
          {
            sessionId: "sess-3",
            prompt: [{ type: "text", text: "/compact" }],
          },
          client as never,
        );
      } catch (error) {
        caught = error;
      }
      expect(caught?.code).toBe(-32000);
      expect(String(caught?.message)).toMatch(/Authentication required/i);
      agent.dispose();
    });
  },
);
