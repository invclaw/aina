// @ts-nocheck
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  ConversationDb,
  conversationDbPath,
  readRows,
  statConversation,
} from "../../src/conversation/database";
import { StepPayload } from "../../src/gen/steps";

describe("conversation/database", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-db-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test("conversationDbPath returns correct path", () => {
    const dbPath = conversationDbPath(tempDir, "test-id");
    expect(dbPath).toBe(path.join(tempDir, "test-id.db"));
  });

  test("statConversation returns stat for existing db", () => {
    const dbPath = conversationDbPath(tempDir, "test-id");
    fs.writeFileSync(dbPath, "mock data");

    const stat = statConversation(tempDir, "test-id");
    expect(stat).not.toBeNull();
    expect(stat?.size).toBe(9);
    expect(stat?.mtimeMs).toBeGreaterThan(0);
  });

  test("statConversation returns null for missing db", () => {
    const stat = statConversation(tempDir, "missing-id");
    expect(stat).toBeNull();
  });

  test("ConversationDb.open returns null if db doesn't exist", () => {
    const db = ConversationDb.open(tempDir, "missing");
    expect(db).toBeNull();
  });

  test("ConversationDb.open returns null if unreadable or invalid db", () => {
    const dbPath = conversationDbPath(tempDir, "invalid");
    fs.writeFileSync(dbPath, "invalid-sqlite-file");
    const db = ConversationDb.open(tempDir, "invalid");
    expect(db).toBeNull();
  });

  test("ConversationDb.open returns null and logs error if steps table is missing", () => {
    const dbPath = conversationDbPath(tempDir, "no-steps");
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec("CREATE TABLE other (id INTEGER)");
    sqlite.close();

    const errorMock = vi.fn();
    const originalError = console.error;
    console.error = errorMock;
    try {
      const db = ConversationDb.open(tempDir, "no-steps");
      expect(db).toBeNull();
      expect(errorMock).toHaveBeenCalled();
      expect(errorMock.mock.calls[0][0]).toContain("steps table not found");
    } finally {
      console.error = originalError;
    }
  });

  test("ConversationDb.open succeeds if steps table exists", () => {
    const dbPath = conversationDbPath(tempDir, "valid");
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );
    sqlite.close();

    const db = ConversationDb.open(tempDir, "valid");
    expect(db).not.toBeNull();
    db?.close();
  });

  test("readAfter decodes rows correctly", () => {
    const dbPath = conversationDbPath(tempDir, "read");
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );

    const emptyPayload = StepPayload.encode(StepPayload.create({})).finish();

    sqlite
      .prepare(
        "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
      )
      .run(1, 14, 0, emptyPayload);

    sqlite
      .prepare(
        "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
      )
      .run(2, 15, 0, emptyPayload);

    sqlite.close();

    const db = ConversationDb.open(tempDir, "read");
    expect(db).not.toBeNull();

    const rows = db!.readAfter(0);
    expect(rows.length).toBe(2);

    expect(rows[0].idx).toBe(1);
    expect(rows[0].stepType).toBe(14);
    expect(rows[0].status).toBe(0);

    expect(rows[1].idx).toBe(2);
    expect(rows[1].stepType).toBe(15);
    expect(rows[1].status).toBe(0);

    db!.close();
  });

  test("readRows one-shot read", () => {
    const dbPath = conversationDbPath(tempDir, "oneshot");
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );

    const emptyPayload = StepPayload.encode(StepPayload.create({})).finish();
    sqlite
      .prepare(
        "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
      )
      .run(10, 23, 0, emptyPayload);
    sqlite.close();

    const rows = readRows(tempDir, "oneshot", 5);
    expect(rows).not.toBeNull();
    expect(rows!.length).toBe(1);
    expect(rows![0].idx).toBe(10);
  });

  test("readRows rejects malformed integer columns instead of defaulting to zero", () => {
    const dbPath = conversationDbPath(tempDir, "malformed");
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec(
      "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
    );
    const emptyPayload = StepPayload.encode(StepPayload.create({})).finish();
    sqlite
      .prepare(
        "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)",
      )
      .run(1, 14, null, emptyPayload);
    sqlite.close();

    expect(() => readRows(tempDir, "malformed", 0)).toThrow(
      /status is not an integer/,
    );
  });

  test("readRows returns null for missing DB", () => {
    const rows = readRows(tempDir, "missing-oneshot", 5);
    expect(rows).toBeNull();
  });

  test("Database constructor throwing error returns null", () => {
    const dbPath = conversationDbPath(tempDir, "dir-as-file");
    fs.mkdirSync(dbPath);

    const db = ConversationDb.open(tempDir, "dir-as-file");
    expect(db).toBeNull();
  });
});
