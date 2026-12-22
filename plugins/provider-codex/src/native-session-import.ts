import { createHash } from "node:crypto";
import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { createZstdDecompress } from "node:zlib";
import type {
  ExperimentalNativeSessionItem as NativeSessionItem,
  ExperimentalNativeSessionItemStatus as NativeSessionItemStatus,
  ExperimentalNativeSessionProject as NativeSessionProject,
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
  ExperimentalNativeSessionTurn as NativeSessionTurn,
  ExperimentalNativeSessionUserContent as NativeSessionUserContent,
  ExperimentalNativeSessionWatchTarget as NativeSessionWatchTarget,
} from "@get-bb/plugin-sdk/host";

const UUID_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const ROLLOUT_ID_PATTERN =
  /([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.jsonl(?:\.zst)?$/u;
const MAX_LINE_BYTES = 64 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 1024 * 1024;

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asFiniteInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : null;
}

function normalizeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return trimmed.length > 0 ? trimmed.slice(0, 256) : null;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed);
  }
  return null;
}

function toIsoString(ms: number | null): string | null {
  return ms !== null && Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export async function containedCodexPath(
  home: string,
  targetPath: string,
): Promise<string> {
  const root = await realpath(home);
  const resolved = await realpath(targetPath);
  const rel = relative(root, resolved);
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
    throw new Error("Codex native history path is outside configured home");
  }
  return resolved;
}

function isCompressedRollout(filePath: string): boolean {
  return filePath.endsWith(".jsonl.zst");
}

function rolloutNodeId(filePath: string): string | null {
  return ROLLOUT_ID_PATTERN.exec(basename(filePath))?.[1] ?? null;
}

function dedupeRolloutPaths(paths: readonly string[]): string[] {
  const set = new Set(paths);
  return paths.filter(
    (entry) => !(isCompressedRollout(entry) && set.has(entry.slice(0, -4))),
  );
}

async function containedRolloutPath(
  home: string,
  candidate: string,
): Promise<string> {
  try {
    return await containedCodexPath(home, candidate);
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" &&
      candidate.endsWith(".jsonl")
    ) {
      return containedCodexPath(home, `${candidate}.zst`);
    }
    throw error;
  }
}

export function resolveConfiguredCodexHome(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = homedir(),
): string {
  const configured = env.CODEX_HOME?.trim();
  if (configured && configured.length > 0) {
    return configured.startsWith("~/")
      ? join(homeDir, configured.slice(2))
      : configured;
  }
  return join(homeDir, ".codex");
}

export async function discoverCodexSessionSources(
  configuredHome: string,
  discoveryRoot: string = homedir(),
): Promise<{
  supported: boolean;
  sources: NativeSessionSource[];
  watchTargets?: NativeSessionWatchTarget[];
}> {
  const canonicalConfigured = await realpath(configuredHome).catch(
    () => configuredHome,
  );
  const entries = await readdir(discoveryRoot, { withFileTypes: true }).catch(
    () => [],
  );
  const candidates = [
    canonicalConfigured,
    ...entries
      .filter(
        (entry) =>
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          /^\.codex(?:[-_a-zA-Z0-9].*)?$/u.test(entry.name),
      )
      .map((entry) => join(discoveryRoot, entry.name)),
  ];
  const seen = new Set<string>();
  const sources: NativeSessionSource[] = [];
  const watchTargets: NativeSessionWatchTarget[] = [];
  for (const candidate of candidates.slice(0, 100)) {
    const resolved = await realpath(candidate).catch(() => null);
    if (resolved === null || seen.has(resolved)) continue;
    seen.add(resolved);
    const sessionsDir = join(resolved, "sessions");
    const hasSessionsDir =
      (await stat(sessionsDir).catch(() => null))?.isDirectory() === true;
    const hasSqlite = (await findLatestStateSqlite(resolved)) !== null;
    if (resolved !== canonicalConfigured && !hasSessionsDir && !hasSqlite) {
      continue;
    }
    const hasNames =
      (
        await stat(join(resolved, "session_index.jsonl")).catch(() => null)
      )?.isFile() === true;
    sources.push({
      id:
        resolved === canonicalConfigured
          ? "default"
          : createHash("sha256").update(resolved).digest("hex").slice(0, 24),
      path: resolved,
      configured: resolved === canonicalConfigured,
      hasNames,
    });
    watchTargets.push({
      rootPath: hasSessionsDir ? sessionsDir : resolved,
    });
  }
  return {
    supported: true,
    sources,
    ...(watchTargets.length > 0 ? { watchTargets } : {}),
  };
}

export async function resolveCodexSourceHome(args: {
  configuredHome: string;
  sourceId?: string;
  discoveryRoot?: string;
}): Promise<string> {
  if (!args.sourceId || args.sourceId === "default") {
    return args.configuredHome;
  }
  const { sources } = await discoverCodexSessionSources(
    args.configuredHome,
    args.discoveryRoot,
  );
  const matched = sources.find((entry) => entry.id === args.sourceId);
  if (!matched) {
    throw new Error(`Unknown Codex history source "${args.sourceId}"`);
  }
  return matched.path;
}

async function findLatestStateSqlite(home: string): Promise<string | null> {
  const entries = await readdir(home, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  const matched = entries
    .filter(
      (entry) => entry.isFile() && /^state_\d+\.sqlite$/u.test(entry.name),
    )
    .sort((left, right) => {
      const leftNum = Number(left.name.match(/\d+/u)?.[0] ?? 0);
      const rightNum = Number(right.name.match(/\d+/u)?.[0] ?? 0);
      return rightNum - leftNum;
    })[0];
  return matched ? join(home, matched.name) : null;
}

async function readCodexSessionNames(
  home: string,
): Promise<Map<string, string>> {
  const indexPath = join(home, "session_index.jsonl");
  const info = await stat(indexPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (info === null || info.size > MAX_LINE_BYTES) {
    return new Map();
  }
  const resolved = await containedCodexPath(home, indexPath);
  const bytes = await readFile(resolved);
  if (bytes.length > MAX_LINE_BYTES) return new Map();
  const names = new Map<string, string>();
  for (const line of bytes.toString("utf8").split("\n")) {
    if (!line.trim()) continue;
    let row: unknown;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const record = asRecord(row);
    const id = asString(record.id);
    const threadName = normalizeLabel(record.thread_name);
    if (id !== null && UUID_PATTERN.test(id) && threadName !== null) {
      names.set(id, threadName);
    }
  }
  return names;
}

async function readCodexProjectGroups(
  home: string,
  threads: readonly { id: string; cwd: string }[],
): Promise<Record<string, NativeSessionProject | null>> {
  const statePath = join(home, ".codex-global-state.json");
  const info = await stat(statePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (info === null || info.size > 20 * 1024 * 1024) {
    return {};
  }
  let parsed: unknown;
  try {
    const resolved = await containedCodexPath(home, statePath);
    parsed = JSON.parse(await readFile(resolved, "utf8"));
  } catch {
    return {};
  }
  const state = asRecord(parsed);
  const projects = new Map<
    string,
    { group: NativeSessionProject; roots: string[] }
  >();
  const order = Array.isArray(state["project-order"])
    ? state["project-order"]
    : [];
  const labels = asRecord(state["electron-workspace-root-labels"]);

  for (const [key, raw] of Object.entries(asRecord(state["local-projects"]))) {
    const item = asRecord(raw);
    const name = normalizeLabel(item.name);
    const rootPaths = item.rootPaths;
    if (
      item.id !== key ||
      key.length === 0 ||
      key.length > 512 ||
      name === null ||
      !Array.isArray(rootPaths) ||
      rootPaths.length === 0 ||
      !rootPaths.every(
        (root): root is string => typeof root === "string" && isAbsolute(root),
      )
    ) {
      continue;
    }
    const position = order.indexOf(key);
    projects.set(key, {
      group: {
        id: key,
        name,
        position: position < 0 ? order.length + projects.size : position,
      },
      roots: rootPaths,
    });
  }

  const savedRoots = Array.isArray(state["electron-saved-workspace-roots"])
    ? state["electron-saved-workspace-roots"]
    : [];
  for (const root of savedRoots) {
    if (
      typeof root !== "string" ||
      root.length > 512 ||
      !isAbsolute(root) ||
      [...projects.values()].some((project) => project.roots.includes(root))
    ) {
      continue;
    }
    const name =
      normalizeLabel(labels[root]) ??
      normalizeLabel(root.split(/[\\/]/u).filter(Boolean).at(-1));
    if (name === null) continue;
    const position = order.indexOf(root);
    projects.set(root, {
      group: {
        id: root,
        name,
        position: position < 0 ? order.length + projects.size : position,
      },
      roots: [root],
    });
  }

  const assignments = asRecord(state["thread-project-assignments"]);
  const projectless = new Set(
    Array.isArray(state["projectless-thread-ids"])
      ? state["projectless-thread-ids"].filter(
          (value): value is string => typeof value === "string",
        )
      : [],
  );

  return Object.fromEntries(
    threads.map((thread) => {
      if (projectless.has(thread.id)) {
        return [thread.id, null];
      }
      if (Object.hasOwn(assignments, thread.id)) {
        const assigned = asRecord(assignments[thread.id]);
        const projectId = asString(assigned.projectId);
        return [
          thread.id,
          assigned.projectKind === "local" && projectId !== null
            ? (projects.get(projectId)?.group ?? null)
            : null,
        ];
      }
      const matches = [...projects.values()].flatMap((project) =>
        project.roots
          .filter((root) => {
            const rel = relative(root, thread.cwd);
            return (
              rel === "" ||
              (rel !== ".." && !rel.startsWith("../") && !isAbsolute(rel))
            );
          })
          .map((root) => ({ group: project.group, length: root.length })),
      );
      matches.sort(
        (left, right) =>
          right.length - left.length ||
          left.group.position - right.group.position,
      );
      return [thread.id, matches[0]?.group ?? null];
    }),
  );
}

interface CodexCursor {
  at: number;
  id: string;
}

function parseCodexCursor(cursor: string): CodexCursor {
  const decoded = asRecord(
    JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
  );
  const at = decoded.at;
  const id = decoded.id;
  if (
    typeof at !== "number" ||
    !Number.isSafeInteger(at) ||
    typeof id !== "string" ||
    !UUID_PATTERN.test(id)
  ) {
    throw new Error("Invalid Codex session directory cursor");
  }
  return { at, id };
}

export async function listCodexSessions(args: {
  home: string;
  cursor?: string;
}): Promise<{
  available: boolean;
  sessions: NativeSessionSummary[];
  nextCursor: string | null;
}> {
  const sqlitePath = await findLatestStateSqlite(args.home);
  if (sqlitePath === null) {
    return {
      available: false,
      sessions: [],
      nextCursor: null,
    };
  }
  const names = await readCodexSessionNames(args.home);
  const resolvedDbPath = await containedCodexPath(args.home, sqlitePath);
  const db = new DatabaseSync(resolvedDbPath, { readOnly: true });
  try {
    const columns = new Set(
      (
        db.prepare("PRAGMA table_info(threads)").all() as { name: string }[]
      ).map((column) => column.name),
    );
    if (
      !["id", "cwd", "title", "updated_at", "created_at"].every((column) =>
        columns.has(column),
      )
    ) {
      return {
        available: false,
        sessions: [],
        nextCursor: null,
      };
    }
    const updatedExpr = columns.has("updated_at_ms")
      ? "COALESCE(updated_at_ms, updated_at * 1000)"
      : "updated_at * 1000";
    const createdExpr = columns.has("created_at_ms")
      ? "COALESCE(created_at_ms, created_at * 1000)"
      : "created_at * 1000";
    const titleColumns = ["name", "title", "first_user_message"]
      .filter((column) => columns.has(column))
      .map((column) => `NULLIF(TRIM(${column}), '')`);
    const titleExpr =
      titleColumns.length > 1
        ? `COALESCE(${titleColumns.join(", ")})`
        : (titleColumns[0] ?? "NULL");
    const boundary = args.cursor ? parseCodexCursor(args.cursor) : undefined;
    const conditions: string[] = [
      ...(columns.has("source")
        ? [
            "(CASE WHEN json_valid(source) THEN json_type(source, '$.subagent') ELSE NULL END) IS NULL AND COALESCE(source, '') NOT IN ('subagent', 'memory_consolidation')",
          ]
        : []),
      ...(columns.has("attached_thread_parent_id")
        ? ["attached_thread_parent_id IS NULL"]
        : []),
    ];
    const queryArgs: (string | number)[] = [];
    if (boundary !== undefined) {
      conditions.push(
        `(${updatedExpr} < ? OR (${updatedExpr} = ? AND id < ?))`,
      );
      queryArgs.push(boundary.at, boundary.at, boundary.id);
    }
    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = db
      .prepare(
        `SELECT id, cwd, ${columns.has("name") ? "name" : "NULL"} AS native_name, ${titleExpr} AS label, ${updatedExpr} AS updated, ${createdExpr} AS created FROM threads ${whereClause} ORDER BY ${updatedExpr} DESC, id DESC LIMIT 201`,
      )
      .all(...queryArgs) as {
      id: string;
      cwd: string;
      native_name: string | null;
      label: string | null;
      updated: number;
      created: number;
    }[];
    const page = rows.slice(0, 200);
    const validRows = page.filter(
      (row) =>
        UUID_PATTERN.test(row.id) &&
        isAbsolute(row.cwd) &&
        Number.isSafeInteger(row.updated) &&
        Number.isSafeInteger(row.created),
    );
    const groups = await readCodexProjectGroups(
      args.home,
      validRows.map((row) => ({ id: row.id, cwd: row.cwd })),
    );
    const sessions: NativeSessionSummary[] = validRows.map((row) => ({
      sessionId: row.id,
      cwd: row.cwd,
      title:
        normalizeLabel(row.native_name) ??
        names.get(row.id) ??
        normalizeLabel(row.label),
      updatedAt: new Date(row.updated).toISOString(),
      createdAt: new Date(row.created).toISOString(),
      nativeProject: groups[row.id] ?? null,
    }));
    const last = page.at(-1);
    const nextCursor =
      rows.length > 200 && last !== undefined
        ? Buffer.from(
            JSON.stringify({ at: last.updated, id: last.id }),
          ).toString("base64url")
        : null;
    return {
      available: true,
      sessions,
      nextCursor,
    };
  } finally {
    db.close();
  }
}

interface RolloutBoundary {
  threadId: string;
  endByteOffset: number;
  endOrdinalExclusive: number;
}

interface RolloutRange {
  path: string;
  owner: string;
  end: number;
  bounded: boolean;
  compressed: boolean;
}

async function listRolloutFiles(home: string): Promise<string[]> {
  const found: string[] = [];
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > 16) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of entries) {
      const target = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(target, depth + 1);
      } else if (entry.isFile() && rolloutNodeId(target) !== null) {
        found.push(target);
        if (found.length > 100_000) {
          throw new Error("Codex sessions directory exceeds scan limit");
        }
      }
    }
  };
  for (const root of ["sessions", "archived_sessions"]) {
    await visit(join(home, root), 0);
  }
  return dedupeRolloutPaths(found);
}

async function readRolloutMeta(filePath: string): Promise<{
  owner: string;
  cwd: string | null;
  createdAt: string | null;
  base: RolloutBoundary | null;
  attached: boolean;
}> {
  const file = await open(filePath, "r");
  const stream = file.createReadStream({
    autoClose: false,
    highWaterMark: 16 * 1024,
  });
  const zstd = isCompressedRollout(filePath)
    ? createZstdDecompress({ chunkSize: 16 * 1024 })
    : null;
  if (zstd !== null) {
    stream.on("error", (error) => zstd.destroy(error));
    stream.pipe(zstd);
  }
  const lines = createInterface({
    input: zstd ?? stream,
    crlfDelay: Infinity,
  });
  try {
    for await (const line of lines) {
      if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
        throw new Error("Codex rollout metadata line is too large");
      }
      const record = asRecord(JSON.parse(line));
      const payload = asRecord(record.payload);
      const owner = asString(payload.id) ?? asString(payload.session_id);
      if (
        record.type !== "session_meta" ||
        owner === null ||
        !UUID_PATTERN.test(owner)
      ) {
        throw new Error("Codex rollout session metadata is missing");
      }
      const rawBase = payload.history_base;
      let base: RolloutBoundary | null = null;
      if (rawBase !== undefined && rawBase !== null) {
        const baseObj = asRecord(rawBase);
        const threadId = asString(baseObj.thread_id);
        const endByteOffset = asFiniteInt(baseObj.end_byte_offset);
        const endOrdinalExclusive = asFiniteInt(baseObj.end_ordinal_exclusive);
        if (
          threadId === null ||
          !UUID_PATTERN.test(threadId) ||
          endByteOffset === null ||
          endByteOffset <= 0 ||
          endOrdinalExclusive === null ||
          endOrdinalExclusive <= 0
        ) {
          throw new Error("Invalid Codex rollout history_base boundary");
        }
        base = { threadId, endByteOffset, endOrdinalExclusive };
      }
      const forkedFrom = asFiniteInt(payload.forked_from_ordinal_exclusive);
      const attached =
        payload.attached_thread === true &&
        (forkedFrom === null ||
          (base !== null && base.endOrdinalExclusive <= forkedFrom));
      return {
        owner,
        cwd: asString(payload.cwd),
        createdAt: toIsoString(parseTimestampMs(record.timestamp)),
        base,
        attached,
      };
    }
    throw new Error("Codex rollout metadata is empty");
  } finally {
    lines.close();
    if (zstd !== null) {
      stream.unpipe(zstd);
      zstd.on("error", () => {});
      zstd.destroy();
    }
    stream.on("error", () => {});
    stream.destroy();
    await file.close();
  }
}

async function resolveCodexIndexedRow(
  home: string,
  sessionId: string,
): Promise<{
  rolloutPath: string | null;
  cwd: string | null;
  title: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}> {
  const sqlitePath = await findLatestStateSqlite(home);
  if (sqlitePath === null) {
    return {
      rolloutPath: null,
      cwd: null,
      title: null,
      createdAt: null,
      updatedAt: null,
    };
  }
  const names = await readCodexSessionNames(home);
  const resolvedDbPath = await containedCodexPath(home, sqlitePath);
  const db = new DatabaseSync(resolvedDbPath, { readOnly: true });
  try {
    const columns = new Set(
      (
        db.prepare("PRAGMA table_info(threads)").all() as { name: string }[]
      ).map((column) => column.name),
    );
    const updatedExpr = columns.has("updated_at_ms")
      ? "COALESCE(updated_at_ms, updated_at * 1000)"
      : "updated_at * 1000";
    const createdExpr = columns.has("created_at_ms")
      ? "COALESCE(created_at_ms, created_at * 1000)"
      : "created_at * 1000";
    const row = db
      .prepare(
        `SELECT rollout_path, cwd, ${columns.has("name") ? "name" : "NULL"} AS native_name, title, ${updatedExpr} AS updated, ${createdExpr} AS created FROM threads WHERE id = ?`,
      )
      .get(sessionId) as
      | {
          rollout_path?: unknown;
          cwd?: unknown;
          native_name?: unknown;
          title?: unknown;
          updated?: unknown;
          created?: unknown;
        }
      | undefined;
    if (row === undefined) {
      return {
        rolloutPath: null,
        cwd: null,
        title: names.get(sessionId) ?? null,
        createdAt: null,
        updatedAt: null,
      };
    }
    const rolloutCandidate = asString(row.rollout_path);
    const rolloutPath =
      rolloutCandidate !== null && isAbsolute(rolloutCandidate)
        ? await containedRolloutPath(home, rolloutCandidate).catch(() => null)
        : null;
    return {
      rolloutPath,
      cwd: asString(row.cwd),
      title:
        normalizeLabel(row.native_name) ??
        names.get(sessionId) ??
        normalizeLabel(row.title),
      createdAt: toIsoString(parseTimestampMs(row.created)),
      updatedAt: toIsoString(parseTimestampMs(row.updated)),
    };
  } finally {
    db.close();
  }
}

async function resolveCodexRolloutRanges(
  home: string,
  sessionId: string,
  indexedHead: string | null,
): Promise<{
  ranges: RolloutRange[];
  metaCwd: string | null;
  metaCreatedAt: string | null;
}> {
  let allFiles: string[] | undefined;
  const scanFiles = async (): Promise<string[]> => {
    allFiles ??= await listRolloutFiles(home);
    return allFiles;
  };
  let head = indexedHead;
  if (head === null) {
    const candidates = (await scanFiles()).filter((filePath) =>
      basename(filePath).includes(sessionId),
    );
    const matching: { path: string; base: RolloutBoundary | null }[] = [];
    for (const candidate of candidates) {
      const resolved = await containedCodexPath(home, candidate);
      const meta = await readRolloutMeta(resolved);
      if (meta.owner === sessionId) {
        matching.push({ path: resolved, base: meta.base });
      }
    }
    const ancestors = new Set(matching.map((entry) => entry.base?.threadId));
    const tips = matching.filter(
      (entry) => !ancestors.has(rolloutNodeId(entry.path) ?? undefined),
    );
    if (tips.length !== 1) {
      throw new Error(`Codex rollout file not found for session ${sessionId}`);
    }
    head = tips[0]!.path;
  }

  const ranges: RolloutRange[] = [];
  const seen = new Set<string>();
  let current: string | null = head;
  let boundary: RolloutBoundary | undefined;
  let metaCwd: string | null = null;
  let metaCreatedAt: string | null = null;

  while (current !== null) {
    const resolved = await containedRolloutPath(home, current);
    const physicalId = rolloutNodeId(resolved);
    if (physicalId === null || seen.has(physicalId) || seen.size >= 64) {
      throw new Error("Invalid Codex rollout ancestry");
    }
    seen.add(physicalId);
    const info = await stat(resolved);
    const meta = await readRolloutMeta(resolved);
    if (ranges.length === 0) {
      if (meta.owner !== sessionId) {
        throw new Error("Codex rollout session identity mismatch");
      }
      metaCwd = meta.cwd;
      metaCreatedAt = meta.createdAt;
    }
    const compressed = isCompressedRollout(resolved);
    const end = boundary?.endByteOffset ?? info.size;
    ranges.push({
      path: resolved,
      owner: meta.owner,
      end,
      bounded: boundary !== undefined,
      compressed,
    });
    if (meta.base === null || meta.attached) break;
    boundary = meta.base;
    const ancestorCandidates = (await scanFiles()).filter(
      (filePath) => rolloutNodeId(filePath) === boundary!.threadId,
    );
    if (ancestorCandidates.length !== 1) {
      throw new Error("Codex rollout ancestor file missing");
    }
    current = ancestorCandidates[0]!;
  }

  return { ranges: ranges.reverse(), metaCwd, metaCreatedAt };
}

async function* iterateRolloutRecords(
  ranges: readonly RolloutRange[],
): AsyncGenerator<JsonRecord> {
  for (const range of ranges) {
    const file = await open(range.path, "r");
    const stream = file.createReadStream(
      range.compressed
        ? { autoClose: false, highWaterMark: STREAM_CHUNK_BYTES }
        : {
            autoClose: false,
            start: 0,
            end: Math.max(0, range.end - 1),
            highWaterMark: STREAM_CHUNK_BYTES,
          },
    );
    const zstd = range.compressed
      ? createZstdDecompress({ chunkSize: STREAM_CHUNK_BYTES })
      : null;
    if (zstd !== null) {
      stream.on("error", (error) => zstd.destroy(error));
      stream.pipe(zstd);
    }
    const lines = createInterface({
      input: zstd ?? stream,
      crlfDelay: Infinity,
    });
    let verified = false;
    let decompressedBytes = 0;
    try {
      for await (const line of lines) {
        const lineByteLen = Buffer.byteLength(line, "utf8") + 1;
        if (range.compressed && range.bounded) {
          if (decompressedBytes >= range.end) break;
          decompressedBytes += lineByteLen;
        }
        if (!line.trim()) continue;
        if (lineByteLen > MAX_LINE_BYTES) {
          throw new Error("Codex rollout record too large");
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        const record = asRecord(parsed);
        if (!verified) {
          const payload = asRecord(record.payload);
          const owner = asString(payload.id) ?? asString(payload.session_id);
          if (record.type !== "session_meta" || owner !== range.owner) {
            throw new Error("Codex rollout identity mismatch");
          }
          verified = true;
        }
        yield record;
      }
    } finally {
      lines.close();
      if (zstd !== null) {
        stream.unpipe(zstd);
        zstd.on("error", () => {});
        zstd.destroy();
      }
      stream.on("error", () => {});
      stream.destroy();
      await file.close();
    }
  }
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      const record = asRecord(part);
      const type = asString(record.type);
      if (
        type !== null &&
        ["text", "Text", "input_text", "output_text"].includes(type)
      ) {
        return asString(record.text) ?? "";
      }
      return "";
    })
    .join("");
}

function toCodexStatus(value: unknown): NativeSessionItemStatus {
  const normalized = String(value ?? "")
    .toLowerCase()
    .replaceAll("_", "");
  if (normalized === "failed" || normalized === "error") return "failed";
  if (normalized === "interrupted" || normalized === "aborted") {
    return "interrupted";
  }
  return "completed";
}

function toCodexUserContent(raw: unknown): NativeSessionUserContent[] {
  if (typeof raw === "string") {
    return raw.length > 0 ? [{ type: "text", text: raw }] : [];
  }
  if (!Array.isArray(raw)) return [];
  const parts: NativeSessionUserContent[] = [];
  for (const entry of raw) {
    const part = asRecord(entry);
    const type = asString(part.type) ?? "";
    const normalizedType = type.replace(/_([a-z])/gu, (_, ch: string) =>
      ch.toUpperCase(),
    );
    if (
      normalizedType === "text" ||
      normalizedType === "Text" ||
      normalizedType === "inputText"
    ) {
      const text = asString(part.text) ?? "";
      if (text.length > 0) parts.push({ type: "text", text });
    } else if (normalizedType === "image" || normalizedType === "inputImage") {
      const url =
        asString(part.url) ??
        asString(part.image_url) ??
        asString(part.imageUrl);
      if (url !== null && url.length > 0) parts.push({ type: "image", url });
    } else if (normalizedType === "localImage") {
      const imagePath = asString(part.path);
      if (imagePath !== null && imagePath.length > 0) {
        parts.push({ type: "localImage", path: imagePath });
      }
    }
  }
  return parts;
}

function toCodexUserEventContent(
  payload: JsonRecord,
): NativeSessionUserContent[] {
  const parts: NativeSessionUserContent[] = [];
  const message = asString(payload.message) ?? "";
  if (message.length > 0) {
    parts.push({ type: "text", text: message });
  }
  if (Array.isArray(payload.images)) {
    for (const url of payload.images) {
      if (typeof url === "string" && url.length > 0) {
        parts.push({ type: "image", url });
      }
    }
  }
  if (Array.isArray(payload.local_images)) {
    for (const localPath of payload.local_images) {
      if (typeof localPath === "string" && localPath.length > 0) {
        parts.push({ type: "localImage", path: localPath });
      }
    }
  }
  if (parts.length === 0) {
    parts.push({ type: "text", text: message });
  }
  return parts;
}

function mapCodexCompletedItem(
  rawItem: JsonRecord,
  fallbackId: string,
  defaultCwd: string,
): NativeSessionItem | null {
  const rawType = asString(rawItem.type);
  if (rawType === null || rawType.length === 0) return null;
  const type = rawType[0]!.toLowerCase() + rawType.slice(1);
  const id = asString(rawItem.id) ?? fallbackId;

  if (type === "userMessage") {
    const content = toCodexUserContent(rawItem.content);
    return content.length > 0 ? { type: "userMessage", id, content } : null;
  }
  if (type === "agentMessage") {
    return {
      type: "agentMessage",
      id,
      text:
        extractTextFromContent(rawItem.content) || asString(rawItem.text) || "",
    };
  }
  if (type === "reasoning") {
    const summary = Array.isArray(rawItem.summary)
      ? rawItem.summary
          .map((part) =>
            typeof part === "string"
              ? part
              : (asString(asRecord(part).text) ?? ""),
          )
          .filter((entry) => entry.length > 0)
      : [];
    const content = Array.isArray(rawItem.content)
      ? rawItem.content
          .map((part) =>
            typeof part === "string"
              ? part
              : (asString(asRecord(part).text) ?? ""),
          )
          .filter((entry) => entry.length > 0)
      : [];
    return { type: "reasoning", id, summary, content };
  }
  if (type === "commandExecution") {
    const command =
      asString(rawItem.command) ??
      (Array.isArray(rawItem.command) ? rawItem.command.join(" ") : "");
    const duration = asRecord(rawItem.duration);
    const secs = asFiniteInt(duration.secs);
    const nanos = asFiniteInt(duration.nanos);
    const durationMs =
      secs !== null
        ? Math.max(0, Math.round(secs * 1000 + (nanos ?? 0) / 1e6))
        : (asFiniteInt(rawItem.duration_ms) ?? asFiniteInt(rawItem.durationMs));
    const exitCode =
      asFiniteInt(rawItem.exit_code) ?? asFiniteInt(rawItem.exitCode);
    const output =
      asString(rawItem.aggregated_output) ??
      asString(rawItem.aggregatedOutput) ??
      asString(rawItem.output);
    return {
      type: "commandExecution",
      id,
      command,
      cwd: asString(rawItem.cwd) ?? defaultCwd,
      status: toCodexStatus(rawItem.status),
      ...(output !== null ? { aggregatedOutput: output } : {}),
      ...(exitCode !== null ? { exitCode } : {}),
      ...(durationMs !== null && durationMs >= 0 ? { durationMs } : {}),
    };
  }
  if (type === "webSearch") {
    const query = asString(rawItem.query);
    if (query === null || query.length === 0) return null;
    const resultText =
      asString(rawItem.resultText) ?? asString(rawItem.results);
    return { type: "webSearch", id, queries: [query], resultText };
  }
  if (type === "imageView") {
    const imagePath = asString(rawItem.path);
    if (imagePath === null || imagePath.length === 0) return null;
    return { type: "imageView", id, path: imagePath };
  }
  if (type === "extension") {
    const kind = asString(rawItem.kind) ?? "extension";
    if (kind === "web.search") {
      const query = asString(rawItem.query);
      if (query !== null && query.length > 0) {
        return {
          type: "webSearch",
          id,
          queries: [query],
          resultText: asString(rawItem.results),
        };
      }
    }
    if (kind === "vision.view_image" || kind === "image.view") {
      const imagePath = asString(rawItem.path);
      if (imagePath !== null && imagePath.length > 0) {
        return { type: "imageView", id, path: imagePath };
      }
    }
    const dot = kind.indexOf(".");
    return {
      type: "toolCall",
      id,
      server: dot > 0 ? kind.slice(0, dot) : "codex",
      tool: dot > 0 ? kind.slice(dot + 1) : kind,
      status: toCodexStatus(rawItem.status),
    };
  }
  if (
    type === "mcpToolCall" ||
    type === "dynamicToolCall" ||
    type === "toolCall"
  ) {
    const tool = asString(rawItem.tool) ?? asString(rawItem.name) ?? type;
    const server = asString(rawItem.server) ?? asString(rawItem.namespace);
    const args =
      rawItem.arguments !== null &&
      typeof rawItem.arguments === "object" &&
      !Array.isArray(rawItem.arguments)
        ? (rawItem.arguments as Record<string, unknown>)
        : undefined;
    const errorText = asString(rawItem.error);
    return {
      type: "toolCall",
      id,
      ...(server !== null ? { server } : {}),
      tool,
      ...(args !== undefined ? { arguments: args } : {}),
      status: toCodexStatus(rawItem.status),
      ...(rawItem.result !== undefined ? { result: rawItem.result } : {}),
      ...(errorText !== null ? { error: errorText } : {}),
    };
  }
  return null;
}

export async function readCodexSessionHistory(args: {
  home: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (!UUID_PATTERN.test(args.sessionId)) {
    throw new Error("Invalid Codex session identity");
  }
  const indexed = await resolveCodexIndexedRow(args.home, args.sessionId);
  const { ranges, metaCwd, metaCreatedAt } = await resolveCodexRolloutRanges(
    args.home,
    args.sessionId,
    indexed.rolloutPath,
  );
  const resolvedCwd = indexed.cwd ?? metaCwd ?? args.cwd;
  if (
    resolvedCwd === undefined ||
    resolvedCwd === null ||
    !isAbsolute(resolvedCwd)
  ) {
    throw new Error("Codex session working directory is missing");
  }

  const turns: NativeSessionTurn[] = [];
  let current: NativeSessionTurn | undefined;

  const upsertItem = (item: NativeSessionItem): void => {
    if (current === undefined) return;
    const existingIndex = current.items.findIndex(
      (candidate) => candidate.id === item.id,
    );
    if (existingIndex < 0) {
      current.items.push(item);
    } else {
      current.items[existingIndex] = item;
    }
  };

  for await (const record of iterateRolloutRecords(ranges)) {
    if (record.type !== "event_msg") continue;
    const payload = asRecord(record.payload);
    const eventType = asString(payload.type);
    if (eventType === "task_started") {
      const turnId = asString(payload.turn_id);
      if (turnId === null || turnId.length === 0) continue;
      current = turns.find((turn) => turn.id === turnId);
      if (current === undefined) {
        current = {
          id: turnId,
          status: "completed",
          startedAtMs: parseTimestampMs(payload.started_at ?? record.timestamp),
          completedAtMs: null,
          items: [],
        };
        turns.push(current);
      }
    } else if (eventType === "item_completed") {
      const turnId = asString(payload.turn_id);
      if (turnId !== null && (current === undefined || current.id !== turnId)) {
        current = turns.find((turn) => turn.id === turnId) ?? current;
      }
      if (current === undefined) continue;
      const mapped = mapCodexCompletedItem(
        asRecord(payload.item),
        `${current.id}:item:${current.items.length}`,
        resolvedCwd,
      );
      if (mapped !== null) upsertItem(mapped);
    } else if (
      eventType === "user_message" ||
      eventType === "agent_message" ||
      eventType === "agent_reasoning"
    ) {
      if (current === undefined) {
        current = {
          id: `turn_${turns.length + 1}`,
          status: "completed",
          startedAtMs: parseTimestampMs(record.timestamp),
          completedAtMs: null,
          items: [],
        };
        turns.push(current);
      }
      if (eventType === "user_message") {
        const messageText = asString(payload.message) ?? "";
        const alreadyHas = current.items.some(
          (item) =>
            item.type === "userMessage" &&
            item.content
              .filter((part) => part.type === "text")
              .map((part) => part.text)
              .join("") === messageText,
        );
        if (!alreadyHas) {
          upsertItem({
            type: "userMessage",
            id: `${current.id}:userMessage:${current.items.length}`,
            content: toCodexUserEventContent(payload),
          });
        }
      } else if (eventType === "agent_message") {
        const messageText = asString(payload.message) ?? "";
        const alreadyHas = current.items.some(
          (item) => item.type === "agentMessage" && item.text === messageText,
        );
        if (!alreadyHas) {
          upsertItem({
            type: "agentMessage",
            id: `${current.id}:agentMessage:${current.items.length}`,
            text: messageText,
          });
        }
      } else {
        const reasoningText = asString(payload.text) ?? "";
        if (reasoningText.length > 0) {
          upsertItem({
            type: "reasoning",
            id: `${current.id}:reasoning:${current.items.length}`,
            summary: [],
            content: [reasoningText],
          });
        }
      }
    } else if (eventType === "task_complete" || eventType === "turn_aborted") {
      const turnId = asString(payload.turn_id);
      const target =
        (turnId !== null
          ? turns.find((turn) => turn.id === turnId)
          : undefined) ?? current;
      if (target !== undefined) {
        target.status =
          eventType === "turn_aborted" ? "interrupted" : "completed";
        target.completedAtMs = parseTimestampMs(
          payload.completed_at ?? record.timestamp,
        );
      }
    } else if (eventType === "thread_rolled_back") {
      const numTurns = asFiniteInt(payload.num_turns) ?? 0;
      if (numTurns > 0) {
        turns.splice(Math.max(0, turns.length - numTurns));
      }
    }
  }

  const nonEmptyTurns = turns.filter((turn) => turn.items.length > 0);
  const firstUserText = nonEmptyTurns
    .flatMap((turn) => turn.items)
    .find((item) => item.type === "userMessage")
    ?.content.find((part) => part.type === "text")?.text;
  const lastStat = await stat(ranges.at(-1)!.path).catch(() => null);

  return {
    sessionId: args.sessionId,
    cwd: resolvedCwd,
    title: indexed.title ?? normalizeLabel(firstUserText),
    createdAt: indexed.createdAt ?? metaCreatedAt,
    updatedAt:
      indexed.updatedAt ??
      (lastStat !== null ? new Date(lastStat.mtimeMs).toISOString() : null),
    turns: nonEmptyTurns,
  };
}
