import type {
  ThreadTimelineResponse,
  TimelinePaginationCursor,
  TimelineRow,
} from "@bb/server-contract";
import { isOptimisticTimelineRowId } from "./optimistic-timeline-row.js";

type NullableTimelinePaginationCursor = TimelinePaginationCursor | null;

export interface LoadedTimelinePageBoundary {
  firstRowId: string;
  olderCursor: TimelinePaginationCursor;
}

export interface LoadedTimelineState {
  historySnapshot: string | null;
  latestWindowEndSequence: number | null;
  olderCursor: NullableTimelinePaginationCursor;
  olderPageBoundaries?: readonly LoadedTimelinePageBoundary[];
  rows: TimelineRow[];
  surfaceKey: string;
}

interface BuildLoadedTimelineStateArgs {
  historySnapshot: string | null;
  latestWindowEndSequence: number | null;
  latestRows: TimelineRow[];
  olderCursor: NullableTimelinePaginationCursor;
  surfaceKey: string;
}

interface AreTimelinePaginationCursorsEqualArgs {
  left: NullableTimelinePaginationCursor;
  right: NullableTimelinePaginationCursor;
}

interface MergeRetainedTimelineRowsArgs {
  latestRows: readonly TimelineRow[];
  loadedRowCount: number;
  rowsToRetain: readonly TimelineRow[];
  sharedLoadedRowsById: ReadonlyMap<string, TimelineRow>;
}

interface TimelineRowsMergeResult {
  canMerge: boolean;
  droppedLoadedRows: boolean;
  rows: TimelineRow[];
}

interface PreserveTimelineRowIdentityArgs {
  nextRows: readonly TimelineRow[];
  previousRowsById: ReadonlyMap<string, TimelineRow>;
}

interface AreTimelineRowReferencesEqualArgs {
  left: readonly TimelineRow[];
  right: readonly TimelineRow[];
}

interface PrependOlderTimelineRowsArgs {
  loadedRows: readonly TimelineRow[];
  olderRows: readonly TimelineRow[];
}

interface MergeLoadedTimelineWithLatestArgs {
  current: LoadedTimelineState;
  latestTimeline: ThreadTimelineResponse;
  surfaceKey: string;
}

interface MergeLatestIntoLoadedRowsArgs {
  current: LoadedTimelineState;
  latestRows: readonly TimelineRow[];
  latestTimeline: ThreadTimelineResponse;
}

interface RecoverLoadedTimelineAfterStaleCursorArgs {
  current: LoadedTimelineState;
  latestTimeline: ThreadTimelineResponse;
  surfaceKey: string;
}

export function resolveLoadedTimelineSurfaceKey(
  baseSurfaceKey: string,
  latestTimeline:
    | Pick<
        ThreadTimelineResponse,
        "completedTurnDisplay" | "contextBoundarySeq"
      >
    | undefined,
): string {
  if (latestTimeline === undefined) {
    return baseSurfaceKey;
  }
  const displaySurfaceKey = `${baseSurfaceKey}:completed-turns:${latestTimeline.completedTurnDisplay}`;
  return latestTimeline.contextBoundarySeq === null
    ? displaySurfaceKey
    : `${displaySurfaceKey}:context-boundary:${latestTimeline.contextBoundarySeq}`;
}

export function buildLoadedTimelineState({
  historySnapshot,
  latestWindowEndSequence,
  latestRows,
  olderCursor,
  surfaceKey,
}: BuildLoadedTimelineStateArgs): LoadedTimelineState {
  return {
    historySnapshot,
    latestWindowEndSequence,
    olderCursor,
    olderPageBoundaries: [],
    rows: latestRows,
    surfaceKey,
  };
}

export function areTimelinePaginationCursorsEqual({
  left,
  right,
}: AreTimelinePaginationCursorsEqualArgs): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.anchorSeq === right.anchorSeq && left.anchorId === right.anchorId;
}

function appendTimelineRowsPreservingOrder(
  target: TimelineRow[],
  rows: readonly TimelineRow[],
): void {
  const seenIds = new Set(target.map((row) => row.id));
  for (const row of rows) {
    if (seenIds.has(row.id)) {
      continue;
    }
    seenIds.add(row.id);
    target.push(row);
  }
}

function timelineRowIdentitySignature(row: TimelineRow): string {
  const turnRequest =
    row.kind === "conversation" && row.role === "user" ? row.turnRequest : null;
  return [
    row.kind,
    row.id,
    row.threadId,
    row.turnId ?? "<null>",
    row.sourceSeqStart,
    row.sourceSeqEnd,
    row.startedAt,
    row.createdAt,
    turnRequest?.isGrouped,
    turnRequest?.kind,
    turnRequest?.status,
  ].join("\u001f");
}

function preserveTimelineRowIdentity({
  nextRows,
  previousRowsById,
}: PreserveTimelineRowIdentityArgs): TimelineRow[] {
  return nextRows.map((row) => {
    const previous = previousRowsById.get(row.id);
    if (previous === row) return row;
    if (
      previous &&
      timelineRowIdentitySignature(previous) ===
        timelineRowIdentitySignature(row) &&
      JSON.stringify(previous) === JSON.stringify(row)
    ) {
      return previous;
    }
    return row;
  });
}

function areTimelineRowReferencesEqual({
  left,
  right,
}: AreTimelineRowReferencesEqualArgs): boolean {
  if (left.length !== right.length) return false;
  return left.every((row, index) => row === right[index]);
}

const selfJoinedTimelineRows = new WeakSet<TimelineRow>();

function joinOlderTimelineRowChildren(
  older: TimelineRow,
  loaded: TimelineRow,
): TimelineRow {
  if (older === loaded && selfJoinedTimelineRows.has(loaded)) {
    return loaded;
  }
  let joined = loaded;
  if (
    older.kind === "turn" &&
    loaded.kind === "turn" &&
    older.children !== null &&
    loaded.children !== null
  ) {
    const children = prependOlderTimelineRows({
      olderRows: older.children,
      loadedRows: loaded.children,
    });
    if (
      !areTimelineRowReferencesEqual({
        left: children,
        right: loaded.children,
      })
    ) {
      joined = {
        ...loaded,
        children,
      };
    }
  } else if (
    older.kind === "work" &&
    older.workKind === "delegation" &&
    loaded.kind === "work" &&
    loaded.workKind === "delegation" &&
    older.childRows !== null &&
    loaded.childRows !== null
  ) {
    const childRows = prependOlderTimelineRows({
      olderRows: older.childRows,
      loadedRows: loaded.childRows,
    });
    if (
      !areTimelineRowReferencesEqual({
        left: childRows,
        right: loaded.childRows,
      })
    ) {
      joined = {
        ...loaded,
        childRows,
      };
    }
  }
  if (older === loaded) {
    selfJoinedTimelineRows.add(joined);
  }
  return joined;
}

function normalizeOlderPageBoundaries(
  boundaries: readonly LoadedTimelinePageBoundary[],
  rows: readonly TimelineRow[],
): LoadedTimelinePageBoundary[] {
  if (boundaries.length === 0 || rows.length <= 1) {
    return [];
  }
  const rowIndexById = new Map<string, number>();
  for (let index = 0; index < rows.length; index += 1) {
    rowIndexById.set(rows[index]!.id, index);
  }
  const latestByRowId = new Map<string, LoadedTimelinePageBoundary>();
  for (const boundary of boundaries) {
    const rowIndex = rowIndexById.get(boundary.firstRowId);
    if (rowIndex === undefined || rowIndex <= 0) {
      continue;
    }
    latestByRowId.delete(boundary.firstRowId);
    latestByRowId.set(boundary.firstRowId, boundary);
  }
  return [...latestByRowId.values()].sort(
    (left, right) =>
      rowIndexById.get(left.firstRowId)! - rowIndexById.get(right.firstRowId)!,
  );
}

function areOlderPageBoundariesEqual(
  left: readonly LoadedTimelinePageBoundary[] | undefined,
  right: readonly LoadedTimelinePageBoundary[],
): boolean {
  if (left === undefined || left.length !== right.length) {
    return false;
  }
  return left.every(
    (boundary, index) =>
      boundary.firstRowId === right[index]?.firstRowId &&
      areTimelinePaginationCursorsEqual({
        left: boundary.olderCursor,
        right: right[index]?.olderCursor ?? null,
      }),
  );
}

export interface PrependLoadedTimelineOlderPageArgs {
  current: LoadedTimelineState;
  olderCursor: NullableTimelinePaginationCursor;
  olderRows: readonly TimelineRow[];
  requestedOlderCursor: TimelinePaginationCursor;
}

export function prependLoadedTimelineOlderPage({
  current,
  olderCursor,
  olderRows,
  requestedOlderCursor,
}: PrependLoadedTimelineOlderPageArgs): LoadedTimelineState {
  const rows = prependOlderTimelineRows({
    loadedRows: current.rows,
    olderRows,
  });
  const previousFirstRow = current.rows[0];
  let candidateBoundaries = current.olderPageBoundaries ?? [];
  if (previousFirstRow !== undefined) {
    const firstIndex = rows.findIndex((row) => row.id === previousFirstRow.id);
    const preservedLosslessly =
      firstIndex > 0 &&
      rows.length - firstIndex === current.rows.length &&
      current.rows.every((row, offset) => rows[firstIndex + offset] === row);
    if (preservedLosslessly) {
      candidateBoundaries = [
        { firstRowId: previousFirstRow.id, olderCursor: requestedOlderCursor },
        ...candidateBoundaries,
      ];
    }
  }
  return {
    ...current,
    olderCursor,
    olderPageBoundaries: normalizeOlderPageBoundaries(
      candidateBoundaries,
      rows,
    ),
    rows,
  };
}

export function prependOlderTimelineRows({
  loadedRows,
  olderRows,
}: PrependOlderTimelineRowsArgs): TimelineRow[] {
  const uniqueLoadedRows: TimelineRow[] = [];
  appendTimelineRowsPreservingOrder(uniqueLoadedRows, loadedRows);
  const loadedIds = new Set(uniqueLoadedRows.map((row) => row.id));
  const olderById = new Map<string, TimelineRow>();
  const rows: TimelineRow[] = [];
  for (const row of olderRows) {
    if (olderById.has(row.id)) {
      continue;
    }
    olderById.set(row.id, row);
    if (!loadedIds.has(row.id)) {
      rows.push(row);
    }
  }
  for (const loaded of uniqueLoadedRows) {
    const older = olderById.get(loaded.id);
    rows.push(
      older === undefined
        ? loaded
        : joinOlderTimelineRowChildren(older, loaded),
    );
  }
  return rows;
}

function mergeRetainedTimelineRows({
  latestRows,
  loadedRowCount,
  rowsToRetain,
  sharedLoadedRowsById,
}: MergeRetainedTimelineRowsArgs): TimelineRowsMergeResult {
  const identityPreservedLatestRows = preserveTimelineRowIdentity({
    nextRows: latestRows,
    previousRowsById: sharedLoadedRowsById,
  });
  const latestRowsById = new Map(
    identityPreservedLatestRows.map((row) => [row.id, row]),
  );
  const loadedSharedIds = [...sharedLoadedRowsById.keys()];
  const latestSharedIds = identityPreservedLatestRows.flatMap((row) =>
    sharedLoadedRowsById.has(row.id) ? [row.id] : [],
  );
  if (
    loadedSharedIds.length !== latestSharedIds.length ||
    loadedSharedIds.some((id, index) => id !== latestSharedIds[index])
  ) {
    return {
      canMerge: false,
      droppedLoadedRows: true,
      rows: identityPreservedLatestRows,
    };
  }

  const rowsBeforeSharedId = new Map<string, TimelineRow[]>();
  let pendingRows: TimelineRow[] = [];
  for (const row of identityPreservedLatestRows) {
    if (!sharedLoadedRowsById.has(row.id)) {
      pendingRows.push(row);
      continue;
    }
    if (pendingRows.length > 0) {
      rowsBeforeSharedId.set(row.id, pendingRows);
      pendingRows = [];
    }
  }

  const rows: TimelineRow[] = [];
  for (const row of rowsToRetain) {
    const rowsBefore = rowsBeforeSharedId.get(row.id);
    if (rowsBefore) {
      rows.push(...rowsBefore);
    }
    rows.push(latestRowsById.get(row.id) ?? row);
  }
  rows.push(...pendingRows);
  return {
    canMerge: true,
    droppedLoadedRows: rowsToRetain.length < loadedRowCount,
    rows,
  };
}

function timelineWindowStartSequence(timeline: ThreadTimelineResponse): number {
  return timeline.timelinePage.olderCursor?.anchorSeq ?? 0;
}

function timelineWindowsAreContiguous(
  current: LoadedTimelineState,
  latestTimeline: ThreadTimelineResponse,
): boolean {
  return (
    current.latestWindowEndSequence !== null &&
    latestTimeline.maxSeq >= current.latestWindowEndSequence &&
    timelineWindowStartSequence(latestTimeline) <=
      current.latestWindowEndSequence + 1
  );
}

function mergeLoadedTimelineOlderCursor(
  current: NullableTimelinePaginationCursor,
  latest: NullableTimelinePaginationCursor,
): NullableTimelinePaginationCursor {
  if (current === null || latest === null) {
    return null;
  }
  return latest.anchorSeq < current.anchorSeq ? latest : current;
}

function applyOlderRowUpdates(
  rows: TimelineRow[],
  updates: readonly TimelineRow[] | undefined,
): TimelineRow[] {
  if (updates === undefined) {
    return rows;
  }
  const updatesById = new Map(updates.map((row) => [row.id, row]));
  return rows.map((row) => {
    const update = updatesById.get(row.id);
    return update === undefined
      ? row
      : joinOlderTimelineRowChildren(row, update);
  });
}

function mergeLatestIntoLoadedRows({
  current,
  latestRows,
  latestTimeline,
}: MergeLatestIntoLoadedRowsArgs): TimelineRowsMergeResult {
  const { olderCursor, olderRowUpdates, olderRowsSourceSeqEnd } =
    latestTimeline.timelinePage;
  const loadedEnd = current.latestWindowEndSequence ?? 0;
  if (olderRowsSourceSeqEnd !== null && olderRowsSourceSeqEnd > loadedEnd) {
    return { canMerge: false, droppedLoadedRows: true, rows: [...latestRows] };
  }
  const loadedRows = applyOlderRowUpdates(current.rows, olderRowUpdates).filter(
    (row) => !isOptimisticTimelineRowId(row.id),
  );
  const windowStart = timelineWindowStartSequence(latestTimeline);
  const latestRowIds = new Set(latestRows.map((row) => row.id));
  const updatedRowIds = new Set(olderRowUpdates?.map((row) => row.id));
  const isOlderThanWindow = (row: TimelineRow) =>
    olderCursor !== null &&
    (row.sourceSeqEnd < windowStart ||
      (olderRowsSourceSeqEnd !== null &&
        row.sourceSeqEnd <= olderRowsSourceSeqEnd) ||
      updatedRowIds.has(row.id));
  const rowsToRetain: TimelineRow[] = [];
  const sharedLoadedRowsById = new Map<string, TimelineRow>();
  for (const row of loadedRows) {
    if (latestRowIds.has(row.id)) {
      sharedLoadedRowsById.set(row.id, row);
      rowsToRetain.push(row);
    } else if (isOlderThanWindow(row)) {
      rowsToRetain.push(row);
    }
  }
  if (sharedLoadedRowsById.size === 0) {
    return windowStart > loadedEnd
      ? {
          canMerge: true,
          droppedLoadedRows: false,
          rows: [...loadedRows, ...latestRows],
        }
      : { canMerge: false, droppedLoadedRows: true, rows: [...latestRows] };
  }
  const merge = mergeRetainedTimelineRows({
    latestRows,
    loadedRowCount: loadedRows.length,
    rowsToRetain,
    sharedLoadedRowsById,
  });
  return merge.canMerge &&
    areTimelineRowReferencesEqual({ left: current.rows, right: merge.rows })
    ? { ...merge, rows: current.rows }
    : merge;
}

function loadedTimelineStateFromLatest(
  latestTimeline: ThreadTimelineResponse,
  surfaceKey: string,
): LoadedTimelineState {
  return {
    historySnapshot: latestTimeline.timelinePage.historySnapshot,
    latestWindowEndSequence: latestTimeline.maxSeq,
    olderCursor: latestTimeline.timelinePage.olderCursor,
    olderPageBoundaries: [],
    rows: latestTimeline.rows,
    surfaceKey,
  };
}

function appendLatestWindowBoundaryIfLossless({
  boundaries,
  latestRows,
  latestTimeline,
  mergedRows,
}: {
  boundaries: readonly LoadedTimelinePageBoundary[];
  latestRows: readonly TimelineRow[];
  latestTimeline: ThreadTimelineResponse;
  mergedRows: readonly TimelineRow[];
}): LoadedTimelinePageBoundary[] {
  const latestOlderCursor = latestTimeline.timelinePage.olderCursor;
  const firstLatestRow = latestTimeline.rows[0];
  if (
    latestOlderCursor === null ||
    firstLatestRow === undefined ||
    latestRows[0] !== firstLatestRow
  ) {
    return normalizeOlderPageBoundaries(boundaries, mergedRows);
  }
  const firstLatestIndex = mergedRows.findIndex(
    (row) => row.id === firstLatestRow.id,
  );
  const preservedLosslessly =
    firstLatestIndex > 0 &&
    mergedRows.length - firstLatestIndex === latestTimeline.rows.length &&
    latestTimeline.rows.every(
      (row, offset) => mergedRows[firstLatestIndex + offset]?.id === row.id,
    );
  if (!preservedLosslessly) {
    return normalizeOlderPageBoundaries(boundaries, mergedRows);
  }
  return normalizeOlderPageBoundaries(
    [
      ...boundaries,
      { firstRowId: firstLatestRow.id, olderCursor: latestOlderCursor },
    ],
    mergedRows,
  );
}

export function mergeLoadedTimelineWithLatest({
  current,
  latestTimeline,
  surfaceKey,
}: MergeLoadedTimelineWithLatestArgs): LoadedTimelineState {
  const latestHistorySnapshot = latestTimeline.timelinePage.historySnapshot;
  if (
    current.surfaceKey !== surfaceKey ||
    !timelineWindowsAreContiguous(current, latestTimeline)
  ) {
    return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
  }

  const currentRowsById = new Map(current.rows.map((row) => [row.id, row]));
  const latestRows = latestTimeline.rows.map((row) => {
    const loaded = currentRowsById.get(row.id);
    return loaded === undefined
      ? row
      : joinOlderTimelineRowChildren(loaded, row);
  });
  const latestMerge = mergeLatestIntoLoadedRows({
    current,
    latestRows,
    latestTimeline,
  });
  if (!latestMerge.canMerge) {
    return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
  }

  const nextBoundaries = latestMerge.droppedLoadedRows
    ? []
    : appendLatestWindowBoundaryIfLossless({
        boundaries: current.olderPageBoundaries ?? [],
        latestRows,
        latestTimeline,
        mergedRows: latestMerge.rows,
      });

  return {
    ...current,
    historySnapshot: latestHistorySnapshot,
    latestWindowEndSequence: latestTimeline.maxSeq,
    olderCursor: latestMerge.droppedLoadedRows
      ? latestTimeline.timelinePage.olderCursor
      : mergeLoadedTimelineOlderCursor(
          current.olderCursor,
          latestTimeline.timelinePage.olderCursor,
        ),
    olderPageBoundaries: areOlderPageBoundariesEqual(
      current.olderPageBoundaries,
      nextBoundaries,
    )
      ? current.olderPageBoundaries
      : nextBoundaries,
    rows: latestMerge.rows,
  };
}

export const MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW = 200;
export const PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST = 800;
export const HARD_MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW = 2_000;

export interface ReleaseLoadedRowsAboveLatestWindowArgs {
  current: LoadedTimelineState;
  expectedFirstRowId?: string | null;
  latestTimeline: ThreadTimelineResponse;
  preserveFromRowId?: string | null;
  surfaceKey: string;
}

function sliceTimelineAtBoundary({
  boundaryIndex,
  current,
  olderCursor,
}: {
  boundaryIndex: number;
  current: LoadedTimelineState;
  olderCursor: TimelinePaginationCursor;
}): LoadedTimelineState {
  const rows = current.rows.slice(boundaryIndex);
  return {
    ...current,
    olderCursor,
    olderPageBoundaries: normalizeOlderPageBoundaries(
      current.olderPageBoundaries ?? [],
      rows,
    ),
    rows,
  };
}

export function releaseLoadedRowsAboveLatestWindow({
  current,
  expectedFirstRowId,
  latestTimeline,
  preserveFromRowId,
  surfaceKey,
}: ReleaseLoadedRowsAboveLatestWindowArgs): LoadedTimelineState {
  const rowsAboveLatest = current.rows.length - latestTimeline.rows.length;
  if (
    current.surfaceKey !== surfaceKey ||
    current.latestWindowEndSequence !== latestTimeline.maxSeq ||
    rowsAboveLatest <= MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW
  ) {
    return current;
  }
  if (
    expectedFirstRowId !== undefined &&
    expectedFirstRowId !== null &&
    current.rows[0]?.id !== expectedFirstRowId
  ) {
    return current;
  }
  if (preserveFromRowId == null) {
    return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
  }
  const rowIndexById = new Map<string, number>();
  for (let index = 0; index < current.rows.length; index += 1) {
    rowIndexById.set(current.rows[index]!.id, index);
  }
  const boundaries = current.olderPageBoundaries ?? [];
  const preserveIndex = rowIndexById.get(preserveFromRowId) ?? -1;
  const firstLatestRow = latestTimeline.rows[0];
  const latestStartIndex =
    firstLatestRow === undefined
      ? -1
      : (rowIndexById.get(firstLatestRow.id) ?? -1);

  if (preserveIndex > 0) {
    if (latestStartIndex >= 0 && latestStartIndex <= preserveIndex) {
      return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
    }
    let bestBoundary: LoadedTimelinePageBoundary | null = null;
    let bestIndex = 0;
    for (const boundary of boundaries) {
      const boundaryIndex = rowIndexById.get(boundary.firstRowId);
      if (
        boundaryIndex !== undefined &&
        boundaryIndex > 0 &&
        boundaryIndex <= preserveIndex &&
        boundaryIndex >= bestIndex
      ) {
        bestIndex = boundaryIndex;
        bestBoundary = boundary;
      }
    }
    if (bestBoundary !== null) {
      return sliceTimelineAtBoundary({
        boundaryIndex: bestIndex,
        current,
        olderCursor: bestBoundary.olderCursor,
      });
    }
  }

  if (rowsAboveLatest <= HARD_MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW) {
    return current;
  }

  let emergencyBoundary: LoadedTimelinePageBoundary | null = null;
  let emergencyIndex = 0;
  let fallbackBoundary: LoadedTimelinePageBoundary | null = null;
  let fallbackIndex = 0;
  for (const boundary of boundaries) {
    const boundaryIndex = rowIndexById.get(boundary.firstRowId);
    if (boundaryIndex === undefined || boundaryIndex <= 0) {
      continue;
    }
    if (boundaryIndex >= fallbackIndex) {
      fallbackIndex = boundaryIndex;
      fallbackBoundary = boundary;
    }
    const remainingAboveLatest =
      current.rows.length - boundaryIndex - latestTimeline.rows.length;
    if (
      remainingAboveLatest >= PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST &&
      boundaryIndex >= emergencyIndex
    ) {
      emergencyIndex = boundaryIndex;
      emergencyBoundary = boundary;
    }
  }
  const chosenBoundary = emergencyBoundary ?? fallbackBoundary;
  const chosenIndex =
    emergencyBoundary !== null ? emergencyIndex : fallbackIndex;
  if (chosenBoundary !== null) {
    return sliceTimelineAtBoundary({
      boundaryIndex: chosenIndex,
      current,
      olderCursor: chosenBoundary.olderCursor,
    });
  }
  return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
}

export function recoverLoadedTimelineAfterStaleCursor({
  current,
  latestTimeline,
  surfaceKey,
}: RecoverLoadedTimelineAfterStaleCursorArgs): LoadedTimelineState {
  if (current.historySnapshot !== latestTimeline.timelinePage.historySnapshot) {
    return loadedTimelineStateFromLatest(latestTimeline, surfaceKey);
  }
  return {
    ...mergeLoadedTimelineWithLatest({ current, latestTimeline, surfaceKey }),
    olderCursor: latestTimeline.timelinePage.olderCursor,
    olderPageBoundaries: [],
  };
}
