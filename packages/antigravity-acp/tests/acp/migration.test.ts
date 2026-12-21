import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgyAcpAgent } from "../../src/acp/agent";
import { StepPayload } from "../../src/gen/steps";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const id = "2ad0eec1-d880-4ce0-af40-7985b888b652";
const sessionId = `native:${id}`;
const client = { update: async () => {} };
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "agy-upgrade-"));
  roots.push(dir);
  writeFileSync(join(dir, "models.json"), JSON.stringify(["fixture-model"]));
  const binary = join(dir, "agy");
  writeFileSync(
    binary,
    `#!${process.execPath}
import { Database } from 'bun:sqlite';
if (process.argv.includes('models')) {
 console.log('fixture-model Fixture Model');
 process.exit(0);
}
if (process.argv.includes('--conversation')) {
 const id = process.argv[process.argv.indexOf('--conversation') + 1];
 const { StepPayload } = await import(${JSON.stringify(join(import.meta.dir, "../../src/gen/steps.ts"))});
 const db = new Database(id + '.db');
 const first = db.query('SELECT step_payload FROM steps ORDER BY idx LIMIT 1').get();
 const text = StepPayload.decode(first.step_payload).userPrompt.text;
 db.run('INSERT INTO steps (idx,step_type,status,step_payload) VALUES (1,15,3,?)',[StepPayload.encode(StepPayload.create({agentText:{text}})).finish()]);
 db.close();
}`,
    { mode: 0o755 },
  );
  const file = join(dir, "sessions.json");
  const history = join(dir, `${id}.db`);
  function seed() {
    const db = new Database(history);
    db.run(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );
    db.run(
      "INSERT INTO steps (idx,step_type,status,step_payload) VALUES (0,14,3,?)",
      [
        StepPayload.encode(
          StepPayload.create({ userPrompt: { text: "prior-marker-139" } }),
        ).finish(),
      ],
    );
    db.close();
  }
  const agent = () =>
    new AgyAcpAgent({
      binary,
      workingDir: dir,
      conversationsDir: dir,
      stateDir: dir,
      skipNarration: true,
      version: "1",
    });
  return { agent, seed, dir, file, history };
}

test("only the original host history can establish a native mapping, and restart retains prior context", async () => {
  const { agent, seed, dir, file, history } = fixture();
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
  const { agent, seed, dir, file } = fixture();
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
