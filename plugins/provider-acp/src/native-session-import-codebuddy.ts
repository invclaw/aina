import { createHash } from "node:crypto";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import os from "node:os";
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
const SHA256_RE = /^[a-f0-9]{64}$/u;
const PAGE_SIZE = 200;
const METADATA_CHUNK_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

interface CodeBuddySessionEntry {
  sessionId: string;
  cwd: string;
  title: string | null;
  updatedAt: string;
  createdAt: string | null;
  filePath: string;
}

export function resolveCodeBuddyConfigDir(
  env: NodeJS.ProcessEnv,
  homeDir = os.homedir(),
): string {
  const configured = env.CODEBUDDY_CONFIG_DIR?.trim();
  if (!configured) return path.join(homeDir, ".codebuddy");
  if (configured === "~") return homeDir;
  if (configured.startsWith("~/")) {
    return path.join(homeDir, configured.slice(2));
  }
  return path.resolve(configured);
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
          part !== null &&
          typeof part.type === "string" &&
          ["text", "input_text", "output_text"].includes(part.type),
      )
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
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
    throw new Error("Native CodeBuddy path escapes root");
  }
  return resolvedCandidate;
}

async function collectCodeBuddyFiles(root: string): Promise<string[]> {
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
      const record = asRecord(JSON.parse(trimmed));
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

async function readCodeBuddyMetadata(
  root: string,
  candidate: string,
): Promise<CodeBuddySessionEntry | null> {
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
  const meta = [...first, ...last].find((row) => row.type === "session-meta");
  if (
    meta !== undefined &&
    typeof meta.sessionId === "string" &&
    meta.sessionId !== fileId &&
    meta.storeId !== fileId
  ) {
    return null;
  }

  if (
    !first.some((row) => row.type === "message" || row.type === "session-meta")
  ) {
    return null;
  }

  const cwdRow = first.find((row) => typeof row.cwd === "string");
  const cwd = typeof cwdRow?.cwd === "string" ? cwdRow.cwd : null;
  if (cwd === null || !path.isAbsolute(cwd)) return null;

  const createdRow = first.find((row) => row.timestamp !== undefined);
  const createdMs = parseTimestampMs(createdRow?.timestamp);
  const customTitleRow = last
    .filter((row) => row.type === "custom-title")
    .at(-1);
  let title = normalizeLabel(customTitleRow?.customTitle);
  if (title === null) {
    const firstUser = first.find(
      (row) => row.type === "message" && row.role === "user",
    );
    title = normalizeLabel(extractText(firstUser?.content));
  }

  return {
    sessionId: fileId,
    cwd,
    title,
    updatedAt: new Date(info.mtimeMs).toISOString(),
    createdAt: createdMs === null ? null : new Date(createdMs).toISOString(),
    filePath,
  };
}

function projectCodeBuddyMessages(
  messages: readonly Record<string, unknown>[],
): NativeSessionTurn[] {
  const turns: NativeSessionTurn[] = [];
  const toolCalls = new Map<
    string,
    Extract<NativeSessionItem, { type: "toolCall" }>
  >();
  let currentTurn: NativeSessionTurn | null = null;

  for (const row of messages) {
    if (row.parent_tool_use_id != null || row.parent_agent_id != null) {
      continue;
    }
    const id =
      typeof row.uuid === "string"
        ? row.uuid
        : typeof row.id === "string"
          ? row.id
          : null;
    if (id === null || id.length === 0) continue;

    const rawContent = row.content;
    const parts: Record<string, unknown>[] =
      typeof rawContent === "string"
        ? [{ type: "text", text: rawContent }]
        : Array.isArray(rawContent)
          ? rawContent
              .map(asRecord)
              .filter((part): part is Record<string, unknown> => part !== null)
          : [];

    const isUser = row.role === "user" || row.type === "user";
    const userContent: NativeSessionUserContent[] = [];
    for (const part of parts) {
      if (
        (part.type === "text" || part.type === "input_text") &&
        typeof part.text === "string"
      ) {
        userContent.push({ type: "text", text: part.text });
      } else if (
        part.type === "input_image" &&
        typeof part.image === "string" &&
        part.image.startsWith("data:")
      ) {
        userContent.push({ type: "image", url: part.image });
      }
    }

    const providerData = asRecord(row.providerData) ?? {};
    const skipUserTurn =
      Boolean(providerData.skipRun) ||
      Boolean(providerData.isCompactInternal) ||
      Boolean(providerData.isSummary) ||
      Boolean(providerData.isCompacted) ||
      Boolean(providerData.teammateMessage);

    if (isUser && userContent.length > 0 && !skipUserTurn) {
      const startedAtMs = parseTimestampMs(row.timestamp);
      currentTurn = {
        id,
        status: "completed",
        startedAtMs,
        completedAtMs: startedAtMs,
        items: [
          {
            type: "userMessage",
            id,
            content: userContent,
          },
        ],
      };
      turns.push(currentTurn);
    }

    if (currentTurn === null) continue;

    if (row.role === "assistant" || row.type === "assistant") {
      for (const [index, part] of parts.entries()) {
        if (
          (part.type === "text" || part.type === "output_text") &&
          typeof part.text === "string"
        ) {
          currentTurn.items.push({
            type: "agentMessage",
            id: `${id}:${index}`,
            text: part.text,
          });
        } else if (part.type === "thinking") {
          currentTurn.items.push({
            type: "reasoning",
            id: `${id}:${index}`,
            summary: [],
            content: [typeof part.thinking === "string" ? part.thinking : ""],
          });
        } else if (
          part.type === "tool_use" &&
          typeof part.id === "string" &&
          part.id.length > 0 &&
          typeof part.name === "string" &&
          part.name.length > 0
        ) {
          const toolArgs = toArgumentsRecord(part.input);
          const item: Extract<NativeSessionItem, { type: "toolCall" }> = {
            type: "toolCall",
            id: part.id,
            server: "codebuddy",
            tool: part.name,
            ...(toolArgs !== undefined ? { arguments: toolArgs } : {}),
            status: "interrupted",
          };
          toolCalls.set(part.id, item);
          currentTurn.items.push(item);
        }
      }
    }

    for (const part of parts) {
      if (part.type === "tool_result" && typeof part.tool_use_id === "string") {
        const tool = toolCalls.get(part.tool_use_id);
        if (tool !== undefined) {
          const outputText = extractText(part.content);
          tool.status = part.is_error ? "failed" : "completed";
          if (part.is_error) {
            tool.error = outputText || "Tool call failed";
          } else {
            tool.result = { content: [{ type: "text", text: outputText }] };
          }
        }
      }
    }

    if (
      row.type === "function_call" &&
      typeof row.name === "string" &&
      row.name.length > 0
    ) {
      const key =
        typeof row.call_id === "string"
          ? row.call_id
          : typeof row.callId === "string"
            ? row.callId
            : id;
      const toolArgs = toArgumentsRecord(row.arguments);
      const item: Extract<NativeSessionItem, { type: "toolCall" }> = {
        type: "toolCall",
        id: key,
        server: "codebuddy",
        tool: row.name,
        ...(toolArgs !== undefined ? { arguments: toolArgs } : {}),
        status: "interrupted",
      };
      toolCalls.set(key, item);
      currentTurn.items.push(item);
    }

    if (
      row.type === "function_call_result" ||
      row.type === "function_call_output"
    ) {
      const key =
        typeof row.call_id === "string"
          ? row.call_id
          : typeof row.callId === "string"
            ? row.callId
            : id;
      const tool = toolCalls.get(key);
      if (tool !== undefined) {
        const toolResultData = asRecord(providerData.toolResult);
        const failed =
          row.status === "failed" || Boolean(toolResultData?.error);
        const outputText = extractText(row.output);
        tool.status = failed ? "failed" : "completed";
        if (failed) {
          tool.error = outputText || "Tool call failed";
        } else {
          tool.result = { content: [{ type: "text", text: outputText }] };
        }
      }
    }

    if (row.type === "reasoning") {
      currentTurn.items.push({
        type: "reasoning",
        id,
        summary: [],
        content: [extractText(row.content ?? row.summary)],
      });
    }

    if (providerData.turnAborted) {
      currentTurn.status = "interrupted";
    }
  }

  return turns;
}

export async function listCodeBuddySessionSources(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{ supported: true; sources: NativeSessionSource[] }> {
  const configDir = resolveCodeBuddyConfigDir(args.env, args.homeDir);
  const projectsDir = path.join(configDir, "projects");
  const exists = await stat(projectsDir)
    .then((info) => info.isDirectory())
    .catch(() => false);
  return {
    supported: true,
    sources: exists
      ? [
          {
            id: "default",
            path: projectsDir,
            configured: true,
            hasNames: true,
          },
        ]
      : [],
  };
}

export async function listCodeBuddySessions(args: {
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
      throw new Error("Invalid CodeBuddy session cursor");
    }
    boundary = { at: parsed.at, id: parsed.id };
  }

  const configDir = resolveCodeBuddyConfigDir(args.env, args.homeDir);
  const projectsDir = path.join(configDir, "projects");
  const exists = await stat(projectsDir)
    .then((info) => info.isDirectory())
    .catch(() => false);
  if (!exists) {
    return {
      available: false,
      sessions: [],
      nextCursor: null,
    };
  }

  const files = await collectCodeBuddyFiles(projectsDir);
  const entries: CodeBuddySessionEntry[] = [];
  const seenPaths = new Set<string>();
  for (const file of files) {
    const entry = await readCodeBuddyMetadata(projectsDir, file).catch(
      () => null,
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

export async function readCodeBuddySessionTranscript(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (!IDENTITY_RE.test(args.sessionId)) {
    throw new Error("Invalid CodeBuddy session identity");
  }

  const configDir = resolveCodeBuddyConfigDir(args.env, args.homeDir);
  const projectsDir = path.join(configDir, "projects");
  const files = await collectCodeBuddyFiles(projectsDir);
  const matches: CodeBuddySessionEntry[] = [];
  const seenPaths = new Set<string>();
  for (const file of files) {
    if (extractFileSessionId(file) !== args.sessionId) continue;
    const entry = await readCodeBuddyMetadata(projectsDir, file);
    if (entry !== null && !seenPaths.has(entry.filePath)) {
      seenPaths.add(entry.filePath);
      matches.push(entry);
    }
  }

  if (matches.length === 0) {
    throw new Error("Native CodeBuddy session history not found");
  }
  if (matches.length > 1) {
    throw new Error("Ambiguous CodeBuddy session identity");
  }

  const target = matches[0]!;
  if (args.cwd !== undefined && target.cwd !== args.cwd) {
    throw new Error("Native CodeBuddy session workspace changed");
  }

  const raw = await readFile(target.filePath, "utf8");
  const lines = raw.split("\n");
  lines.pop();
  const rows: Record<string, unknown>[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const record = asRecord(JSON.parse(trimmed));
    if (record !== null) rows.push(record);
  }

  const blobRoot = path.join(configDir, "blobs");
  for (const row of rows) {
    if (row.role !== "user" || !Array.isArray(row.content)) continue;
    for (let index = 0; index < row.content.length; index++) {
      const part = asRecord(row.content[index]);
      if (part?.type !== "image_blob_ref") continue;
      if (
        typeof part.blob_id !== "string" ||
        !SHA256_RE.test(part.blob_id) ||
        typeof part.mime !== "string" ||
        !ALLOWED_IMAGE_MIMES.has(part.mime) ||
        typeof part.blob_path !== "string"
      ) {
        throw new Error("Invalid native CodeBuddy image reference");
      }
      const blobFile = await containedPath(
        blobRoot,
        path.resolve(blobRoot, part.blob_path),
      );
      const blobStat = await stat(blobFile);
      if (!blobStat.isFile() || blobStat.size > MAX_IMAGE_BYTES) {
        throw new Error("Native CodeBuddy image is too large");
      }
      const bytes = await readFile(blobFile);
      if (
        bytes.length > MAX_IMAGE_BYTES ||
        createHash("sha256").update(bytes).digest("hex") !== part.blob_id
      ) {
        throw new Error("Native CodeBuddy image identity mismatch");
      }
      row.content[index] = {
        type: "input_image",
        image: `data:${part.mime};base64,${bytes.toString("base64")}`,
      };
    }
  }

  const messageTypes = new Set([
    "message",
    "function_call",
    "function_call_result",
    "function_call_output",
    "reasoning",
  ]);
  const messages = rows.filter(
    (row) => typeof row.type === "string" && messageTypes.has(row.type),
  );
  const messageIds = messages
    .map((row) => (typeof row.id === "string" ? row.id : null))
    .filter((id): id is string => id !== null);
  if (new Set(messageIds).size !== messageIds.length) {
    throw new Error("Duplicate native CodeBuddy message identity");
  }

  const recordsById = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (typeof row.id === "string") {
      recordsById.set(row.id, row);
    }
  }

  const last = messages.at(-1);
  let activeMessages: Record<string, unknown>[] = messages;
  if (last !== undefined && Object.hasOwn(last, "parentId")) {
    const branch: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let current: Record<string, unknown> | undefined = last;
    while (current !== undefined) {
      const currentId = typeof current.id === "string" ? current.id : "";
      if (seen.has(currentId)) {
        throw new Error("Cyclic native CodeBuddy history");
      }
      seen.add(currentId);
      branch.push(current);
      if (current.parentId == null) break;
      if (typeof current.parentId !== "string") {
        throw new Error("Invalid native CodeBuddy parent link");
      }
      current = recordsById.get(current.parentId);
      if (current === undefined) {
        throw new Error("Native CodeBuddy history parent is missing");
      }
    }
    activeMessages = branch.reverse();
  }

  return {
    sessionId: target.sessionId,
    cwd: target.cwd,
    title: target.title,
    createdAt: target.createdAt,
    updatedAt: target.updatedAt,
    turns: projectCodeBuddyMessages(activeMessages),
  };
}
