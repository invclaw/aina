import { agyLauncher } from "../agy-test-support";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { AgyAcpAgent } from "../../src/acp/agent";
import {
  parseAgyAppDataDirArg,
  resolveAgyAccountPaths,
} from "../../src/agy/cli";
import { buildAgyArgs } from "../../src/agy/process";
import { StepPayload } from "../../src/gen/steps";

const roots: string[] = [];
afterEach(async () => {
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
function encodeAgentText(text) {
  return encodeBytes(162, encodeBytes(10, Buffer.from(text, "utf8")));
}
if (process.argv.includes("models")) {
  console.log("fixture-model Fixture Model");
  process.exit(0);
}
if (process.argv.includes("--conversation")) {
  const convId = process.argv[process.argv.indexOf("--conversation") + 1];
  const db = new DatabaseSync(convId + ".db");
  const first = db.prepare("SELECT step_payload FROM steps ORDER BY idx LIMIT 1").get();
  const raw = Buffer.from(first.step_payload).toString("utf8");
  const match = raw.match(/prior-marker-\\d+/);
  const text = match ? match[0] : "";
  db.prepare("INSERT INTO steps (idx,step_type,status,step_payload) VALUES (1,15,3,?)").run(encodeAgentText(text));
  db.close();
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
    ).run(
      StepPayload.encode(
        StepPayload.create({ userPrompt: { text: "prior-marker-139" } }),
      ).finish(),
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

test("parses --app-data-dir, resolves Desktop store conversationsDir, forwards --app_data_dir, and skips externally appended steps", async () => {
  expect(parseAgyAppDataDirArg(["--app-data-dir", "antigravity"])).toBe(
    "antigravity",
  );
  expect(parseAgyAppDataDirArg(["--app_data_dir=antigravity-ide"])).toBe(
    "antigravity-ide",
  );
  expect(
    parseAgyAppDataDirArg(["--app-data-dir", "../escape"]),
  ).toBeUndefined();

  const paths = resolveAgyAccountPaths(
    { HOME: "/Users/demo", GEMINI_DIR: "/tmp/custom-gemini" },
    { appDataDir: "antigravity" },
  );
  expect(paths.conversationsDir).toBe(
    "/tmp/custom-gemini/antigravity/conversations",
  );

  expect(
    buildAgyArgs({
      appDataDir: "antigravity",
      workingDir: "/tmp/work",
      conversationId: id,
      modelId: "fixture-model",
      permissionMode: null,
      prompt: "hello",
    }).slice(0, 4),
  ).toEqual(["--app_data_dir", "antigravity", "--add-dir", "/tmp/work"]);

  const { dir, history, seed } = await fixture();
  seed();
  const capturedArgsFile = join(dir, "captured-args.json");
  const binary = join(dir, "agy-desktop");
  const desktopScript = join(dir, "agy-desktop.mjs");
  writeFileSync(
    desktopScript,
    `import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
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
function encodeAgentText(text) {
  return encodeBytes(162, encodeBytes(10, Buffer.from(text, "utf8")));
}
if (process.argv.includes("models")) {
  console.log("fixture-model Fixture Model");
  process.exit(0);
}
writeFileSync(${JSON.stringify(capturedArgsFile)}, JSON.stringify(process.argv.slice(2)));
const convId = process.argv[process.argv.indexOf("--conversation") + 1];
const db = new DatabaseSync(convId + ".db");
const maxRow = db.prepare("SELECT COALESCE(MAX(idx), -1) AS m FROM steps").get();
const nextIdx = (maxRow?.m ?? -1) + 1;
db.prepare("INSERT INTO steps (idx,step_type,status,step_payload) VALUES (?,15,3,?)").run(nextIdx, encodeAgentText("bb-follow-up"));
db.close();`,
  );
  writeFileSync(
    binary,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(desktopScript)} "$@"\n`,
    { mode: 0o755 },
  );

  const desktopAgent = new AgyAcpAgent({
    binary,
    appDataDir: "antigravity",
    workingDir: dir,
    conversationsDir: dir,
    stateDir: dir,
    skipNarration: true,
    version: "1",
  });
  await desktopAgent.resumeSession({ sessionId, cwd: dir }, client);

  const externalDb = new DatabaseSync(history);
  externalDb
    .prepare(
      "INSERT INTO steps (idx,step_type,status,step_payload) VALUES (1,15,3,?)",
    )
    .run(
      StepPayload.encode(
        StepPayload.create({ agentText: { text: "external-desktop-turn" } }),
      ).finish(),
    );
  externalDb.close();

  const replies: string[] = [];
  await desktopAgent.setConfigOption({
    sessionId,
    configId: "model",
    value: "fixture-model",
  });
  await desktopAgent.prompt(
    { sessionId, prompt: [{ type: "text", text: "from bb" }] },
    {
      update: async (_id, update) => {
        if (update.sessionUpdate === "agent_message_chunk") {
          replies.push(update.content.text);
        }
      },
    },
  );
  expect(replies).toEqual(["bb-follow-up"]);
  const capturedArgs = JSON.parse(readFileSync(capturedArgsFile, "utf8"));
  expect(capturedArgs.slice(0, 2)).toEqual(["--app_data_dir", "antigravity"]);
});

test("resumes cleanly closed WAL-mode conversations when -shm and -wal sidecars are absent", async () => {
  const { agent, dir, history } = await fixture();
  const db = new DatabaseSync(history);
  db.exec("PRAGMA journal_mode=WAL");
  db.exec(
    "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
  );
  db.prepare(
    "INSERT INTO steps (idx,step_type,status,step_payload) VALUES (0,14,3,?)",
  ).run(
    StepPayload.encode(
      StepPayload.create({ userPrompt: { text: "wal-idle-marker" } }),
    ).finish(),
  );
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  rmSync(`${history}-shm`, { force: true });
  rmSync(`${history}-wal`, { force: true });

  await agent().resumeSession({ sessionId, cwd: dir }, client);
  await agent().loadSession({ sessionId, cwd: dir }, client);
});
