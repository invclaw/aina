import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type {
  ExperimentalNativeSessionItem as NativeSessionItem,
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
  ExperimentalNativeSessionTurn as NativeSessionTurn,
  ExperimentalNativeSessionUserContent as NativeSessionUserContent,
} from "@get-bb/plugin-sdk/host";

const IDENTITY_RE = /^[a-f0-9-]{32,64}$/u;
const PAGE_SIZE = 200;
const METADATA_CHUNK_BYTES = 64 * 1024;

interface PiSessionEntry {
  sessionId: string;
  cwd: string;
  title: string | null;
  updatedAt: string;
  createdAt: string | null;
  filePath: string;
}

export function resolvePiSessionsDir(
  env: NodeJS.ProcessEnv,
  homeDir = homedir(),
): string {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  const agentDir = configured
    ? configured === "~"
      ? homeDir
      : configured.startsWith("~/")
        ? path.join(homeDir, configured.slice(2))
        : path.resolve(configured)
    : path.join(homeDir, ".pi", "agent");
  return path.join(agentDir, "sessions");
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

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map(asRecord)
      .filter(
        (part): part is Record<string, unknown> =>
          part !== null && part.type === "text",
      )
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n");
  }
  return "";
}

function toArgumentsRecord(
  value: unknown,
): Record<string, unknown> | undefined {
  const record = asRecord(value);
  if (record !== null) return record;
  if (typeof value === "string" && value.trim().length > 0) {
    try {
      const parsed = JSON.parse(value);
      const parsedRecord = asRecord(parsed);
      if (parsedRecord !== null) return parsedRecord;
    } catch {
      return { raw: value };
    }
    return { raw: value };
  }
  return undefined;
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
    throw new Error("Native session path escapes root");
  }
  return resolvedCandidate;
}

async function collectPiSessionFiles(root: string): Promise<string[]> {
  const listDir = async (dir: string) =>
    readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    });

  const entries = await listDir(root);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(path.join(root, entry.name));
    } else if (entry.isDirectory()) {
      const subDir = path.join(root, entry.name);
      for (const child of await listDir(subDir)) {
        if (child.isFile() && child.name.endsWith(".jsonl")) {
          files.push(path.join(subDir, child.name));
        }
      }
    }
  }
  return files;
}

function parseJsonLines(raw: string): Record<string, unknown>[] {
  const lines = raw.split("\n");
  lines.pop();
  const rows: Record<string, unknown>[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      const record = asRecord(parsed);
      if (record !== null) rows.push(record);
    } catch {
      continue;
    }
  }
  return rows;
}

function extractFileSessionId(filePath: string): string | null {
  const base = path.basename(filePath, ".jsonl");
  const candidate = base.split("_").at(-1) ?? "";
  return IDENTITY_RE.test(candidate) ? candidate : null;
}

async function readPiSessionMetadata(
  root: string,
  candidate: string,
  listing: boolean,
): Promise<PiSessionEntry | null> {
  const fileId = extractFileSessionId(candidate);
  if (fileId === null) return null;

  const filePath = await containedPath(root, candidate);
  const info = await stat(filePath);
  if (!info.isFile()) return null;

  const handle = await open(filePath, "r");
  let head = "";
  let tail = "";
  try {
    const prefixLength = Math.min(info.size, METADATA_CHUNK_BYTES);
    const prefix = Buffer.alloc(prefixLength);
    await handle.read(prefix, 0, prefixLength, 0);
    head = prefix.toString("utf8");

    const suffixLength = Math.min(info.size, METADATA_CHUNK_BYTES);
    const suffix = Buffer.alloc(suffixLength);
    await handle.read(suffix, 0, suffixLength, info.size - suffixLength);
    tail = suffix.toString("utf8");
  } finally {
    await handle.close();
  }

  const first = parseJsonLines(head);
  const last = parseJsonLines(tail);
  const header = first[0];
  if (
    header?.type !== "session" ||
    header.id !== fileId ||
    (header.version !== 2 && header.version !== 3)
  ) {
    return null;
  }

  if (
    listing &&
    info.size <= METADATA_CHUNK_BYTES &&
    !first.some(
      (row) => row.type === "message" && asRecord(row.message)?.role === "user",
    )
  ) {
    return null;
  }

  if (typeof header.cwd !== "string" || !path.isAbsolute(header.cwd)) {
    return null;
  }

  const createdMs = parseTimestampMs(header.timestamp);
  const sessionInfoRow = last
    .filter((row) => row.type === "session_info")
    .at(-1);
  let title = normalizeLabel(sessionInfoRow?.name);
  if (title === null) {
    const firstUser = first.find(
      (row) => row.type === "message" && asRecord(row.message)?.role === "user",
    );
    const firstUserMessage = asRecord(firstUser?.message);
    title = normalizeLabel(extractText(firstUserMessage?.content));
  }

  return {
    sessionId: fileId,
    cwd: header.cwd,
    title,
    updatedAt: new Date(info.mtimeMs).toISOString(),
    createdAt: createdMs === null ? null : new Date(createdMs).toISOString(),
    filePath,
  };
}

export async function listPiSessionSources(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{ supported: true; sources: NativeSessionSource[] }> {
  const root = resolvePiSessionsDir(args.env, args.homeDir);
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

export async function listPiSessions(args: {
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
      throw new Error("Invalid Pi session cursor");
    }
    boundary = { at: parsed.at, id: parsed.id };
  }

  const root = resolvePiSessionsDir(args.env, args.homeDir);
  const exists = await stat(root)
    .then((info) => info.isDirectory())
    .catch(() => false);
  if (!exists) {
    return {
      available: false,
      sessions: [],
      nextCursor: null,
    };
  }

  const files = await collectPiSessionFiles(root);
  const entries: PiSessionEntry[] = [];
  const seenPaths = new Set<string>();
  for (const file of files) {
    const entry = await readPiSessionMetadata(root, file, true).catch(
      (error: unknown) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        return null;
      },
    );
    if (entry !== null && !seenPaths.has(entry.filePath)) {
      seenPaths.add(entry.filePath);
      entries.push(entry);
    }
  }

  entries.sort(
    (left, right) =>
      right.updatedAt.localeCompare(left.updatedAt) ||
      right.sessionId.localeCompare(left.sessionId),
  );

  const filtered = entries.filter(
    (entry) =>
      boundary === undefined ||
      entry.updatedAt < boundary.at ||
      (entry.updatedAt === boundary.at && entry.sessionId < boundary.id),
  );
  const page = filtered.slice(0, PAGE_SIZE);
  const last = page.at(-1);

  return {
    available: true,
    sessions: page.map((entry) => ({
      sessionId: entry.sessionId,
      cwd: entry.cwd,
      title: entry.title,
      updatedAt: entry.updatedAt,
      createdAt: entry.createdAt,
      nativeProject: null,
    })),
    nextCursor:
      filtered.length > PAGE_SIZE && last !== undefined
        ? Buffer.from(
            JSON.stringify({ at: last.updatedAt, id: last.sessionId }),
          ).toString("base64url")
        : null,
  };
}

export async function readPiSessionTranscript(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (!IDENTITY_RE.test(args.sessionId)) {
    throw new Error("Invalid Pi session identity");
  }

  const root = resolvePiSessionsDir(args.env, args.homeDir);
  const files = await collectPiSessionFiles(root);
  const matches: PiSessionEntry[] = [];
  const seenPaths = new Set<string>();
  for (const file of files) {
    if (extractFileSessionId(file) !== args.sessionId) continue;
    const entry = await readPiSessionMetadata(root, file, false);
    if (entry !== null && !seenPaths.has(entry.filePath)) {
      seenPaths.add(entry.filePath);
      matches.push(entry);
    }
  }

  if (matches.length === 0) {
    throw new Error("Native Pi session history not found");
  }
  if (matches.length > 1) {
    throw new Error("Ambiguous Pi session identity");
  }

  const target = matches[0]!;
  if (args.cwd !== undefined && target.cwd !== args.cwd) {
    throw new Error("Native Pi session workspace changed");
  }

  const raw = await readFile(target.filePath, "utf8");
  const lines = raw.split("\n");
  lines.pop();
  const parsedEntries = lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const record = asRecord(JSON.parse(line));
      if (record === null) throw new Error("Invalid Pi session entry");
      return record;
    });

  const header = parsedEntries.shift();
  if (
    header?.type !== "session" ||
    header.id !== args.sessionId ||
    (header.version !== 2 && header.version !== 3)
  ) {
    throw new Error("Invalid Pi session header");
  }

  const records = new Map<string, Record<string, unknown>>();
  for (const entry of parsedEntries) {
    if (
      typeof entry.id !== "string" ||
      records.has(entry.id) ||
      (entry.parentId !== null && typeof entry.parentId !== "string")
    ) {
      throw new Error("Invalid Pi session graph");
    }
    records.set(entry.id, entry);
  }

  const branch: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let current: Record<string, unknown> | undefined = parsedEntries.at(-1);
  while (current !== undefined) {
    const currentId = current.id as string;
    if (seen.has(currentId)) {
      throw new Error("Cyclic Pi session graph");
    }
    seen.add(currentId);
    branch.push(current);
    if (current.parentId === null) break;
    current = records.get(current.parentId as string);
    if (current === undefined) {
      throw new Error("Pi session parent is missing");
    }
  }

  const turns: NativeSessionTurn[] = [];
  const toolCalls = new Map<
    string,
    Extract<NativeSessionItem, { type: "toolCall" }>
  >();
  let currentTurn: NativeSessionTurn | null = null;

  for (const entry of branch.reverse()) {
    if (entry.type !== "message") continue;
    const message = asRecord(entry.message);
    if (message === null || typeof message.role !== "string") {
      throw new Error("Invalid Pi message");
    }
    const entryId = entry.id as string;

    if (message.role === "user") {
      const startedAtMs =
        parseTimestampMs(message.timestamp) ??
        parseTimestampMs(entry.timestamp);
      const userContent: NativeSessionUserContent[] = [];
      if (typeof message.content === "string") {
        userContent.push({ type: "text", text: message.content });
      } else if (Array.isArray(message.content)) {
        for (const rawPart of message.content) {
          const part = asRecord(rawPart);
          if (part === null) continue;
          if (part.type === "text" && typeof part.text === "string") {
            userContent.push({ type: "text", text: part.text });
          } else if (
            part.type === "image" &&
            typeof part.mimeType === "string" &&
            typeof part.data === "string" &&
            part.mimeType.length > 0 &&
            part.data.length > 0
          ) {
            userContent.push({
              type: "image",
              url: `data:${part.mimeType};base64,${part.data}`,
            });
          }
        }
      }

      currentTurn = {
        id: entryId,
        status: "completed",
        startedAtMs,
        completedAtMs: startedAtMs,
        items: [
          {
            type: "userMessage",
            id: entryId,
            content: userContent,
          },
        ],
      };
      turns.push(currentTurn);
    } else if (message.role === "assistant" && currentTurn !== null) {
      const parts = Array.isArray(message.content) ? message.content : [];
      for (const [index, rawPart] of parts.entries()) {
        const part = asRecord(rawPart);
        if (part === null) continue;
        const itemId = `${entryId}:${index}`;
        if (part.type === "text" && typeof part.text === "string") {
          currentTurn.items.push({
            type: "agentMessage",
            id: itemId,
            text: part.text,
          });
        } else if (part.type === "thinking") {
          currentTurn.items.push({
            type: "reasoning",
            id: itemId,
            summary: [],
            content: [typeof part.thinking === "string" ? part.thinking : ""],
          });
        } else if (
          part.type === "toolCall" &&
          typeof part.id === "string" &&
          part.id.length > 0 &&
          typeof part.name === "string" &&
          part.name.length > 0
        ) {
          const toolArgs = toArgumentsRecord(part.arguments);
          const item: Extract<NativeSessionItem, { type: "toolCall" }> = {
            type: "toolCall",
            id: part.id,
            server: "pi",
            tool: part.name,
            ...(toolArgs !== undefined ? { arguments: toolArgs } : {}),
            status: "interrupted",
          };
          toolCalls.set(part.id, item);
          currentTurn.items.push(item);
        }
      }

      if (message.stopReason === "aborted") {
        currentTurn.status = "interrupted";
      } else if (message.stopReason === "error") {
        currentTurn.status = "failed";
      }
      const completedAtMs =
        parseTimestampMs(message.timestamp) ??
        parseTimestampMs(entry.timestamp);
      if (completedAtMs !== null) {
        currentTurn.completedAtMs = completedAtMs;
      }
    } else if (message.role === "toolResult" && currentTurn !== null) {
      const toolCallId =
        typeof message.toolCallId === "string" ? message.toolCallId : null;
      const tool = toolCallId !== null ? toolCalls.get(toolCallId) : undefined;
      if (tool !== undefined) {
        const outputText = extractText(message.content);
        tool.status = message.isError ? "failed" : "completed";
        if (message.isError) {
          tool.error = outputText || "Tool call failed";
        } else {
          tool.result = {
            content: [{ type: "text", text: outputText }],
          };
        }
      }
    }
  }

  return {
    sessionId: target.sessionId,
    cwd: target.cwd,
    title: target.title,
    createdAt: target.createdAt,
    updatedAt: target.updatedAt,
    turns,
  };
}
