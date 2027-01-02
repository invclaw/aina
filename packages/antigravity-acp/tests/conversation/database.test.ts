import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  conversationDbPath,
  verifyHistory,
} from "../../src/conversation/database";

function encodeUserPrompt(text: string): Uint8Array {
  const writer = new BinaryWriter();
  writer.tag(19, 2).fork().tag(2, 2).string(text).join();
  return writer.finish();
}

describe("conversation/database", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-db-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("conversationDbPath joins directory and .db filename", () => {
    expect(conversationDbPath("/tmp/conv", "abc-123")).toBe(
      path.join("/tmp/conv", "abc-123.db"),
    );
  });

  test("verifyHistory returns the max step index when a valid user prompt exists", () => {
    const db = new DatabaseSync(conversationDbPath(tempDir, "valid-conv"));
    db.exec(
      "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)",
    );
    db.prepare(
      "INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)",
    ).run(0, 14, encodeUserPrompt("hello"));
    db.prepare(
      "INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)",
    ).run(3, 15, new Uint8Array());
    db.close();

    expect(verifyHistory(tempDir, "valid-conv")).toBe(3);
  });

  test("verifyHistory rejects invalid ids, missing files, and unreadable prompts", () => {
    expect(() => verifyHistory(tempDir, "../escape")).toThrow(/Invalid/i);
    expect(() => verifyHistory(tempDir, "missing-conv")).toThrow(/Missing/i);

    const db = new DatabaseSync(conversationDbPath(tempDir, "empty-conv"));
    db.exec(
      "CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)",
    );
    db.prepare(
      "INSERT INTO steps (idx, step_type, step_payload) VALUES (?, ?, ?)",
    ).run(0, 14, new Uint8Array());
    db.close();

    expect(() => verifyHistory(tempDir, "empty-conv")).toThrow(/user prompt/i);
  });
});
