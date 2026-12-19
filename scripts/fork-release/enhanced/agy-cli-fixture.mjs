import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const home = process.env.HOME;
if (!home) throw new Error("HOME is required");
const hookDir = join(home, "hook");
const convDir = join(home, ".gemini", "antigravity-cli", "conversations");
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
  return Buffer.concat([
    encodeVarint(tag),
    encodeVarint(payload.length),
    payload,
  ]);
}

function encodeUserPromptStep(text) {
  const inner = encodeBytes(18, Buffer.from(text, "utf8"));
  return encodeBytes(154, inner);
}

function encodeAgentTextStep(text) {
  const inner = encodeBytes(10, Buffer.from(text, "utf8"));
  return encodeBytes(162, inner);
}

if (args[0] === "--version") {
  process.stdout.write("1.5.28\n");
  process.exit(0);
}

if (args[0] === "models") {
  process.stdout.write(
    "gemini-3.6-flash-medium Gemini 3.6 Flash\nselected Selected Fixture\n",
  );
  process.exit(0);
}

if (args[0] === "plugin" && args[1] === "list") {
  const list = existsSync(join(hookDir, "hooks.json"))
    ? [
        {
          name: "agy-acp-steer",
          enabled: true,
          path: hookDir,
          hooks: ["agy-acp-steer"],
        },
      ]
    : [];
  process.stdout.write(JSON.stringify(list) + "\n");
  process.exit(0);
}

if (args[0] === "plugin" && args[1] === "install" && args[2]) {
  rmSync(hookDir, { recursive: true, force: true });
  cpSync(args[2], hookDir, { recursive: true });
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

if (!prompt) {
  process.exit(1);
}

mkdirSync(convDir, { recursive: true });
const cid = conversationId || `conv-${randomUUID().slice(0, 8)}`;
const dbPath = join(convDir, `${cid}.db`);
const memoryPath = join(convDir, `${cid}.tokens.json`);

const db = new DatabaseSync(dbPath);
db.exec(
  "CREATE TABLE IF NOT EXISTS steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
);

const countRow = db.prepare("SELECT COUNT(*) AS count FROM steps").get();
const initialNumSteps = Number(countRow?.count ?? 0);

const hooksPath = join(hookDir, "hooks.json");
if (existsSync(hooksPath) && process.env.AGY_ACP_STEER_IPC) {
  const manifest = JSON.parse(readFileSync(hooksPath, "utf8"));
  const preHook = manifest?.["agy-acp-steer"]?.PreInvocation?.[0]?.command;
  if (typeof preHook === "string") {
    execFileSync("/bin/sh", ["-c", preHook], {
      cwd: hookDir,
      input: JSON.stringify({ conversationId: cid, initialNumSteps }),
      stdio: ["pipe", "pipe", "inherit"],
    });
  }
}

let tokens = [];
if (existsSync(memoryPath)) {
  tokens = JSON.parse(readFileSync(memoryPath, "utf8"));
}
const rememberMatch = prompt.match(/Remember token ([A-Z0-9]+)/);
let reply;
if (rememberMatch) {
  const token = rememberMatch[1];
  if (!tokens.includes(token)) tokens.push(token);
  writeFileSync(memoryPath, JSON.stringify(tokens));
  reply = token;
} else {
  reply = tokens.length > 0 ? tokens.join(" ") : "NONE";
}

const insert = db.prepare(
  "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
);
insert.run(initialNumSteps, 14, 3, encodeUserPromptStep(prompt));
insert.run(initialNumSteps + 1, 15, 3, encodeAgentTextStep(reply));
db.close();
