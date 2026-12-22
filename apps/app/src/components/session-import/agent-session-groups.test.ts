import type { SessionImportListEntry } from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import {
  chunkSessionEntries,
  filterNativeSessions,
  groupNativeSessions,
  SESSION_IMPORT_CHUNK_SIZE,
} from "./agent-session-groups";

function makeEntry(
  overrides: Partial<SessionImportListEntry> & { sessionId: string },
): SessionImportListEntry {
  return {
    cwd: "/workspace/repo-a",
    title: "Session",
    updatedAt: "2026-04-02T10:00:00.000Z",
    createdAt: "2026-04-02T09:00:00.000Z",
    nativeProject: null,
    imported: false,
    importedThreadId: null,
    ...overrides,
  };
}

describe("agent-session-groups", () => {
  it("groups by nativeProject with position order before cwd fallback", () => {
    const groups = groupNativeSessions([
      makeEntry({
        sessionId: "s1",
        cwd: "/workspace/zeta",
        updatedAt: "2026-04-03T10:00:00.000Z",
      }),
      makeEntry({
        sessionId: "s2",
        cwd: "/workspace/alpha",
        nativeProject: { id: "p-alpha", name: "Alpha Project", position: 1 },
        imported: true,
        importedThreadId: "thr_2",
      }),
      makeEntry({
        sessionId: "s3",
        cwd: "/workspace/beta",
        nativeProject: { id: "p-beta", name: "Beta Project", position: 0 },
      }),
      makeEntry({
        sessionId: "s2",
        cwd: "/workspace/alpha",
        nativeProject: { id: "p-alpha", name: "Alpha Project", position: 1 },
      }),
    ]);

    expect(groups.map((group) => group.name)).toEqual([
      "Beta Project",
      "Alpha Project",
      "zeta",
    ]);
    expect(groups[1]?.sessions).toHaveLength(1);
    expect(groups[1]?.importedCount).toBe(1);
  });

  it("filters by title, cwd, or sessionId and sorts by updated or created timestamp", () => {
    const entries = [
      makeEntry({
        sessionId: "a-old-update",
        title: "Refactor auth",
        createdAt: "2026-04-04T09:00:00.000Z",
        updatedAt: "2026-04-02T09:00:00.000Z",
      }),
      makeEntry({
        sessionId: "b-new-update",
        title: "Fix sidebar bug",
        createdAt: "2026-04-01T09:00:00.000Z",
        updatedAt: "2026-04-05T09:00:00.000Z",
      }),
    ];

    expect(
      filterNativeSessions(entries, "", "updated").map((e) => e.sessionId),
    ).toEqual(["b-new-update", "a-old-update"]);
    expect(
      filterNativeSessions(entries, "", "created").map((e) => e.sessionId),
    ).toEqual(["a-old-update", "b-new-update"]);
    expect(
      filterNativeSessions(entries, "auth", "updated").map((e) => e.sessionId),
    ).toEqual(["a-old-update"]);
  });

  it("splits selections into bounded chunks for progressive import", () => {
    const ids = Array.from({ length: 12 }, (_, index) => `s-${index + 1}`);
    const chunks = chunkSessionEntries(ids);
    expect(chunks.map((chunk) => chunk.length)).toEqual([
      SESSION_IMPORT_CHUNK_SIZE,
      SESSION_IMPORT_CHUNK_SIZE,
      2,
    ]);
    expect(chunks.flat()).toEqual(ids);
    expect(chunkSessionEntries([])).toEqual([]);
  });
});
