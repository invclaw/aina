import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MAX_REPLAY_CACHE } from "../../src/constants";
import { conversationDbPath } from "../../src/conversation/database";
import { ReplayCache } from "../../src/conversation/replay";
import { StepPayload } from "../../src/gen/steps";

describe("conversation/replay", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-replay-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function createMockDb(id: string) {
    const dbPath = conversationDbPath(tempDir, id);
    const sqlite = new Database(dbPath);
    sqlite
      .query(
        "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
      )
      .run();
    sqlite.close();
  }

  function appendStep(
    id: string,
    idx: number,
    stepType: number,
    payloadObj: any,
  ) {
    const dbPath = conversationDbPath(tempDir, id);
    const sqlite = new Database(dbPath);
    const payload = StepPayload.encode(StepPayload.create(payloadObj)).finish();
    sqlite
      .query(
        "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
      )
      .run(idx, stepType, 0, payload);
    sqlite.close();
  }

  function sleep(ms: number) {
    const end = Date.now() + ms;
    while (Date.now() < end) {}
  }

  test("ReplayCache caches identical reads", () => {
    createMockDb("c1");
    appendStep("c1", 1, 14, { userPrompt: { text: "user" } });

    const cache = new ReplayCache();
    const result1 = cache.get(tempDir, "c1", { skipNarration: false });

    expect(result1).not.toBeNull();
    expect(result1?.updates.length).toBe(1);

    const result2 = cache.get(tempDir, "c1", { skipNarration: false });
    expect(result1).toEqual(result2);
  });

  test("ReplayCache appends incremental tail dynamically", () => {
    createMockDb("c2");
    appendStep("c2", 1, 14, { userPrompt: { text: "prompt1" } });

    const cache = new ReplayCache();
    const result1 = cache.get(tempDir, "c2", { skipNarration: false });
    expect(result1?.updates.length).toBe(1);

    sleep(10);

    appendStep("c2", 2, 14, { userPrompt: { text: "prompt2" } });

    const result2 = cache.get(tempDir, "c2", { skipNarration: false });
    expect(result2?.updates.length).toBe(2);
    expect(result2?.maxIdx).toBe(2);
    expect(result1).not.toBe(result2);
  });

  test("ReplayCache discards oldest based on LRU limits", () => {
    const cache = new ReplayCache();

    for (let i = 0; i <= MAX_REPLAY_CACHE; i++) {
      const id = `lru-${i}`;
      createMockDb(id);
      appendStep(id, 1, 14, { userPrompt: { text: `user ${i}` } });
      cache.get(tempDir, id, { skipNarration: false });
    }

    const evictedResult = cache.get(tempDir, "lru-0", { skipNarration: false });
    expect(evictedResult).not.toBeNull();
    expect(evictedResult?.updates.length).toBe(1);
  });

  test("ReplayCache re-translates when options change", () => {
    createMockDb("c3");
    appendStep("c3", 1, 14, { userPrompt: { text: "user" } });

    const cache = new ReplayCache();
    const result1 = cache.get(tempDir, "c3", { skipNarration: false });

    const result2 = cache.get(tempDir, "c3", { skipNarration: true });
    expect(result1).not.toBe(result2);
  });
});
