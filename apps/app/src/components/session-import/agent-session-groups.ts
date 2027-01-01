import type { SessionImportListEntry } from "@bb/server-contract";

export const SESSION_IMPORT_CHUNK_SIZE = 5;

export function chunkSessionEntries<T>(
  entries: readonly T[],
  chunkSize = SESSION_IMPORT_CHUNK_SIZE,
): T[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let index = 0; index < entries.length; index += safeSize) {
    chunks.push(entries.slice(index, index + safeSize));
  }
  return chunks;
}

export type SessionImportSort = "updated" | "created";

export interface SessionImportFolderGroup {
  id: string;
  name: string;
  path: string;
  position: number;
  sessions: SessionImportListEntry[];
  importedCount: number;
  latestTimestampMs: number;
}

function folderLeafName(cwd: string): string {
  const segments = cwd.split(/[\\/]+/u).filter((segment) => segment.length > 0);
  return segments.at(-1) ?? cwd;
}

function parseTimestampMs(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function groupNativeSessions(
  sessions: readonly SessionImportListEntry[],
): SessionImportFolderGroup[] {
  const uniqueMap = new Map<string, SessionImportListEntry>();
  for (const entry of sessions) {
    const existing = uniqueMap.get(entry.sessionId);
    if (existing === undefined) {
      uniqueMap.set(entry.sessionId, entry);
    } else if (!existing.imported && entry.imported) {
      uniqueMap.set(entry.sessionId, entry);
    }
  }
  const unique = [...uniqueMap.values()];
  const groups = new Map<string, SessionImportFolderGroup>();

  for (const entry of unique) {
    const project = entry.nativeProject;
    const id = project
      ? `project:${project.id}`
      : entry.cwd
        ? `cwd:${entry.cwd}`
        : "ungrouped";
    let group = groups.get(id);
    if (group === undefined) {
      group = {
        id,
        name: project?.name ?? folderLeafName(entry.cwd),
        path: entry.cwd,
        position: project?.position ?? Number.MAX_SAFE_INTEGER,
        sessions: [],
        importedCount: 0,
        latestTimestampMs: 0,
      };
      groups.set(id, group);
    }
    group.sessions.push(entry);
    if (entry.imported) {
      group.importedCount += 1;
    }
    const updatedMs = parseTimestampMs(entry.updatedAt ?? entry.createdAt);
    if (updatedMs > group.latestTimestampMs) {
      group.latestTimestampMs = updatedMs;
    }
  }

  return [...groups.values()].sort(
    (left, right) =>
      left.position - right.position ||
      right.latestTimestampMs - left.latestTimestampMs ||
      left.name.localeCompare(right.name),
  );
}

export function filterNativeSessions(
  entries: readonly SessionImportListEntry[],
  search: string,
  sort: SessionImportSort,
): SessionImportListEntry[] {
  const query = search.trim().toLocaleLowerCase();
  const timestamp = (entry: SessionImportListEntry) =>
    parseTimestampMs(sort === "created" ? entry.createdAt : entry.updatedAt);

  return entries
    .filter((entry) => {
      if (query.length === 0) return true;
      return [
        entry.title,
        entry.cwd,
        entry.sessionId,
        entry.nativeProject?.name,
      ].some((value) => value?.toLocaleLowerCase().includes(query) ?? false);
    })
    .sort(
      (left, right) =>
        timestamp(right) - timestamp(left) ||
        left.sessionId.localeCompare(right.sessionId),
    );
}
