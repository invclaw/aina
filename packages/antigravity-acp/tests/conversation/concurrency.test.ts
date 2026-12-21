import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  assertForkCheckpointBoundary,
  forkLastStep,
  turnCheckpoint,
} from "../../src/agy/fork";
import {
  conversationDbPath,
  verifyHistory,
} from "../../src/conversation/database";
import { StreamPoller } from "../../src/conversation/streaming";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("concurrent WAL conversation DB access", () => {
  test("reads monotonically, forks at a completed checkpoint, and preserves DB integrity while a deterministic writer appends and checkpoints", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-wal-conc-"));
    tempDirs.push(dir);
    const sourceId = "conv-live";
    const forkedId = "conv-forked";
    const totalTurns = 75;
    const totalSteps = totalTurns * 2;
    const writerScript = path.join(dir, "writer.mjs");

    fs.writeFileSync(
      writerScript,
      `import { DatabaseSync } from "node:sqlite";
const [dbPath, turnsStr] = process.argv.slice(2);
const totalTurns = Number(turnsStr);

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
function encodeUser(text) {
  return encodeBytes(154, encodeBytes(18, Buffer.from(text, "utf8")));
}
function encodeAgent(text) {
  return encodeBytes(162, encodeBytes(10, Buffer.from(text, "utf8")));
}

const db = new DatabaseSync(dbPath);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA busy_timeout = 5000;");
db.exec(
  "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
);
const insert = db.prepare(
  "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let turn = 0; turn < totalTurns; turn++) {
  const base = turn * 2;
  db.exec("BEGIN IMMEDIATE");
  insert.run(base, 14, 3, encodeUser(\`prompt-\${turn}\`));
  insert.run(base + 1, 15, 3, encodeAgent(\`reply-\${turn}\`));
  db.exec("COMMIT");
  if ((turn + 1) % 15 === 0) {
    db.exec("PRAGMA wal_checkpoint(PASSIVE)");
  }
  await sleep(2);
}
db.close();
`,
    );

    const dbPath = conversationDbPath(dir, sourceId);
    const writer = spawn(
      process.execPath,
      [writerScript, dbPath, String(totalTurns)],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let writerStderr = "";
    writer.stderr.on("data", (chunk: Buffer) => {
      writerStderr += chunk.toString();
    });
    const writerDone = once(writer, "close");

    const poller = new StreamPoller({
      dir,
      conversationId: sourceId,
      baseStepIdx: -1,
      skipNarration: false,
      snapshot: null,
    });

    let writerFinished = false;
    void writerDone.then(() => {
      writerFinished = true;
    });

    let prevMaxIdx = -1;
    let pollCount = 0;
    let forkedCheckpointStep: number | null = null;
    const observedReplies: string[] = [];

    try {
      while (!writerFinished) {
        const updates = poller.poll();
        pollCount += 1;
        expect(poller.lastStepIdx).toBeGreaterThanOrEqual(prevMaxIdx);
        prevMaxIdx = poller.lastStepIdx;

        for (const update of updates) {
          if (
            update.sessionUpdate === "agent_message_chunk" &&
            update.content.type === "text"
          ) {
            observedReplies.push(update.content.text);
          }
        }

        if (forkedCheckpointStep === null && poller.lastStepIdx >= 19) {
          const checkpoint = turnCheckpoint(dir, sourceId, -1, 19);
          expect(checkpoint).toBe("step-19");
          const srcDb = new DatabaseSync(dbPath, {
            readOnly: true,
            timeout: 5000,
          });
          const dstDb = new DatabaseSync(conversationDbPath(dir, forkedId));
          try {
            dstDb.exec(
              "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
            );
            const rows = srcDb
              .prepare(
                "SELECT idx, step_type, status, step_payload, error_details, permissions, task_details FROM steps WHERE idx <= ? ORDER BY idx ASC",
              )
              .all(19);
            const insertFork = dstDb.prepare(
              "INSERT INTO steps (idx, step_type, status, step_payload, error_details, permissions, task_details) VALUES (?, ?, ?, ?, ?, ?, ?)",
            );
            for (const row of rows) {
              insertFork.run(
                row.idx,
                row.step_type,
                row.status,
                row.step_payload,
                row.error_details,
                row.permissions,
                row.task_details,
              );
            }
          } finally {
            srcDb.close();
            dstDb.close();
          }
          assertForkCheckpointBoundary(dir, sourceId, forkedId, {
            id: "step-19",
            stepIdx: 19,
          });
          expect(forkLastStep(dir, forkedId)).toBe(19);
          forkedCheckpointStep = 19;
        }
        await sleep(2);
      }

      const [exitCode] = (await writerDone) as [number | null];
      expect(exitCode, writerStderr).toBe(0);

      for (const update of poller.poll()) {
        if (
          update.sessionUpdate === "agent_message_chunk" &&
          update.content.type === "text"
        ) {
          observedReplies.push(update.content.text);
        }
      }
    } finally {
      poller.close();
    }

    expect(pollCount).toBeGreaterThan(5);
    expect(forkedCheckpointStep).toBe(19);
    expect(poller.lastStepIdx).toBe(totalSteps - 1);
    expect(observedReplies).toEqual(
      Array.from({ length: totalTurns }, (_, idx) => `reply-${idx}`),
    );
    expect(verifyHistory(dir, sourceId)).toBe(totalSteps - 1);
    expect(forkLastStep(dir, sourceId)).toBe(totalSteps - 1);

    assertForkCheckpointBoundary(dir, sourceId, forkedId, {
      id: "step-19",
      stepIdx: 19,
    });

    const verifyDb = new DatabaseSync(dbPath, {
      readOnly: true,
      timeout: 5000,
    });
    try {
      const check = verifyDb.prepare("PRAGMA integrity_check").get();
      expect(check?.integrity_check).toBe("ok");
    } finally {
      verifyDb.close();
    }
  });
});
