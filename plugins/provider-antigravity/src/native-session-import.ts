import { createReadStream } from "node:fs";
import { readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import type {
  ExperimentalNativeSessionItem as NativeSessionItem,
  ExperimentalNativeSessionProject as NativeSessionProject,
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
  ExperimentalNativeSessionTurn as NativeSessionTurn,
  ExperimentalNativeSessionUserContent as NativeSessionUserContent,
  ExperimentalNativeSessionWatchTarget as NativeSessionWatchTarget,
} from "@get-bb/plugin-sdk/host";

const UUID_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
const NATIVE_SESSION_PREFIX = "native:";

function parseAntigravitySessionId(sessionId: string): string | null {
  const raw = sessionId.startsWith(NATIVE_SESSION_PREFIX)
    ? sessionId.slice(NATIVE_SESSION_PREFIX.length)
    : sessionId;
  return UUID_RE.test(raw) ? raw : null;
}
const PAGE_SIZE = 200;
const MAX_TOOL_OUTPUT_CHARS = 32_768;
const STORE_NAMES = [
  "antigravity-cli",
  "antigravity",
  "antigravity-ide",
] as const;
const IGNORED_TOOLS = new Set(["update_focus", "update_steps"]);

interface AntigravityStore {
  name: string;
  dir: string;
}

interface IndexedAntigravitySession {
  sessionId: string;
  cwd: string;
  title: string | null;
  hasExplicitTitle: boolean;
  updatedAtMs: number;
  createdAtMs: number | null;
  nativeProject: NativeSessionProject | null;
  transcriptPath: string;
}

interface PendingToolRef {
  kind: "command" | "tool";
  item: NativeSessionItem;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/\s+/gu, " ").trim();
  if (cleaned.length === 0) return null;
  return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 0 ? Math.trunc(value) : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const normalized = trimmed.includes("T")
    ? trimmed
    : trimmed.replace(" ", "T");
  const parsed = Date.parse(normalized);
  if (!Number.isFinite(parsed) || parsed < 86_400_000) return null;
  return Math.trunc(parsed);
}

function resolveGeminiRoot(
  env: NodeJS.ProcessEnv,
  homeDir = os.homedir(),
): string {
  const configured = env.GEMINI_DIR?.trim();
  if (configured && configured.length > 0) {
    return path.resolve(configured);
  }
  return path.join(homeDir, ".gemini");
}

async function isDirectory(target: string): Promise<boolean> {
  const info = await stat(target).catch(() => null);
  return info !== null && info.isDirectory();
}

async function isNonEmptyFile(target: string): Promise<number | null> {
  const info = await stat(target).catch(() => null);
  if (info === null || !info.isFile() || info.size <= 0) return null;
  return Math.trunc(info.mtimeMs);
}

async function discoverAntigravityStores(
  env: NodeJS.ProcessEnv,
  homeDir = os.homedir(),
): Promise<{ geminiRoot: string; stores: AntigravityStore[] }> {
  const geminiRoot = resolveGeminiRoot(env, homeDir);
  const stores: AntigravityStore[] = [];
  for (const name of STORE_NAMES) {
    const dir = path.join(geminiRoot, name);
    if (!(await isDirectory(dir))) continue;
    const hasDb =
      (await isNonEmptyFile(path.join(dir, "conversation_summaries.db"))) !==
      null;
    const hasBrain = await isDirectory(path.join(dir, "brain"));
    if (hasDb || hasBrain) {
      stores.push({ name, dir });
    }
  }
  return { geminiRoot, stores };
}

function parseWorkspacePath(rawWorkspaceUris: unknown): string | null {
  if (typeof rawWorkspaceUris !== "string") return null;
  const trimmed = rawWorkspaceUris.trim();
  if (trimmed.length === 0) return null;
  let uris: unknown;
  try {
    uris = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!Array.isArray(uris)) return null;
  for (const entry of uris) {
    if (typeof entry !== "string") continue;
    if (entry.startsWith("file://")) {
      try {
        const localPath = fileURLToPath(entry);
        if (path.isAbsolute(localPath)) return localPath;
      } catch {
        continue;
      }
    } else if (path.isAbsolute(entry)) {
      return entry;
    }
  }
  return null;
}

function noWorkspaceProject(): NativeSessionProject {
  return {
    id: "antigravity:no-workspace",
    name: "No workspace",
    position: 1000,
  };
}

function safeStoreSubdir(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed === "." ||
    trimmed === ".."
  ) {
    return fallback;
  }
  return trimmed;
}

function transcriptFilePath(storeDir: string, sessionId: string): string {
  return path.join(
    storeDir,
    "brain",
    sessionId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
}

async function resolveContainedTranscript(
  geminiRoot: string,
  candidateStoreDirs: readonly string[],
  sessionId: string,
): Promise<{ filePath: string; mtimeMs: number } | null> {
  if (!UUID_RE.test(sessionId)) return null;
  const rootReal = await realpath(geminiRoot).catch(() => null);
  if (rootReal === null) return null;

  for (const storeDir of candidateStoreDirs) {
    const candidate = transcriptFilePath(storeDir, sessionId);
    const mtimeMs = await isNonEmptyFile(candidate);
    if (mtimeMs === null) continue;
    const real = await realpath(candidate).catch(() => null);
    if (real === null) continue;
    const rel = path.relative(rootReal, real);
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    return { filePath: real, mtimeMs };
  }
  return null;
}

function extractUserRequestText(raw: string): string {
  const tagged = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/u.exec(raw);
  if (tagged !== null) {
    return tagged[1]?.trim() ?? "";
  }
  return raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gu, "")
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gu, "")
    .trim();
}

function decodeToolArgValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return "";
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    trimmed === "true" ||
    trimmed === "false" ||
    trimmed === "null" ||
    /^-?\d+(?:\.\d+)?$/u.test(trimmed)
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

function decodeToolArgs(rawArgs: unknown): Record<string, unknown> {
  const record = asRecord(rawArgs);
  const decoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    decoded[key] = decodeToolArgValue(value);
  }
  return decoded;
}

function parseGenericOutput(raw: string): {
  body: string;
  durationMs?: number;
} {
  let body = raw;
  let createdMs: number | null = null;
  let completedMs: number | null = null;

  const createdMatch = /^Created At:\s*([^\n]+)\n/u.exec(body);
  if (createdMatch !== null) {
    createdMs = parseTimestampMs(createdMatch[1]);
    body = body.slice(createdMatch[0].length);
  }
  const completedMatch = /^Completed At:\s*([^\n]+)\n/u.exec(body);
  if (completedMatch !== null) {
    completedMs = parseTimestampMs(completedMatch[1]);
    body = body.slice(completedMatch[0].length);
  }
  const durationMs =
    createdMs !== null && completedMs !== null && completedMs >= createdMs
      ? completedMs - createdMs
      : undefined;
  return { body, durationMs };
}

function truncateText(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n...[truncated]`;
}

function mapStepStatus(raw: unknown): "completed" | "failed" | "interrupted" {
  if (typeof raw !== "string") return "completed";
  const upper = raw.toUpperCase();
  if (upper.includes("ERROR") || upper.includes("FAIL")) return "failed";
  if (upper.includes("CANCEL") || upper.includes("INTERRUPT")) {
    return "interrupted";
  }
  return "completed";
}

async function peekTranscriptHead(filePath: string): Promise<{
  title: string | null;
  createdAtMs: number | null;
  hasUserInput: boolean;
}> {
  let title: string | null = null;
  let createdAtMs: number | null = null;
  let hasUserInput = false;
  let lineCount = 0;

  const stream = createReadStream(filePath, { encoding: "utf8" });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      lineCount += 1;
      if (lineCount > 25) break;
      if (line.trim().length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const row = asRecord(parsed);
      if (createdAtMs === null) {
        createdAtMs = parseTimestampMs(row.created_at);
      }
      if (row.type === "USER_INPUT") {
        hasUserInput = true;
        if (title === null) {
          const content = typeof row.content === "string" ? row.content : "";
          title = normalizeLabel(extractUserRequestText(content));
        }
      }
      if (createdAtMs !== null && title !== null && hasUserInput) break;
    }
  } finally {
    reader.close();
    stream.destroy();
  }

  return { title, createdAtMs, hasUserInput };
}

async function collectIndexedSessions(args: {
  env: NodeJS.ProcessEnv;
  homeDir: string;
}): Promise<IndexedAntigravitySession[]> {
  const { geminiRoot, stores } = await discoverAntigravityStores(
    args.env,
    args.homeDir,
  );
  if (stores.length === 0) return [];

  const byId = new Map<string, IndexedAntigravitySession>();
  const excludedIds = new Set<string>();

  const upsert = (entry: IndexedAntigravitySession): void => {
    const existing = byId.get(entry.sessionId);
    if (existing === undefined) {
      byId.set(entry.sessionId, entry);
      return;
    }
    const preferNew =
      (!existing.hasExplicitTitle && entry.hasExplicitTitle) ||
      entry.updatedAtMs > existing.updatedAtMs;
    if (preferNew) {
      byId.set(entry.sessionId, {
        ...entry,
        title: entry.title ?? existing.title,
        hasExplicitTitle: entry.hasExplicitTitle || existing.hasExplicitTitle,
        createdAtMs: entry.createdAtMs ?? existing.createdAtMs,
      });
    }
  };

  for (const store of stores) {
    const dbPath = path.join(store.dir, "conversation_summaries.db");
    if ((await isNonEmptyFile(dbPath)) !== null) {
      let db: DatabaseSync | null = null;
      try {
        db = new DatabaseSync(dbPath, { readOnly: true });
        const columns = new Set(
          (
            db.prepare("PRAGMA table_info(conversation_summaries)").all() as {
              name: string;
            }[]
          ).map((column) => column.name),
        );
        if (columns.has("conversation_id") && columns.has("step_count")) {
          const selectTitle = columns.has("title") ? "title" : "'' AS title";
          const selectPreview = columns.has("preview")
            ? "preview"
            : "'' AS preview";
          const selectModified = columns.has("last_modified_time")
            ? "last_modified_time"
            : "'' AS last_modified_time";
          const selectUserTime = columns.has("last_user_input_time")
            ? "last_user_input_time"
            : "'' AS last_user_input_time";
          const selectWorkspaces = columns.has("workspace_uris")
            ? "workspace_uris"
            : "'' AS workspace_uris";
          const selectAppDataDir = columns.has("app_data_dir")
            ? "app_data_dir"
            : "'' AS app_data_dir";
          const selectParent = columns.has("parent_conversation_id")
            ? "parent_conversation_id"
            : "'' AS parent_conversation_id";
          const rows = db
            .prepare(
              `SELECT conversation_id, ${selectTitle}, ${selectPreview}, step_count, ${selectModified}, ${selectUserTime}, ${selectWorkspaces}, ${selectAppDataDir}, ${selectParent} FROM conversation_summaries`,
            )
            .all() as {
            conversation_id: string;
            title: string;
            preview: string;
            step_count: number;
            last_modified_time: string;
            last_user_input_time: string;
            workspace_uris: string;
            app_data_dir: string;
            parent_conversation_id: string;
          }[];

          for (const row of rows) {
            if (!UUID_RE.test(row.conversation_id)) continue;
            if (
              row.step_count <= 0 ||
              row.parent_conversation_id.trim().length > 0
            ) {
              excludedIds.add(row.conversation_id);
              continue;
            }
            const preferredSubdir = safeStoreSubdir(
              row.app_data_dir,
              store.name,
            );
            const candidateDirs = [
              path.join(geminiRoot, preferredSubdir),
              store.dir,
            ];
            const located = await resolveContainedTranscript(
              geminiRoot,
              candidateDirs,
              row.conversation_id,
            );
            if (located === null) continue;

            const workspacePath = parseWorkspacePath(row.workspace_uris);
            const explicitTitle = normalizeLabel(row.title);
            const previewTitle = normalizeLabel(row.preview);
            const updatedAtMs =
              parseTimestampMs(row.last_modified_time) ??
              parseTimestampMs(row.last_user_input_time) ??
              located.mtimeMs;
            const createdAtMs = parseTimestampMs(row.last_user_input_time);

            upsert({
              sessionId: row.conversation_id,
              cwd: workspacePath ?? args.homeDir,
              title: explicitTitle ?? previewTitle,
              hasExplicitTitle: explicitTitle !== null,
              updatedAtMs,
              createdAtMs,
              nativeProject:
                workspacePath === null ? noWorkspaceProject() : null,
              transcriptPath: located.filePath,
            });
          }
        }
      } catch {
      } finally {
        db?.close();
      }
    }

    const brainDir = path.join(store.dir, "brain");
    const brainEntries = await readdir(brainDir, {
      withFileTypes: true,
    }).catch(() => []);
    for (const dirent of brainEntries) {
      if (!dirent.isDirectory() || !UUID_RE.test(dirent.name)) continue;
      if (byId.has(dirent.name) || excludedIds.has(dirent.name)) continue;
      const located = await resolveContainedTranscript(
        geminiRoot,
        [store.dir],
        dirent.name,
      );
      if (located === null) continue;
      const head = await peekTranscriptHead(located.filePath);
      if (!head.hasUserInput) continue;
      upsert({
        sessionId: dirent.name,
        cwd: args.homeDir,
        title: head.title,
        hasExplicitTitle: false,
        updatedAtMs: located.mtimeMs,
        createdAtMs: head.createdAtMs,
        nativeProject: noWorkspaceProject(),
        transcriptPath: located.filePath,
      });
    }
  }

  return [...byId.values()].sort(
    (left, right) =>
      right.updatedAtMs - left.updatedAtMs ||
      right.sessionId.localeCompare(left.sessionId),
  );
}

const BRAIN_WATCH_IGNORES = [
  "**/scratch/**",
  "**/.git/**",
  "**/node_modules/**",
  "**/.user_uploaded/**",
];
const STORE_WATCH_FALLBACK_IGNORES = [
  "**/scratch/**",
  "**/.git/**",
  "**/node_modules/**",
  "**/cache/**",
  "**/.cache/**",
  "**/log/**",
  "**/logs/**",
  "**/tmp/**",
  "**/crashes/**",
];

export async function listAntigravitySessionSources(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{
  supported: boolean;
  sources: NativeSessionSource[];
  watchTargets?: NativeSessionWatchTarget[];
}> {
  const homeDir = args.homeDir ?? os.homedir();
  const { stores } = await discoverAntigravityStores(args.env, homeDir);
  if (stores.length === 0) {
    return { supported: true, sources: [] };
  }
  const preferred =
    stores.find((store) => store.name === "antigravity") ?? stores[0]!;
  const watchTargets: NativeSessionWatchTarget[] = [];
  for (const store of stores) {
    const conversationsDir = path.join(store.dir, "conversations");
    const brainDir = path.join(store.dir, "brain");
    const [hasConversations, hasBrain] = await Promise.all([
      stat(conversationsDir)
        .then((info) => info.isDirectory())
        .catch(() => false),
      stat(brainDir)
        .then((info) => info.isDirectory())
        .catch(() => false),
    ]);
    if (hasConversations) {
      watchTargets.push({ rootPath: conversationsDir, ignoredPaths: [] });
    }
    if (hasBrain) {
      watchTargets.push({
        rootPath: brainDir,
        ignoredPaths: [...BRAIN_WATCH_IGNORES],
      });
    }
    if (!hasConversations && !hasBrain) {
      watchTargets.push({
        rootPath: store.dir,
        ignoredPaths: [...STORE_WATCH_FALLBACK_IGNORES],
      });
    }
  }
  return {
    supported: true,
    sources: [
      {
        id: "default",
        path: preferred.dir,
        configured: true,
        hasNames: true,
      },
    ],
    watchTargets,
  };
}

export async function listAntigravitySessions(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  cursor?: string;
}): Promise<{
  available: boolean;
  sessions: NativeSessionSummary[];
  nextCursor: string | null;
}> {
  const homeDir = args.homeDir ?? os.homedir();
  const all = await collectIndexedSessions({ env: args.env, homeDir });
  if (all.length === 0) {
    const { stores } = await discoverAntigravityStores(args.env, homeDir);
    return {
      available: stores.length > 0,
      sessions: [],
      nextCursor: null,
    };
  }

  let offset = 0;
  if (args.cursor !== undefined) {
    const parsed = Number.parseInt(args.cursor, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
      throw new Error("Invalid Antigravity session cursor");
    }
    offset = parsed;
  }

  const page = all.slice(offset, offset + PAGE_SIZE);
  const nextCursor =
    offset + PAGE_SIZE < all.length ? String(offset + PAGE_SIZE) : null;

  return {
    available: true,
    sessions: page.map((entry) => ({
      sessionId: `${NATIVE_SESSION_PREFIX}${entry.sessionId}`,
      cwd: entry.cwd,
      title: entry.title,
      updatedAt: new Date(entry.updatedAtMs).toISOString(),
      createdAt:
        entry.createdAtMs !== null
          ? new Date(entry.createdAtMs).toISOString()
          : null,
      nativeProject: entry.nativeProject,
    })),
    nextCursor,
  };
}

export async function readAntigravitySessionTranscript(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  const conversationId = parseAntigravitySessionId(args.sessionId);
  if (conversationId === null) {
    throw new Error(`Invalid Antigravity session ID "${args.sessionId}"`);
  }
  const homeDir = args.homeDir ?? os.homedir();
  const indexed = await collectIndexedSessions({ env: args.env, homeDir });
  const match = indexed.find((entry) => entry.sessionId === conversationId);

  let transcriptPath = match?.transcriptPath ?? null;
  let resolvedCwd = match?.cwd ?? args.cwd ?? homeDir;
  let indexedTitle = match?.title ?? null;
  let updatedAtMs = match?.updatedAtMs ?? null;
  let createdAtMs = match?.createdAtMs ?? null;

  if (transcriptPath === null) {
    const { geminiRoot, stores } = await discoverAntigravityStores(
      args.env,
      homeDir,
    );
    const located = await resolveContainedTranscript(
      geminiRoot,
      stores.map((store) => store.dir),
      conversationId,
    );
    if (located === null) {
      throw new Error(
        `Antigravity conversation "${args.sessionId}" could not be found.`,
      );
    }
    transcriptPath = located.filePath;
    updatedAtMs = located.mtimeMs;
  }

  const turns: NativeSessionTurn[] = [];
  let currentTurn: NativeSessionTurn | undefined;
  let pendingTools: PendingToolRef[] = [];
  let firstTimestampMs: number | null = createdAtMs;
  let lastTimestampMs: number | null = updatedAtMs;

  const ensureTurn = (timestampMs: number | null): NativeSessionTurn => {
    if (currentTurn === undefined) {
      currentTurn = {
        id: `turn_${turns.length + 1}`,
        status: "completed",
        startedAtMs: timestampMs,
        completedAtMs: timestampMs,
        items: [],
      };
      turns.push(currentTurn);
    }
    return currentTurn;
  };

  const stream = createReadStream(transcriptPath, { encoding: "utf8" });
  const reader = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of reader) {
      if (line.trim().length === 0) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      const row = asRecord(parsed);
      const stepType = typeof row.type === "string" ? row.type : "";
      const timestampMs = parseTimestampMs(row.created_at);
      if (timestampMs !== null) {
        if (firstTimestampMs === null || timestampMs < firstTimestampMs) {
          firstTimestampMs = timestampMs;
        }
        if (lastTimestampMs === null || timestampMs > lastTimestampMs) {
          lastTimestampMs = timestampMs;
        }
      }

      if (stepType === "USER_INPUT") {
        const rawContent = typeof row.content === "string" ? row.content : "";
        const userText = extractUserRequestText(rawContent);
        const contentParts: NativeSessionUserContent[] = [];
        if (userText.length > 0) {
          contentParts.push({ type: "text", text: userText });
        }
        if (Array.isArray(row.media)) {
          for (const mediaEntry of row.media) {
            const media = asRecord(mediaEntry);
            if (typeof media.uri === "string" && path.isAbsolute(media.uri)) {
              contentParts.push({ type: "localImage", path: media.uri });
            }
          }
        }
        if (contentParts.length === 0) continue;

        pendingTools = [];
        currentTurn = {
          id: `turn_${turns.length + 1}`,
          status: "completed",
          startedAtMs: timestampMs,
          completedAtMs: timestampMs,
          items: [
            {
              type: "userMessage",
              id: `turn_${turns.length + 1}:user:0`,
              content: contentParts,
            },
          ],
        };
        turns.push(currentTurn);
        continue;
      }

      if (stepType === "PLANNER_RESPONSE") {
        const turn = ensureTurn(timestampMs);
        if (timestampMs !== null) {
          turn.completedAtMs = timestampMs;
        }

        if (
          typeof row.thinking === "string" &&
          row.thinking.trim().length > 0
        ) {
          turn.items.push({
            type: "reasoning",
            id: `${turn.id}:reasoning:${turn.items.length}`,
            summary: [],
            content: [row.thinking.trim()],
          });
        }

        pendingTools = [];
        if (Array.isArray(row.tool_calls)) {
          for (const rawCall of row.tool_calls) {
            const call = asRecord(rawCall);
            const name =
              typeof call.name === "string" && call.name.trim().length > 0
                ? call.name.trim()
                : null;
            if (name === null) continue;
            const decodedArgs = decodeToolArgs(call.args);
            if (IGNORED_TOOLS.has(name)) {
              pendingTools.push({
                kind: "tool",
                item: {
                  type: "toolCall",
                  id: "__ignored__",
                  tool: name,
                  status: "completed",
                },
              });
              continue;
            }
            if (name === "run_command") {
              const command =
                typeof decodedArgs.CommandLine === "string"
                  ? decodedArgs.CommandLine
                  : typeof decodedArgs.command === "string"
                    ? decodedArgs.command
                    : "";
              const cmdCwd =
                typeof decodedArgs.Cwd === "string" &&
                decodedArgs.Cwd.length > 0
                  ? decodedArgs.Cwd
                  : resolvedCwd;
              const item: NativeSessionItem = {
                type: "commandExecution",
                id: `${turn.id}:cmd:${turn.items.length}`,
                command,
                cwd: cmdCwd,
                status: "completed",
              };
              turn.items.push(item);
              pendingTools.push({ kind: "command", item });
            } else {
              const item: NativeSessionItem = {
                type: "toolCall",
                id: `${turn.id}:tool:${turn.items.length}`,
                tool: name,
                ...(Object.keys(decodedArgs).length > 0
                  ? { arguments: decodedArgs }
                  : {}),
                status: "completed",
              };
              turn.items.push(item);
              pendingTools.push({ kind: "tool", item });
            }
          }
        }

        if (typeof row.content === "string" && row.content.trim().length > 0) {
          turn.items.push({
            type: "agentMessage",
            id: `${turn.id}:agent:${turn.items.length}`,
            text: row.content.trim(),
          });
        }
        continue;
      }

      if (stepType === "GENERIC") {
        if (currentTurn !== undefined && timestampMs !== null) {
          currentTurn.completedAtMs = timestampMs;
        }
        const pending = pendingTools.shift();
        if (pending === undefined || pending.item.id === "__ignored__") {
          continue;
        }
        const rawContent = typeof row.content === "string" ? row.content : "";
        const { body, durationMs } = parseGenericOutput(rawContent);
        const stepStatus = mapStepStatus(row.status);

        if (
          pending.kind === "command" &&
          pending.item.type === "commandExecution"
        ) {
          const exitMatch = /Command exited with code (-?\d+)\./u.exec(body);
          const exitCode =
            exitMatch !== null ? Number.parseInt(exitMatch[1]!, 10) : undefined;
          const cleanedOutput = body
            .replace(
              /^Command exited with code -?\d+\.[ \t]*(?:\n+Command output:\n)?/u,
              "",
            )
            .trimEnd();
          pending.item.status =
            exitCode !== undefined && exitCode !== 0 ? "failed" : stepStatus;
          if (exitCode !== undefined && Number.isSafeInteger(exitCode)) {
            pending.item.exitCode = exitCode;
          }
          if (durationMs !== undefined) {
            pending.item.durationMs = durationMs;
          }
          if (cleanedOutput.length > 0) {
            pending.item.aggregatedOutput = truncateText(cleanedOutput);
          }
        } else if (
          pending.kind === "tool" &&
          pending.item.type === "toolCall"
        ) {
          pending.item.status = stepStatus;
          if (durationMs !== undefined) {
            pending.item.durationMs = durationMs;
          }
          const trimmedBody = body.trim();
          if (trimmedBody.length > 0) {
            if (stepStatus === "failed") {
              pending.item.error = truncateText(trimmedBody);
            } else {
              pending.item.result = truncateText(trimmedBody);
            }
          }
        }
        continue;
      }

      if (stepType === "ERROR_MESSAGE") {
        if (currentTurn !== undefined) {
          currentTurn.status = "failed";
          if (timestampMs !== null) {
            currentTurn.completedAtMs = timestampMs;
          }
        }
      }
    }
  } finally {
    reader.close();
    stream.destroy();
  }

  const nonEmptyTurns = turns.filter((turn) => turn.items.length > 0);
  const firstUserText = nonEmptyTurns
    .flatMap((turn) => turn.items)
    .find((item) => item.type === "userMessage")
    ?.content.find((part) => part.type === "text")?.text;

  return {
    sessionId: args.sessionId,
    cwd: resolvedCwd,
    title: indexedTitle ?? normalizeLabel(firstUserText),
    createdAt:
      firstTimestampMs !== null
        ? new Date(firstTimestampMs).toISOString()
        : null,
    updatedAt:
      lastTimestampMs !== null ? new Date(lastTimestampMs).toISOString() : null,
    turns: nonEmptyTurns,
  };
}
