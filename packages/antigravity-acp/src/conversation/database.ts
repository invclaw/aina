import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BinaryReader } from "@bufbuild/protobuf/wire";

export const READ_ONLY_DB_OPTIONS = { readOnly: true, timeout: 5000 } as const;

const USER_PROMPT_FIELD = 19;

function toUint8(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  return new Uint8Array(0);
}

function hasUserPromptField(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  try {
    const reader = new BinaryReader(bytes);
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      const field = tag >>> 3;
      const wire = tag & 7;
      if (field === USER_PROMPT_FIELD && wire === 2) {
        reader.bytes();
        return true;
      }
      reader.skip(wire);
    }
    return false;
  } catch {
    return false;
  }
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
  const db = new DatabaseSync(file, READ_ONLY_DB_OPTIONS);
  try {
    const row = db
      .prepare(
        `SELECT (SELECT MAX(idx) FROM steps) AS last, step_payload AS payload FROM steps WHERE step_type = 14 ORDER BY idx LIMIT 1`,
      )
      .get();
    const last = row?.last;
    const payload = row?.payload;
    if (
      !row ||
      typeof last !== "number" ||
      !Number.isSafeInteger(last) ||
      !hasUserPromptField(toUint8(payload))
    )
      throw new Error("No readable user prompt in AGY history");
    return last;
  } finally {
    db.close();
  }
}
