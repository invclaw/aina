import { Database, type Statement } from "bun:sqlite";
import * as fs from "node:fs";
import * as path from "node:path";
import { StepPayload } from "../gen/steps";
import type { StepRow } from "../types";
import {
  decodeErrorDetails,
  decodeErrorMessageStep,
  decodePermissions,
  decodeTaskDetails,
  decodeToolOutput,
} from "./columns";

const SELECT_ROWS =
  "SELECT idx, step_type, status, step_payload, error_details, permissions, task_details " +
  "FROM steps WHERE idx > ? ORDER BY idx";

interface RawRow {
  idx: number;
  step_type: number;
  status: number;
  step_payload: unknown;
  error_details: unknown;
  permissions: unknown;
  task_details: unknown;
}

function toUint8(v: unknown): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (Buffer.isBuffer(v)) return new Uint8Array(v);
  return new Uint8Array(0);
}

function decodeColumn<T>(v: unknown, decode: (b: Uint8Array) => T): T | null {
  const bytes = toUint8(v);
  return bytes.length === 0 ? null : decode(bytes);
}

export const ERROR_MESSAGE_STEP_TYPE = 17;

function rowToStep(r: RawRow): StepRow {
  const rawPayload = toUint8(r.step_payload);
  return {
    idx: r.idx,
    stepType: r.step_type,
    status: r.status ?? 0,
    stepPayload: StepPayload.decode(rawPayload),
    toolOutput: decodeColumn(rawPayload, decodeToolOutput),
    error:
      decodeColumn(r.error_details, decodeErrorDetails) ??
      (r.step_type === ERROR_MESSAGE_STEP_TYPE
        ? decodeErrorMessageStep(rawPayload)
        : null),
    permission: decodeColumn(r.permissions, decodePermissions),
    task: decodeColumn(r.task_details, decodeTaskDetails),
  };
}

export function conversationDbPath(dir: string, id: string): string {
  return path.join(dir, `${id}.db`);
}

export function verifyHistory(dir: string, id: string): number {
  if (!/^[a-zA-Z0-9_-]+$/.test(id))
    throw new Error("Invalid AGY history identity");
  const file = conversationDbPath(dir, id);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
    throw new Error("Missing AGY history on this host");
  const db = new Database(file, { readonly: true });
  try {
    const row = db
      .query<{ last: number; payload: Uint8Array }, []>(
        `SELECT (SELECT MAX(idx) FROM steps) AS last, step_payload AS payload FROM steps WHERE step_type = 14 ORDER BY idx LIMIT 1`,
      )
      .get();
    if (
      !row ||
      !Number.isSafeInteger(row.last) ||
      !StepPayload.decode(row.payload).userPrompt
    )
      throw new Error("No readable user prompt in AGY history");
    return row.last;
  } finally {
    db.close();
  }
}

export interface DbStat {
  mtimeMs: number;
  size: number;
}

export function statConversation(dir: string, id: string): DbStat | null {
  try {
    const s = fs.statSync(conversationDbPath(dir, id));
    return { mtimeMs: s.mtimeMs, size: s.size };
  } catch {
    return null;
  }
}

export class ConversationDb {
  private constructor(
    private readonly db: Database,
    private readonly stmt: Statement,
  ) {}

  static open(dir: string, id: string): ConversationDb | null {
    const dbPath = conversationDbPath(dir, id);
    if (!fs.existsSync(dbPath)) return null;

    try {
      const db = new Database(dbPath, { readonly: true });
      const hasSteps = db
        .query(
          "SELECT COUNT(*) > 0 AS present FROM sqlite_master WHERE type='table' AND name='steps'",
        )
        .get() as { present: number } | undefined;
      if (!hasSteps?.present) {
        db.close();
        console.error(
          `[agy-acp] WARN: steps table not found in ${id}.db — schema changed?`,
        );
        return null;
      }
      return new ConversationDb(db, db.query(SELECT_ROWS));
    } catch {
      return null;
    }
  }

  nextStepIndex(): number {
    const row = this.db
      .query<{ idx: number }, []>(
        "SELECT COALESCE(MAX(idx), -1) + 1 AS idx FROM steps",
      )
      .get();
    if (!row) throw new Error("Could not read conversation step index");
    return row.idx;
  }

  readAfter(afterStepIdx: number): StepRow[] {
    const rows = this.stmt.all(afterStepIdx) as RawRow[];
    return rows.map(rowToStep);
  }

  close(): void {
    this.db.close();
  }
}

export function readRows(
  dir: string,
  id: string,
  afterStepIdx: number,
): StepRow[] | null {
  const conn = ConversationDb.open(dir, id);
  if (!conn) return null;
  try {
    return conn.readAfter(afterStepIdx);
  } finally {
    conn.close();
  }
}
