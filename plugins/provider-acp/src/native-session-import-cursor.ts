import { readdir, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  ExperimentalNativeSessionItem as NativeSessionItem,
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
  ExperimentalNativeSessionTurn as NativeSessionTurn,
} from "@get-bb/plugin-sdk/host";

const IDENTITY_RE = /^[a-f0-9-]{32,64}$/u;
const BLOB_ID_RE = /^[a-f0-9]{64}$/u;
const PAGE_SIZE = 200;

const CURSOR_TOOL_NAMES: Record<number, string> = {
  1: "shell",
  3: "delete",
  4: "glob",
  5: "grep",
  8: "read",
  12: "edit",
  13: "ls",
  15: "mcp",
  18: "webSearch",
  19: "task",
  24: "fetch",
};

interface CursorSessionMetadata {
  agentId: string;
  latestRootBlobId: string;
  name: string | null;
  createdAt: string | null;
}

export function resolveCursorAcpSessionsDir(
  env: NodeJS.ProcessEnv,
  homeDir = os.homedir(),
): string {
  const configured = env.CURSOR_CONFIG_DIR?.trim();
  const base = configured
    ? configured === "~"
      ? homeDir
      : configured.startsWith("~/")
        ? path.join(homeDir, configured.slice(2))
        : path.resolve(configured)
    : path.join(homeDir, ".cursor");
  return path.join(base, "acp-sessions");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return trimmed.length > 0 ? trimmed.slice(0, 512) : null;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms >= 0) return Math.floor(ms);
  }
  return null;
}

function toIsoTimestamp(value: unknown): string | null {
  const ms = parseTimestampMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

async function containedPath(root: string, candidate: string): Promise<string> {
  const [resolvedRoot, resolvedCandidate] = await Promise.all([
    realpath(root),
    realpath(candidate),
  ]);
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    throw new Error("Native Cursor path escapes session root");
  }
  return resolvedCandidate;
}

function decodeProtobufFields(
  bytes: Uint8Array,
): Map<number, Array<Buffer | number>> {
  const buffer = Buffer.from(bytes);
  const result = new Map<number, Array<Buffer | number>>();
  let offset = 0;

  const readVarint = (): number => {
    let value = 0n;
    let shift = 0n;
    while (offset < buffer.length && shift < 70n) {
      const byte = buffer[offset++]!;
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) {
        return Number(
          value <= BigInt(Number.MAX_SAFE_INTEGER)
            ? value
            : BigInt.asIntN(64, value),
        );
      }
      shift += 7n;
    }
    throw new Error("Invalid native Cursor protobuf encoding");
  };

  while (offset < buffer.length) {
    const tag = readVarint();
    const fieldNumber = tag >>> 3;
    const wireType = tag & 7;
    let value: Buffer | number;
    if (wireType === 0) {
      value = readVarint();
    } else if (wireType === 1 || wireType === 2 || wireType === 5) {
      const length = wireType === 2 ? readVarint() : wireType === 1 ? 8 : 4;
      if (
        !Number.isSafeInteger(length) ||
        length < 0 ||
        offset + length > buffer.length
      ) {
        throw new Error("Invalid native Cursor protobuf field");
      }
      value = buffer.subarray(offset, offset + length);
      offset += length;
    } else {
      throw new Error("Unsupported native Cursor protobuf wire type");
    }
    const list = result.get(fieldNumber) ?? [];
    list.push(value);
    result.set(fieldNumber, list);
  }
  return result;
}

function firstBuffer(
  map: Map<number, Array<Buffer | number>>,
  fieldNumber: number,
): Buffer | undefined {
  const value = map.get(fieldNumber)?.[0];
  return Buffer.isBuffer(value) ? value : undefined;
}

function firstString(
  map: Map<number, Array<Buffer | number>>,
  fieldNumber: number,
): string {
  return firstBuffer(map, fieldNumber)?.toString("utf8") ?? "";
}

function firstNumber(
  map: Map<number, Array<Buffer | number>>,
  fieldNumber: number,
): number | null {
  const value = map.get(fieldNumber)?.[0];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readStoreMetadata(
  dbPath: string,
  expectedId: string,
): CursorSessionMetadata | null {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const raw = db.prepare("SELECT value FROM meta WHERE key = '0'").get() as
      | { value: string }
      | undefined;
    if (!raw || typeof raw.value !== "string") return null;
    const parsed = asRecord(
      JSON.parse(Buffer.from(raw.value, "hex").toString("utf8")),
    );
    if (parsed === null) return null;
    if (parsed.agentId !== expectedId) return null;
    const latestRootBlobId =
      typeof parsed.latestRootBlobId === "string"
        ? parsed.latestRootBlobId
        : "";
    if (!BLOB_ID_RE.test(latestRootBlobId)) return null;
    return {
      agentId: expectedId,
      latestRootBlobId,
      name: normalizeLabel(parsed.name),
      createdAt: toIsoTimestamp(parsed.createdAt),
    };
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function readSessionMetaCwd(
  root: string,
  sessionDir: string,
): Promise<string | null> {
  const metaPath = path.join(sessionDir, "meta.json");
  try {
    const safePath = await containedPath(root, metaPath);
    const parsed = asRecord(JSON.parse(await readFile(safePath, "utf8")));
    if (
      parsed === null ||
      typeof parsed.cwd !== "string" ||
      !path.isAbsolute(parsed.cwd)
    ) {
      return null;
    }
    return parsed.cwd;
  } catch {
    return null;
  }
}

export async function listCursorSessionSources(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{ supported: true; sources: NativeSessionSource[] }> {
  const root = resolveCursorAcpSessionsDir(args.env, args.homeDir);
  const exists = await stat(root)
    .then((info) => info.isDirectory())
    .catch(() => false);
  return {
    supported: true,
    sources: exists
      ? [
          {
            id: "default",
            path: root,
            configured: true,
            hasNames: true,
          },
        ]
      : [],
  };
}

export async function listCursorSessions(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  cursor?: string;
}): Promise<{
  available: boolean;
  sessions: NativeSessionSummary[];
  nextCursor: string | null;
}> {
  let boundary: { at: string; id: string } | undefined;
  if (args.cursor !== undefined) {
    const parsed = asRecord(
      JSON.parse(Buffer.from(args.cursor, "base64url").toString("utf8")),
    );
    if (
      parsed === null ||
      typeof parsed.at !== "string" ||
      !Number.isFinite(Date.parse(parsed.at)) ||
      typeof parsed.id !== "string" ||
      !IDENTITY_RE.test(parsed.id)
    ) {
      throw new Error("Invalid Cursor session cursor");
    }
    boundary = { at: parsed.at, id: parsed.id };
  }

  const root = resolveCursorAcpSessionsDir(args.env, args.homeDir);
  const entries = await readdir(root, { withFileTypes: true }).catch(
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    },
  );
  if (entries === null) {
    return {
      available: false,
      sessions: [],
      nextCursor: null,
    };
  }

  const summaries: NativeSessionSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !IDENTITY_RE.test(entry.name)) continue;
    const sessionDir = path.join(root, entry.name);
    const dbCandidate = path.join(sessionDir, "store.db");
    const dbStat = await stat(dbCandidate).catch(() => null);
    if (dbStat === null || !dbStat.isFile()) continue;

    let safeDbPath: string;
    try {
      safeDbPath = await containedPath(root, dbCandidate);
    } catch {
      continue;
    }

    const cwd = await readSessionMetaCwd(root, sessionDir);
    if (cwd === null) continue;

    const metadata = readStoreMetadata(safeDbPath, entry.name);
    if (metadata === null) continue;

    const walStat = await stat(`${safeDbPath}-wal`).catch(() => null);
    const updatedMs = Math.max(dbStat.mtimeMs, walStat?.mtimeMs ?? 0);
    summaries.push({
      sessionId: entry.name,
      cwd,
      title: metadata.name,
      updatedAt: new Date(updatedMs).toISOString(),
      createdAt: metadata.createdAt,
      nativeProject: null,
    });
  }

  summaries.sort(
    (left, right) =>
      (right.updatedAt ?? "").localeCompare(left.updatedAt ?? "") ||
      right.sessionId.localeCompare(left.sessionId),
  );

  const filtered = summaries.filter((entry) => {
    if (boundary === undefined) return true;
    const updated = entry.updatedAt ?? "";
    return (
      updated < boundary.at ||
      (updated === boundary.at && entry.sessionId < boundary.id)
    );
  });
  const page = filtered.slice(0, PAGE_SIZE);
  const last = page.at(-1);

  return {
    available: true,
    sessions: page,
    nextCursor:
      filtered.length > PAGE_SIZE && last !== undefined && last.updatedAt
        ? Buffer.from(
            JSON.stringify({ at: last.updatedAt, id: last.sessionId }),
          ).toString("base64url")
        : null,
  };
}

export async function readCursorSessionTranscript(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (!IDENTITY_RE.test(args.sessionId)) {
    throw new Error("Invalid Cursor session identity");
  }

  const root = resolveCursorAcpSessionsDir(args.env, args.homeDir);
  const sessionDir = path.join(root, args.sessionId);
  const dbPath = await containedPath(root, path.join(sessionDir, "store.db"));
  const cwd = await readSessionMetaCwd(root, sessionDir);
  if (cwd === null) {
    throw new Error("Native Cursor session metadata not found");
  }
  if (args.cwd !== undefined && cwd !== args.cwd) {
    throw new Error("Native Cursor session workspace changed");
  }

  const [dbStat, walStat] = await Promise.all([
    stat(dbPath),
    stat(`${dbPath}-wal`).catch(() => null),
  ]);
  const updatedAt = new Date(
    Math.max(dbStat.mtimeMs, walStat?.mtimeMs ?? 0),
  ).toISOString();

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec("BEGIN");
    const rawMeta = db
      .prepare("SELECT value FROM meta WHERE key = '0'")
      .get() as { value: string } | undefined;
    if (!rawMeta || typeof rawMeta.value !== "string") {
      throw new Error("Native Cursor metadata missing");
    }
    const metadata = asRecord(
      JSON.parse(Buffer.from(rawMeta.value, "hex").toString("utf8")),
    );
    if (metadata === null || metadata.agentId !== args.sessionId) {
      throw new Error("Native Cursor session identity mismatch");
    }
    const title = normalizeLabel(metadata.name);
    const createdAt = toIsoTimestamp(metadata.createdAt);
    const latestRootBlobId =
      typeof metadata.latestRootBlobId === "string"
        ? metadata.latestRootBlobId
        : "";

    if (!latestRootBlobId) {
      db.exec("COMMIT");
      return {
        sessionId: args.sessionId,
        cwd,
        title,
        createdAt,
        updatedAt,
        turns: [],
      };
    }

    const selectBlob = db.prepare("SELECT data FROM blobs WHERE id = ?");
    const readBlob = (ref: Buffer | string): Buffer => {
      const key = Buffer.isBuffer(ref) ? ref.toString("hex") : ref;
      if (!BLOB_ID_RE.test(key)) {
        throw new Error("Invalid native Cursor blob reference");
      }
      const row = selectBlob.get(key) as { data: Uint8Array } | undefined;
      if (!row) {
        throw new Error("Native Cursor blob missing");
      }
      return Buffer.from(row.data);
    };

    const rootFields = decodeProtobufFields(readBlob(latestRootBlobId));
    const turns: NativeSessionTurn[] = [];

    for (const ref of rootFields.get(8) ?? []) {
      if (!Buffer.isBuffer(ref)) {
        throw new Error("Invalid native Cursor turn reference");
      }
      const turnFields = decodeProtobufFields(readBlob(ref));
      const agentBytes = firstBuffer(turnFields, 1);

      if (agentBytes === undefined) {
        const shellBytes = firstBuffer(turnFields, 2);
        if (shellBytes === undefined) {
          throw new Error("Unsupported native Cursor turn");
        }
        const shellFields = decodeProtobufFields(shellBytes);
        const commandRef = firstBuffer(shellFields, 1);
        const outputRef = firstBuffer(shellFields, 2);
        if (commandRef === undefined || outputRef === undefined) {
          throw new Error("Native Cursor shell history missing");
        }
        const commandFields = decodeProtobufFields(readBlob(commandRef));
        const outputFields = decodeProtobufFields(readBlob(outputRef));
        const shellId = ref.toString("hex");
        const aggregatedOutput = [
          firstString(outputFields, 1),
          firstString(outputFields, 2),
        ]
          .filter((part) => part.length > 0)
          .join("\n");
        const exitCode = firstNumber(outputFields, 3);
        turns.push({
          id: shellId,
          status: "completed",
          startedAtMs: null,
          completedAtMs: null,
          items: [
            {
              type: "commandExecution",
              id: `${shellId}:command`,
              command: firstString(commandFields, 1),
              cwd,
              status: "completed",
              ...(aggregatedOutput.length > 0 ? { aggregatedOutput } : {}),
              ...(exitCode !== null && Number.isInteger(exitCode)
                ? { exitCode }
                : {}),
            },
          ],
        });
        continue;
      }

      const agentFields = decodeProtobufFields(agentBytes);
      const userRef = firstBuffer(agentFields, 1);
      if (userRef === undefined) {
        throw new Error("Native Cursor user message missing");
      }
      const userFields = decodeProtobufFields(readBlob(userRef));
      const userId = firstString(userFields, 2) || ref.toString("hex");
      const externalUserBlob = firstBuffer(userFields, 18);
      const userText =
        firstString(userFields, 1) ||
        (externalUserBlob !== undefined
          ? readBlob(externalUserBlob).toString("utf8")
          : "");

      const items: NativeSessionItem[] = [
        {
          type: "userMessage",
          id: userId,
          content: [{ type: "text", text: userText }],
        },
      ];

      for (const stepRef of agentFields.get(2) ?? []) {
        if (!Buffer.isBuffer(stepRef)) {
          throw new Error("Invalid native Cursor step reference");
        }
        const stepFields = decodeProtobufFields(readBlob(stepRef));
        const stepId = stepRef.toString("hex");
        const assistantBytes = firstBuffer(stepFields, 1);
        const thinkingBytes = firstBuffer(stepFields, 3);
        const toolCallBytes = firstBuffer(stepFields, 2);

        if (assistantBytes !== undefined) {
          items.push({
            type: "agentMessage",
            id: stepId,
            text: firstString(decodeProtobufFields(assistantBytes), 1),
          });
        } else if (thinkingBytes !== undefined) {
          items.push({
            type: "reasoning",
            id: stepId,
            summary: [],
            content: [firstString(decodeProtobufFields(thinkingBytes), 1)],
          });
        } else if (toolCallBytes !== undefined) {
          const callFields = decodeProtobufFields(toolCallBytes);
          const entry = [...callFields].find(
            ([key]) => ![54, 57, 59, 60].includes(key),
          );
          if (entry === undefined || !Buffer.isBuffer(entry[1][0])) continue;
          const bodyFields = decodeProtobufFields(entry[1][0]);
          const argsBytes = firstBuffer(bodyFields, 1);
          const resultBytes = firstBuffer(bodyFields, 2);
          const outputFields =
            resultBytes !== undefined
              ? decodeProtobufFields(resultBytes)
              : undefined;
          const successBytes =
            outputFields !== undefined
              ? firstBuffer(outputFields, 1)
              : undefined;

          let resultText = firstString(bodyFields, 3);
          if (entry[0] === 1 && successBytes !== undefined) {
            const shellResult = decodeProtobufFields(successBytes);
            resultText = [
              firstString(shellResult, 5),
              firstString(shellResult, 6),
            ]
              .filter((part) => part.length > 0)
              .join("\n");
          }

          const toolStatus =
            resultBytes === undefined
              ? "interrupted"
              : successBytes !== undefined
                ? "completed"
                : "failed";
          const argInput =
            argsBytes !== undefined
              ? firstString(decodeProtobufFields(argsBytes), 1)
              : "";
          items.push({
            type: "toolCall",
            id: firstString(callFields, 57) || stepId,
            server: "cursor",
            tool: CURSOR_TOOL_NAMES[entry[0]] ?? `tool_${entry[0]}`,
            ...(argInput.length > 0 ? { arguments: { input: argInput } } : {}),
            status: toolStatus,
            ...(toolStatus === "failed"
              ? { error: resultText || "Tool call failed" }
              : resultText.length > 0
                ? { result: { content: [{ type: "text", text: resultText }] } }
                : {}),
          });
        }
      }

      const rawStartedAt = firstNumber(userFields, 25);
      const startedAtMs =
        rawStartedAt !== null && rawStartedAt >= 0
          ? Math.floor(rawStartedAt)
          : null;
      const lastItem = items.at(-1);
      turns.push({
        id: firstString(agentFields, 3) || ref.toString("hex"),
        status: lastItem?.type === "agentMessage" ? "completed" : "interrupted",
        startedAtMs,
        completedAtMs: startedAtMs,
        items,
      });
    }

    db.exec("COMMIT");
    return {
      sessionId: args.sessionId,
      cwd,
      title,
      createdAt,
      updatedAt,
      turns,
    };
  } finally {
    db.close();
  }
}
