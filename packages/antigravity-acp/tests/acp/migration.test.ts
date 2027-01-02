import { agyLauncher } from "../agy-test-support";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { afterEach, expect, test } from "vitest";
import { AgyAcpAgent } from "../../src/acp/agent";

function encodeUserPrompt(text: string): Uint8Array {
  const writer = new BinaryWriter();
  writer.tag(19, 2).fork().tag(2, 2).string(text).join();
  return writer.finish();
}

const roots: string[] = [];
const agents: AgyAcpAgent[] = [];
afterEach(async () => {
  for (const a of agents.splice(0)) a.dispose();
  for (const dir of roots.splice(0))
    await rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 100,
    });
});
const id = "2ad0eec1-d880-4ce0-af40-7985b888b652";
const sessionId = `native:${id}`;
const client = { update: async () => {} };
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "agy-upgrade-"));
  roots.push(dir);
  writeFileSync(join(dir, "models.json"), JSON.stringify(["fixture-model"]));
  const script = join(dir, "agy-fake.mjs");
  writeFileSync(
    script,
    `import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline";
import { join } from "node:path";

if (process.argv.includes("models")) {
  console.log("fixture-model Fixture Model");
  process.exit(0);
}
if (process.argv[2] === "acp") {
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
          agentCapabilities: { sessionCapabilities: { fork: {}, resume: {}, load: {} } },
        },
      }));
    } else if (msg.method === "session/resume" || msg.method === "session/load") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId } }));
    } else if (msg.method === "session/set_config_option") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }));
    } else if (msg.method === "session/prompt") {
      const convId = msg.params.sessionId;
      const db = new DatabaseSync(join(process.cwd(), convId + ".db"));
      const first = db.prepare("SELECT step_payload FROM steps ORDER BY idx LIMIT 1").get();
      const raw = Buffer.from(first.step_payload).toString("utf8");
      const match = raw.match(/prior-marker-\\d+/);
      const text = match ? match[0] : "";
      db.close();
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: convId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
        },
      }));
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }));
    } else if (msg.id !== undefined) {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
    }
  });
}
`,
  );
  const binary = await agyLauncher(dir, script);
  const file = join(dir, "sessions.json");
  const history = join(dir, `${id}.db`);
  function seed() {
    const db = new DatabaseSync(history);
    db.exec(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );
    db.prepare(
      "INSERT INTO steps (idx,step_type,status,step_payload) VALUES (0,14,3,?)",
    ).run(encodeUserPrompt("prior-marker-139"));
    db.close();
  }
  const agent = () => {
    const a = new AgyAcpAgent({
      binary,
      workingDir: dir,
      conversationsDir: dir,
      stateDir: dir,
      skipNarration: true,
      version: "1",
    });
    agents.push(a);
    return a;
  };
  return { agent, seed, dir, file, history };
}

test("only the original host history can establish a native mapping, and restart retains prior context", async () => {
  const { agent, seed, dir, file, history } = await fixture();
  const resume = () => agent().resumeSession({ sessionId, cwd: dir }, client);
  await expect(resume()).rejects.toThrow(/history/i);
  seed();
  await Promise.all([resume(), resume()]);
  const restarted = agent();
  await restarted.resumeSession({ sessionId, cwd: dir }, client);
  await restarted.setConfigOption({
    sessionId,
    configId: "model",
    value: "fixture-model",
  });
  const replies: string[] = [];
  await restarted.prompt(
    { sessionId, prompt: [{ type: "text", text: "recall" }] },
    {
      update: async (_id, update) => {
        if (update.sessionUpdate === "agent_message_chunk")
          replies.push(update.content.text);
      },
    },
  );
  expect(replies).toEqual(["prior-marker-139"]);
  expect(JSON.parse(readFileSync(file, "utf8")).sessions).toEqual({
    [sessionId]: expect.objectContaining({ conversationId: id }),
  });
  rmSync(history);
  await expect(resume()).rejects.toThrow(/history/i);
});

test("preserves legacy snake-case mappings and refuses aliases or missing adapter sessions", async () => {
  const { agent, seed, dir, file } = await fixture();
  seed();
  writeFileSync(
    file,
    JSON.stringify({
      sessions: { old: { conversation_id: id, last_step_idx: 0, cwd: dir } },
    }),
  );
  await agent().resumeSession({ sessionId: "old", cwd: dir }, client);
  await expect(
    agent().resumeSession({ sessionId, cwd: dir }, client),
  ).rejects.toThrow(/already/i);
  await expect(
    agent().loadSession({ sessionId: id, cwd: dir }, client),
  ).rejects.toThrow();
  await expect(
    agent().prompt({ sessionId: "missing", prompt: [] }, client),
  ).rejects.toThrow();
});
