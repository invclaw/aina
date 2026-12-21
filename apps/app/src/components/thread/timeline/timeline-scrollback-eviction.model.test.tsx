// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  buildLoadedTimelineState,
  HARD_MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW,
  mergeLoadedTimelineWithLatest,
  PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST,
  prependLoadedTimelineOlderPage,
  recoverLoadedTimelineAfterStaleCursor,
  releaseLoadedRowsAboveLatestWindow,
  type LoadedTimelineState,
} from "@bb/client-core";
import type {
  ThreadTimelineResponse,
  TimelinePaginationCursor,
  TimelineRow,
} from "@bb/server-contract";

type CompletedTurnDisplay = ThreadTimelineResponse["completedTurnDisplay"];
import { buildTimelineViewRows } from "@bb/thread-view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BottomAnchoredScrollBody } from "@/components/ui/bottom-anchored-scroll-body";
import { threadTimelineQueryKey } from "@/hooks/queries/query-keys";
import { sdk } from "@/lib/sdk";
import { installFakeFlowLayout } from "@/test/fake-flow-layout";
import { makeThreadTimelineResponse } from "@/test/fixtures/thread-responses";
import { conversationRow, toolRow } from "@/test/fixtures/thread-timeline-rows";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import {
  firstRawRowIdOfViewRow,
  resolvePinnedReleasePreserveRowId,
} from "./ThreadTimelineRows";
import { ThreadTimelineSurface } from "./ThreadTimelineSurface";
import {
  detachedOlderRowsPrefetchMarginPx,
  pinnedOlderRowsLowWaterRunwayPx,
  SCROLLABLE_OVERFLOW_THRESHOLD_PX,
} from "./timeline-scroll-watermarks";
import { useThreadTimelineController } from "./useThreadTimelineController";

const MODEL_SEED_COUNT = Number(process.env.TIMELINE_MODEL_SEEDS ?? 200);
const DOM_SEED_COUNT = Number(process.env.TIMELINE_DOM_MODEL_SEEDS ?? 20);
const ROW_GAP_PX = 8;

vi.mock("@/hooks/useRealtimeSubscription", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/useRealtimeSubscription")>();
  return {
    ...actual,
    useThreadDetailRealtimeSubscription: vi.fn(),
    useThreadTimelineRealtimeSubscription: vi.fn(),
    useSystemRealtimeSubscription: vi.fn(),
  };
});

vi.mock("@/hooks/useServerConnectionState", () => ({
  useServerConnectionState: () => "connected",
}));

vi.mock("@/hooks/queries/system-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/queries/system-queries")>()),
  useSystemConfig: () => ({ data: undefined }),
  useProviderDirectory: () => ({ data: undefined }),
}));

function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    int: (min: number, max: number) =>
      min + Math.floor(next() * (max - min + 1)),
    pick: <T,>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)]!,
  };
}

class ModelTimelineServer {
  readonly threadId: string;
  readonly completedTurnDisplay: CompletedTurnDisplay;
  readonly turns: TimelineRow[][] = [];
  readonly latestWindowSegments: number;
  readonly olderPageSegments: number;
  readonly issuedCursors = new Set<string>();
  version = 1;
  maxSeq = 0;

  constructor({
    completedTurnDisplay,
    initialTurns,
    latestWindowSegments,
    olderPageSegments,
    random,
    threadId,
    toolsPerTurn,
  }: {
    completedTurnDisplay: CompletedTurnDisplay;
    initialTurns: number;
    latestWindowSegments: number;
    olderPageSegments: number;
    random: ReturnType<typeof createRandom>;
    threadId: string;
    toolsPerTurn: number;
  }) {
    this.threadId = threadId;
    this.completedTurnDisplay = completedTurnDisplay;
    this.latestWindowSegments = latestWindowSegments;
    this.olderPageSegments = olderPageSegments;
    for (let turn = 0; turn < initialTurns; turn += 1) {
      this.appendTurn(Math.max(0, toolsPerTurn + random.int(-2, 2)));
    }
  }

  appendTurn(toolCount: number): void {
    const turnIndex = this.turns.length;
    const turnId = `turn-${turnIndex}`;
    const turnRows: TimelineRow[] = [];
    const pushSeq = () => {
      this.maxSeq += 1;
      return this.maxSeq;
    };
    const userSeq = pushSeq();
    turnRows.push(
      conversationRow({
        id: `user-${turnIndex}`,
        role: "user",
        seq: userSeq,
        startedAt: userSeq * 1_000,
        createdAt: userSeq * 1_000,
        text: `Prompt ${turnIndex}`,
        threadId: this.threadId,
        turnId,
      }),
    );
    for (let toolIndex = 0; toolIndex < toolCount; toolIndex += 1) {
      const seq = pushSeq();
      turnRows.push(
        toolRow({
          id: `tool-${turnIndex}-${toolIndex}`,
          toolName: "read_file",
          toolArgs: { path: `src/file-${toolIndex}.ts` },
          status: "completed",
          seq,
          startedAt: seq * 1_000,
          createdAt: seq * 1_000,
          threadId: this.threadId,
          turnId,
        }),
      );
    }
    const assistantSeq = pushSeq();
    turnRows.push(
      conversationRow({
        id: `assistant-${turnIndex}`,
        role: "assistant",
        seq: assistantSeq,
        startedAt: assistantSeq * 1_000,
        createdAt: assistantSeq * 1_000,
        text: `Done ${turnIndex}`,
        threadId: this.threadId,
        turnId,
      }),
    );
    this.turns.push(turnRows);
  }

  streamIntoLastTurn(): void {
    const lastTurn = this.turns.at(-1);
    const lastRow = lastTurn?.at(-1);
    if (!lastTurn || !lastRow || lastRow.kind !== "conversation") return;
    this.maxSeq += 1;
    lastTurn[lastTurn.length - 1] = {
      ...lastRow,
      sourceSeqEnd: this.maxSeq,
      text: `${lastRow.text} +${this.maxSeq}`,
    };
  }

  bumpVersion(): void {
    this.version += 1;
    this.maxSeq += 1;
  }

  private cursorForTurn(startTurn: number): TimelinePaginationCursor | null {
    if (startTurn <= 0) return null;
    const anchorSeq = this.turns[startTurn]![0]!.sourceSeqStart;
    const anchorId = `cursor:${this.version}:${startTurn}`;
    this.issuedCursors.add(anchorId);
    return { anchorId, anchorSeq };
  }

  latest(): ThreadTimelineResponse {
    const startTurn = Math.max(
      0,
      this.turns.length - this.latestWindowSegments,
    );
    const rows = this.turns.slice(startTurn).flat();
    const olderCursor = this.cursorForTurn(startTurn);
    return makeThreadTimelineResponse({
      rows,
      maxSeq: this.maxSeq,
      completedTurnDisplay: this.completedTurnDisplay,
      tag: `tag:${this.version}:${this.maxSeq}:${startTurn}`,
      timelinePage: {
        returnedSegmentCount: this.turns.length - startTurn,
        historySnapshot: `snap:${this.version}`,
        olderCursor,
        olderRowsSourceSeqEnd:
          olderCursor === null ? null : olderCursor.anchorSeq - 1,
      },
    });
  }

  older(
    cursor: TimelinePaginationCursor,
  ): { stale: true } | { stale: false; response: ThreadTimelineResponse } {
    const [, versionStr, turnStr] = cursor.anchorId.split(":");
    const requestedVersion = Number(versionStr);
    const endTurn = Number(turnStr);
    if (
      !Number.isInteger(endTurn) ||
      endTurn <= 0 ||
      endTurn > this.turns.length ||
      requestedVersion !== this.version
    ) {
      return { stale: true };
    }
    const startTurn = Math.max(0, endTurn - this.olderPageSegments);
    const rows = this.turns.slice(startTurn, endTurn).flat();
    const olderCursor = this.cursorForTurn(startTurn);
    return {
      stale: false,
      response: makeThreadTimelineResponse({
        rows,
        maxSeq: this.maxSeq,
        completedTurnDisplay: this.completedTurnDisplay,
        tag: `older:${this.version}:${startTurn}:${endTurn}`,
        timelinePage: {
          returnedSegmentCount: endTurn - startTurn,
          historySnapshot: `snap:${this.version}`,
          olderCursor,
          olderRowsSourceSeqEnd: null,
        },
      }),
    };
  }

  reconstructFullHistoryFromState(
    state: LoadedTimelineState,
    surfaceKey: string,
  ): string[] {
    let workingState = state;
    const seenCursors = new Set<string>();
    let recoveredFromStaleVersion = false;
    while (workingState.olderCursor !== null) {
      const cursor = workingState.olderCursor;
      expect(this.issuedCursors.has(cursor.anchorId)).toBe(true);
      expect(seenCursors.has(cursor.anchorId)).toBe(false);
      seenCursors.add(cursor.anchorId);
      const result = this.older(cursor);
      if (result.stale) {
        expect(this.version).toBeGreaterThan(1);
        expect(recoveredFromStaleVersion).toBe(false);
        recoveredFromStaleVersion = true;
        workingState = recoverLoadedTimelineAfterStaleCursor({
          current: workingState,
          latestTimeline: this.latest(),
          surfaceKey,
        });
        continue;
      }
      if (!recoveredFromStaleVersion && this.version === 1) {
        const existingIds = new Set(workingState.rows.map((row) => row.id));
        for (const olderRow of result.response.rows) {
          expect(existingIds.has(olderRow.id)).toBe(false);
        }
      }
      workingState = prependLoadedTimelineOlderPage({
        current: workingState,
        olderCursor: result.response.timelinePage.olderCursor,
        olderRows: result.response.rows,
        requestedOlderCursor: cursor,
      });
    }
    return workingState.rows.map((row) => row.id);
  }
}

function measureViewRows(
  rows: readonly TimelineRow[],
  conversationHeight: number,
  workHeight: number,
) {
  const viewRows = buildTimelineViewRows(rows);
  const measurements = new Map<string, number>();
  const heights: number[] = [];
  for (const viewRow of viewRows) {
    const height =
      viewRow.kind === "conversation" ? conversationHeight : workHeight;
    measurements.set(viewRow.id, height);
    heights.push(height);
  }
  const totalRowsHeight =
    heights.reduce((sum, height) => sum + height, 0) +
    Math.max(0, viewRows.length - 1) * ROW_GAP_PX;
  return { viewRows, measurements, heights, totalRowsHeight };
}

function visibleRawRowIds({
  viewRows,
  heights,
  totalRowsHeight,
  viewportHeight,
  scrollTop,
  footerHeight,
}: {
  viewRows: ReturnType<typeof buildTimelineViewRows>;
  heights: readonly number[];
  totalRowsHeight: number;
  viewportHeight: number;
  scrollTop: number;
  footerHeight: number;
}): Set<string> {
  const bottom = totalRowsHeight + footerHeight;
  const maxScroll = Math.max(0, bottom - viewportHeight);
  const effectiveScrollTop = Math.min(Math.max(0, scrollTop), maxScroll);
  const visibleTop = effectiveScrollTop;
  const visibleBottom =
    effectiveScrollTop + Math.max(1, viewportHeight - footerHeight);
  const visibleIds = new Set<string>();
  let y = 0;
  for (let index = 0; index < viewRows.length; index += 1) {
    const height = heights[index]!;
    const rowTop = y;
    const rowBottom = y + height;
    if (rowBottom > visibleTop && rowTop < visibleBottom) {
      visibleIds.add(firstRawRowIdOfViewRow(viewRows[index]!));
    }
    y += height + ROW_GAP_PX;
  }
  return visibleIds;
}

describe("timeline scrollback and eviction randomized model", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it(`maintains termination, zero visible deletion, cursor validity, and bounded memory across ${MODEL_SEED_COUNT} seeds`, () => {
    for (let seed = 1; seed <= MODEL_SEED_COUNT; seed += 1) {
      const random = createRandom(seed * 9_173 + 17);
      const completedTurnDisplay = random.pick<CompletedTurnDisplay>([
        "flat",
        "collapse",
      ]);
      const server = new ModelTimelineServer({
        completedTurnDisplay,
        initialTurns: random.int(16, 44),
        latestWindowSegments: random.int(1, 14),
        olderPageSegments: random.int(3, 10),
        random,
        threadId: `thr_model_${seed}`,
        toolsPerTurn: random.int(0, 32),
      });

      let viewportHeight = random.int(400, 1_200);
      const footerHeight = random.int(0, 220);
      const conversationHeight = random.int(54, 110);
      const workHeight = random.int(24, 34);
      let latestTimeline = server.latest();
      const surfaceKey = `thr_model_${seed}:default`;
      let state = buildLoadedTimelineState({
        historySnapshot: latestTimeline.timelinePage.historySnapshot,
        latestWindowEndSequence: latestTimeline.maxSeq,
        latestRows: latestTimeline.rows,
        olderCursor: latestTimeline.timelinePage.olderCursor,
        surfaceKey,
      });

      let pinned = true;
      let scrollTop = 999_999;
      let autoLoadFailed = false;
      let lastRequestedAnchorId: string | null = null;
      let pendingFetch: {
        cursor: TimelinePaginationCursor;
        result: ReturnType<ModelTimelineServer["older"]>;
      } | null = null;

      const stepClient = () => {
        if (pinned && pendingFetch === null) {
          const { viewRows, measurements, heights, totalRowsHeight } =
            measureViewRows(state.rows, conversationHeight, workHeight);
          const beforeVisible = visibleRawRowIds({
            viewRows,
            heights,
            totalRowsHeight,
            viewportHeight,
            scrollTop: totalRowsHeight + footerHeight,
            footerHeight,
          });
          const rowsAboveLatestBefore =
            state.rows.length - latestTimeline.rows.length;
          const preserveFromRowId = resolvePinnedReleasePreserveRowId({
            gap: ROW_GAP_PX,
            measurements,
            rows: viewRows,
            threadId: server.threadId,
            viewportHeight,
          });
          const released = releaseLoadedRowsAboveLatestWindow({
            current: state,
            latestTimeline,
            preserveFromRowId,
            surfaceKey,
          });
          if (released !== state) {
            state = released;
            if (
              rowsAboveLatestBefore <= HARD_MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW
            ) {
              const retainedIds = new Set(state.rows.map((row) => row.id));
              for (const visibleRawId of beforeVisible) {
                expect(retainedIds.has(visibleRawId)).toBe(true);
              }
            }
            lastRequestedAnchorId = null;
          }
        }

        const loadedAboveLatest = Math.max(
          0,
          state.rows.length - latestTimeline.rows.length,
        );
        const { totalRowsHeight } = measureViewRows(
          state.rows,
          conversationHeight,
          workHeight,
        );
        const scrollHeight = Math.max(
          viewportHeight,
          totalRowsHeight + footerHeight + 20,
        );
        const overflowing =
          scrollHeight - viewportHeight > SCROLLABLE_OVERFLOW_THRESHOLD_PX;
        const pinnedCapped =
          pinned && loadedAboveLatest >= PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST;
        const requiresManual =
          pinnedCapped && state.olderCursor !== null && !overflowing;

        expect(requiresManual).toBe(
          pinned &&
            loadedAboveLatest >= PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST &&
            state.olderCursor !== null &&
            !overflowing,
        );

        const maxScrollTop = Math.max(0, scrollHeight - viewportHeight);
        if (pinned) {
          scrollTop = maxScrollTop;
        } else {
          scrollTop = Math.min(Math.max(0, scrollTop), maxScrollTop);
        }

        const sentinelBottom =
          scrollHeight - totalRowsHeight - footerHeight - scrollTop;
        const margin = pinned
          ? pinnedOlderRowsLowWaterRunwayPx(viewportHeight)
          : detachedOlderRowsPrefetchMarginPx(viewportHeight);

        if (
          pendingFetch === null &&
          !autoLoadFailed &&
          !pinnedCapped &&
          state.olderCursor !== null &&
          sentinelBottom >= -margin
        ) {
          if (lastRequestedAnchorId !== null) {
            expect(state.olderCursor.anchorId).not.toBe(lastRequestedAnchorId);
          }
          lastRequestedAnchorId = state.olderCursor.anchorId;
          pendingFetch = {
            cursor: state.olderCursor,
            result: server.older(state.olderCursor),
          };
        }
      };

      const settlePendingFetch = (simulateError: boolean) => {
        if (pendingFetch === null) return;
        const fetched = pendingFetch;
        pendingFetch = null;
        if (simulateError) {
          autoLoadFailed = true;
          return;
        }
        if (fetched.result.stale) {
          latestTimeline = server.latest();
          state = recoverLoadedTimelineAfterStaleCursor({
            current: state,
            latestTimeline,
            surfaceKey,
          });
          lastRequestedAnchorId = null;
          return;
        }
        if (
          state.olderCursor !== null &&
          state.olderCursor.anchorId === fetched.cursor.anchorId &&
          state.olderCursor.anchorSeq === fetched.cursor.anchorSeq
        ) {
          state = prependLoadedTimelineOlderPage({
            current: state,
            olderCursor: fetched.result.response.timelinePage.olderCursor,
            olderRows: fetched.result.response.rows,
            requestedOlderCursor: fetched.cursor,
          });
        }
      };

      stepClient();

      for (let step = 0; step < 65; step += 1) {
        const roll = random.next();
        if (roll < 0.25 && pendingFetch !== null) {
          settlePendingFetch(random.next() < 0.12);
        } else if (roll < 0.45) {
          if (random.next() < 0.7) {
            server.appendTurn(Math.max(0, random.int(0, 12)));
          } else {
            server.streamIntoLastTurn();
          }
          if (random.next() < 0.08) {
            server.bumpVersion();
          }
          latestTimeline = server.latest();
          state = mergeLoadedTimelineWithLatest({
            current: state,
            latestTimeline,
            surfaceKey,
          });
        } else if (roll < 0.65) {
          pinned = false;
          const { totalRowsHeight } = measureViewRows(
            state.rows,
            conversationHeight,
            workHeight,
          );
          const maxScroll = Math.max(
            0,
            totalRowsHeight + footerHeight + 20 - viewportHeight,
          );
          scrollTop =
            random.next() < 0.5
              ? random.int(0, Math.min(200, maxScroll))
              : random.int(0, maxScroll);
        } else if (roll < 0.8) {
          pinned = true;
        } else if (roll < 0.9) {
          viewportHeight = random.int(400, 1_200);
        } else if (autoLoadFailed) {
          autoLoadFailed = false;
          lastRequestedAnchorId = null;
          if (state.olderCursor !== null && pendingFetch === null) {
            pendingFetch = {
              cursor: state.olderCursor,
              result: server.older(state.olderCursor),
            };
          }
        }
        stepClient();
        if (state.olderCursor !== null) {
          expect(server.issuedCursors.has(state.olderCursor.anchorId)).toBe(
            true,
          );
        }
      }

      if (pendingFetch !== null) {
        settlePendingFetch(false);
      }
      if (autoLoadFailed && state.olderCursor !== null) {
        autoLoadFailed = false;
      }

      pinned = true;
      lastRequestedAnchorId = null;
      let idleSteps = 0;
      for (;;) {
        idleSteps += 1;
        expect(idleSteps).toBeLessThanOrEqual(40);
        stepClient();
        if (pendingFetch !== null) {
          settlePendingFetch(false);
          continue;
        }
        break;
      }

      const prevCursor = state.olderCursor;
      stepClient();
      expect(pendingFetch).toBeNull();
      expect(state.olderCursor).toEqual(prevCursor);

      expect(
        state.rows.length - latestTimeline.rows.length,
      ).toBeLessThanOrEqual(HARD_MAX_LOADED_ROWS_ABOVE_LATEST_WINDOW);

      const expectedHistoryIds = server.turns.flat().map((row) => row.id);
      const reconstructedIds = server.reconstructFullHistoryFromState(
        state,
        surfaceKey,
      );
      expect(reconstructedIds).toEqual(expectedHistoryIds);
    }
  });
});

function getIntegratedScrollElement() {
  return document.querySelector<HTMLElement>("[data-page-scroll-viewport]");
}

function IntegratedModelTimeline({ threadId }: { threadId: string }) {
  const timeline = useThreadTimelineController({ threadId });
  return (
    <BottomAnchoredScrollBody
      footer={<div data-fake-height="96">composer</div>}
      maxWidthClassName="max-w-[760px]"
      scrollAnchorThreadId={threadId}
    >
      <ThreadTimelineSurface
        activeThinking={timeline.activeThinking}
        contextBoundarySeq={timeline.contextBoundarySeq}
        hasOlderTimelineRows={timeline.hasOlderTimelineRows}
        isLoadingOlderTimelineRows={timeline.isLoadingOlderTimelineRows}
        loadedRowsAboveLatestCount={timeline.loadedRowsAboveLatestCount}
        isThreadTimelinePending={
          timeline.timelineLoading && timeline.timelineRows.length === 0
        }
        onLoadOlderRows={timeline.loadOlderTimelineRows}
        onPinnedToLatestRows={timeline.releaseRowsAboveLatestWindow}
        showOngoingIndicator={false}
        threadId={threadId}
        threadRuntimeDisplayStatus="idle"
        timelineError={false}
        timelineRows={timeline.timelineRows}
      />
    </BottomAnchoredScrollBody>
  );
}

describe("timeline scrollback DOM model", () => {
  let restoreLayout: (() => void) | null = null;

  afterEach(() => {
    cleanup();
    restoreLayout?.();
    restoreLayout = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it(`settles without oscillation or jump across ${DOM_SEED_COUNT} randomized DOM sessions`, async () => {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
        "Date",
      ],
    });

    for (let seed = 1; seed <= DOM_SEED_COUNT; seed += 1) {
      const random = createRandom(seed * 4_219 + 3);
      const threadId = `thr_dom_${seed}`;
      const completedTurnDisplay = random.pick<CompletedTurnDisplay>([
        "flat",
        "collapse",
      ]);
      const viewportHeight = random.int(600, 1_000);
      const server = new ModelTimelineServer({
        completedTurnDisplay,
        initialTurns: random.int(16, 26),
        latestWindowSegments: random.pick([1, 2, 3, 8, 12]),
        olderPageSegments: random.int(3, 6),
        random,
        threadId,
        toolsPerTurn: random.int(2, 16),
      });

      const requestedCursors: string[] = [];
      const timelineSpy = vi
        .spyOn(sdk.threads, "timeline")
        .mockImplementation(async (args) => {
          if ("beforeAnchorId" in args && args.beforeAnchorId !== undefined) {
            requestedCursors.push(args.beforeAnchorId);
            const result = server.older({
              anchorId: args.beforeAnchorId,
              anchorSeq: Number(args.beforeAnchorSeq),
            });
            if (result.stale) {
              throw new Error("Unexpected stale cursor");
            }
            return result.response;
          }
          return server.latest();
        });

      const layout = installFakeFlowLayout({
        heightOf: (element) => {
          if (element.hasAttribute("data-timeline-row-id")) {
            const id = element.getAttribute("data-timeline-row-id") ?? "";
            if (id.startsWith("user-") || id.startsWith("assistant-")) {
              return 68;
            }
            return 28;
          }
          if (element.getAttribute("role") === "status") return 20;
          return null;
        },
        scrollElement: getIntegratedScrollElement,
        viewportHeight,
      });
      restoreLayout = layout.restore;

      const advanceFrame = async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20);
          layout.flushResizeObservers();
          await vi.advanceTimersByTimeAsync(0);
        });
      };

      const { queryClient, wrapper: Wrapper } = createQueryClientTestHarness();
      const view = render(
        <MemoryRouter>
          <Wrapper>
            <IntegratedModelTimeline threadId={threadId} />
          </Wrapper>
        </MemoryRouter>,
      );

      for (let step = 0; step < 8; step += 1) {
        await advanceFrame();
      }
      expect(
        screen.queryByRole("button", { name: "Load older messages" }),
      ).toBeNull();
      expect(document.querySelector("[data-scroll-attached]")).not.toBeNull();

      for (let turn = 0; turn < 3; turn += 1) {
        server.appendTurn(random.int(2, 12));
        await act(async () => {
          queryClient.setQueryData(
            threadTimelineQueryKey(threadId),
            server.latest(),
          );
        });
        await advanceFrame();
      }
      expect(document.querySelector("[data-scroll-attached]")).not.toBeNull();
      expect(layout.maxScrollTop() - layout.scrollTop).toBeLessThanOrEqual(4);

      const beforeScrollCount = requestedCursors.length;
      for (let up = 0; up < 4; up += 1) {
        act(() => {
          layout.userScrollTo(0);
        });
        await advanceFrame();
      }
      for (let idle = 0; idle < 4; idle += 1) {
        await advanceFrame();
      }

      act(() => {
        layout.userScrollTo(layout.maxScrollTop());
      });
      for (let settle = 0; settle < 8; settle += 1) {
        await advanceFrame();
      }
      const afterReturnCount = requestedCursors.length;
      expect(afterReturnCount).toBeGreaterThanOrEqual(beforeScrollCount);
      for (let idle = 0; idle < 10; idle += 1) {
        await advanceFrame();
      }
      expect(requestedCursors.length).toBe(afterReturnCount);
      expect(document.querySelector("[data-scroll-attached]")).not.toBeNull();
      expect(layout.maxScrollTop() - layout.scrollTop).toBeLessThanOrEqual(4);
      expect(
        screen.queryByRole("button", { name: "Load older messages" }),
      ).toBeNull();

      view.unmount();
      timelineSpy.mockRestore();
      restoreLayout();
      restoreLayout = null;
      cleanup();
      document.body.replaceChildren();
    }
  });
});
