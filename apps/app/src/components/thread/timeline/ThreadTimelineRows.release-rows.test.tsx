// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ThreadTimelineResponse, TimelineRow } from "@bb/server-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BottomAnchoredScrollBody,
  BottomAnchorContext,
  type BottomAnchorContextValue,
} from "@/components/ui/bottom-anchored-scroll-body";
import { threadTimelineQueryKey } from "@/hooks/queries/query-keys";
import { sdk } from "@/lib/sdk";
import { installFakeFlowLayout } from "@/test/fake-flow-layout";
import { makeThreadTimelineResponse } from "@/test/fixtures/thread-responses";
import { conversationRow, toolRow } from "@/test/fixtures/thread-timeline-rows";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { createInertScrollPositionKeeper } from "@/test/scroll-position-keeper";
import { ThreadTimelineRows } from "./ThreadTimelineRows";
import { ThreadTimelineSurface } from "./ThreadTimelineSurface";
import { useThreadTimelineController } from "./useThreadTimelineController";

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

class ObserverStub {
  disconnect = vi.fn();
  observe = vi.fn();
  takeRecords = vi.fn(() => []);
  unobserve = vi.fn();
}

function rows(count: number) {
  return Array.from({ length: count }, (_, index) =>
    conversationRow({
      id: `row-${index}`,
      role: index % 2 === 0 ? "user" : "assistant",
      seq: index + 1,
      text: `Message ${index}`,
      threadId: "thr_release",
    }),
  );
}

function renderRows({
  attached,
  entry = "/threads/thr_release",
}: {
  attached: boolean;
  entry?: string;
}) {
  const positionKeeper = createInertScrollPositionKeeper();
  vi.spyOn(positionKeeper, "isAttached").mockReturnValue(attached);
  const bottomAnchor: BottomAnchorContextValue = {
    positionKeeper,
    holdContentPosition: vi.fn(),
    getScrollElement: () => null,
    isAtBottom: attached,
    scrollElementIntoView: vi.fn(),
    scrollToBottom: vi.fn(),
  };
  const onPinnedToLatestRows = vi.fn();
  const client = new QueryClient();
  const tree = (timelineRows: ReturnType<typeof rows>) => (
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={client}>
        <BottomAnchorContext.Provider value={bottomAnchor}>
          <ThreadTimelineRows
            threadId="thr_release"
            timelineRows={timelineRows}
            threadRuntimeDisplayStatus="active"
            onPinnedToLatestRows={onPinnedToLatestRows}
          />
        </BottomAnchorContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  const view = render(tree(rows(3)));
  return {
    onPinnedToLatestRows,
    push: (count: number) => view.rerender(tree(rows(count))),
  };
}

describe("releasing rows above the latest window", () => {
  beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", ObserverStub);
    vi.stubGlobal("ResizeObserver", ObserverStub);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("asks on each push while the reader is pinned to the latest rows", () => {
    const view = renderRows({ attached: true });
    const initialCalls = view.onPinnedToLatestRows.mock.calls.length;
    expect(initialCalls).toBeGreaterThan(0);
    view.push(4);
    expect(view.onPinnedToLatestRows.mock.calls.length).toBeGreaterThan(
      initialCalls,
    );
  });

  it("never asks while the reader has scrolled up", () => {
    const view = renderRows({ attached: false });
    view.push(4);
    expect(view.onPinnedToLatestRows).not.toHaveBeenCalled();
  });

  it("never asks while a searched message is being revealed", () => {
    const view = renderRows({
      attached: true,
      entry: "/threads/thr_release#msg=2",
    });
    view.push(4);
    expect(view.onPinnedToLatestRows).not.toHaveBeenCalled();
  });
});

function makeFlatWorkTurnRows(
  threadId: string,
  turnIndex: number,
  startSeq: number,
  toolCount: number,
): TimelineRow[] {
  const turnRows: TimelineRow[] = [];
  let seq = startSeq;
  const turnId = `turn-${turnIndex}`;
  turnRows.push(
    conversationRow({
      id: `user-${turnIndex}`,
      role: "user",
      seq: seq++,
      startedAt: seq * 1_000,
      createdAt: seq * 1_000,
      text: `Prompt ${turnIndex}`,
      threadId,
      turnId,
    }),
  );
  for (let index = 0; index < toolCount; index += 1) {
    turnRows.push(
      toolRow({
        id: `tool-${turnIndex}-${index}`,
        toolName: "read_file",
        toolArgs: { path: `src/file-${index}.ts` },
        status: "completed",
        seq: seq++,
        startedAt: seq * 1_000,
        createdAt: seq * 1_000,
        threadId,
        turnId,
      }),
    );
  }
  turnRows.push(
    conversationRow({
      id: `assistant-${turnIndex}`,
      role: "assistant",
      seq: seq++,
      startedAt: seq * 1_000,
      createdAt: seq * 1_000,
      text: `Done ${turnIndex}`,
      threadId,
      turnId,
    }),
  );
  return turnRows;
}

function getIntegratedScrollElement() {
  return document.querySelector<HTMLElement>("[data-page-scroll-viewport]");
}

function IntegratedTimeline({ threadId }: { threadId: string }) {
  const timeline = useThreadTimelineController({ threadId });
  return (
    <BottomAnchoredScrollBody
      footer={<div data-fake-height="100">composer</div>}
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

describe("older-rows auto-load and pinned release integration", () => {
  let restoreLayout: (() => void) | null = null;

  beforeEach(() => {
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
  });

  afterEach(() => {
    cleanup();
    restoreLayout?.();
    restoreLayout = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  function installTimelineFlowLayout(viewportHeight = 900) {
    const layout = installFakeFlowLayout({
      heightOf: (element) => {
        if (element.hasAttribute("data-timeline-row-id")) {
          const id = element.getAttribute("data-timeline-row-id") ?? "";
          if (id.startsWith("user-") || id.startsWith("assistant-")) {
            return 70;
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
    return layout;
  }

  async function advanceFrame(
    layout: ReturnType<typeof installTimelineFlowLayout>,
  ) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
      layout.flushResizeObservers();
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  it("seamlessly auto-fills short flat threads without manual button and keeps medium threads calm", async () => {
    const threadId = "thr_integration_flat";
    const olderRows: TimelineRow[] = [];
    let seq = 1;
    for (let turn = 0; turn < 10; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 25);
      seq += turnRows.length;
      olderRows.push(...turnRows);
    }
    const boundarySeq = seq;
    const shortLatestRows: TimelineRow[] = [];
    for (let turn = 10; turn < 12; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 10);
      seq += turnRows.length;
      shortLatestRows.push(...turnRows);
    }
    const maxSeq = seq - 1;

    const shortLatestResponse = makeThreadTimelineResponse({
      rows: shortLatestRows,
      maxSeq,
      completedTurnDisplay: "flat",
      timelinePage: {
        returnedSegmentCount: 2,
        historySnapshot: "snap-short",
        olderCursor: {
          anchorId: `timeline-window:${boundarySeq}`,
          anchorSeq: boundarySeq,
        },
        olderRowsSourceSeqEnd: boundarySeq - 1,
      },
    });
    const olderResponse = makeThreadTimelineResponse({
      rows: olderRows,
      maxSeq,
      completedTurnDisplay: "flat",
      timelinePage: {
        returnedSegmentCount: 10,
        historySnapshot: "snap-short",
        olderCursor: { anchorId: "timeline-window:0", anchorSeq: 1 },
        olderRowsSourceSeqEnd: null,
      },
    });

    let olderFetches = 0;
    const timelineSpy = vi
      .spyOn(sdk.threads, "timeline")
      .mockImplementation(async (args) => {
        if ("beforeAnchorSeq" in args && args.beforeAnchorSeq !== undefined) {
          olderFetches += 1;
          return olderResponse;
        }
        return shortLatestResponse;
      });

    const layout = installTimelineFlowLayout(900);
    const { wrapper: Wrapper } = createQueryClientTestHarness();
    const view = render(
      <MemoryRouter>
        <Wrapper>
          <IntegratedTimeline threadId={threadId} />
        </Wrapper>
      </MemoryRouter>,
    );

    for (let step = 0; step < 15; step += 1) {
      await advanceFrame(layout);
    }

    expect(olderFetches).toBe(1);
    expect(getIntegratedScrollElement()?.scrollHeight).toBeGreaterThan(1_500);
    expect(
      screen.queryByRole("button", { name: "Load older messages" }),
    ).toBeNull();

    view.unmount();
    timelineSpy.mockRestore();
    restoreLayout?.();
    restoreLayout = null;
    cleanup();
    document.body.replaceChildren();

    const mediumThreadId = "thr_integration_medium";
    let medSeq = 1;
    const medOlderRows: TimelineRow[] = [];
    for (let turn = 0; turn < 10; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(mediumThreadId, turn, medSeq, 25);
      medSeq += turnRows.length;
      medOlderRows.push(...turnRows);
    }
    const medBoundary = medSeq;
    const medLatestRows: TimelineRow[] = [];
    for (let turn = 10; turn < 22; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(mediumThreadId, turn, medSeq, 5);
      medSeq += turnRows.length;
      medLatestRows.push(...turnRows);
    }
    const medMaxSeq = medSeq - 1;
    let mediumOlderFetches = 0;
    vi.spyOn(sdk.threads, "timeline").mockImplementation(async (args) => {
      if ("beforeAnchorSeq" in args && args.beforeAnchorSeq !== undefined) {
        mediumOlderFetches += 1;
        return makeThreadTimelineResponse({
          rows: medOlderRows,
          maxSeq: medMaxSeq,
          completedTurnDisplay: "flat",
          timelinePage: {
            returnedSegmentCount: 10,
            historySnapshot: "snap-medium",
            olderCursor: null,
            olderRowsSourceSeqEnd: null,
          },
        });
      }
      return makeThreadTimelineResponse({
        rows: medLatestRows,
        maxSeq: medMaxSeq,
        completedTurnDisplay: "flat",
        timelinePage: {
          returnedSegmentCount: 12,
          historySnapshot: "snap-medium",
          olderCursor: {
            anchorId: `timeline-window:${medBoundary}`,
            anchorSeq: medBoundary,
          },
          olderRowsSourceSeqEnd: medBoundary - 1,
        },
      });
    });

    const mediumLayout = installTimelineFlowLayout(900);
    const { wrapper: MediumWrapper } = createQueryClientTestHarness();
    render(
      <MemoryRouter>
        <MediumWrapper>
          <IntegratedTimeline threadId={mediumThreadId} />
        </MediumWrapper>
      </MemoryRouter>,
    );

    for (let step = 0; step < 15; step += 1) {
      await advanceFrame(mediumLayout);
    }

    expect(mediumOlderFetches).toBe(0);
    expect(getIntegratedScrollElement()?.scrollHeight).toBe(2_416);
    expect(
      screen.queryByRole("button", { name: "Load older messages" }),
    ).toBeNull();
  });

  it("evicts oldest off-screen turns while pinned on live growth and preserves viewport plus runway height", async () => {
    const threadId = "thr_integration_growth";
    const allTurns: TimelineRow[][] = [];
    let seq = 1;
    for (let turn = 0; turn < 14; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 20);
      seq += turnRows.length;
      allTurns.push(turnRows);
    }

    const buildLatest = (upToTurnExclusive: number): ThreadTimelineResponse => {
      const latestStart = Math.max(0, upToTurnExclusive - 2);
      const latestRows = allTurns.slice(latestStart, upToTurnExclusive).flat();
      const olderRows = allTurns.slice(0, latestStart).flat();
      const maxSeq = latestRows.at(-1)!.sourceSeqEnd;
      const boundarySeq = latestRows[0]!.sourceSeqStart;
      return makeThreadTimelineResponse({
        rows: latestRows,
        maxSeq,
        completedTurnDisplay: "flat",
        timelinePage: {
          returnedSegmentCount: upToTurnExclusive - latestStart,
          historySnapshot: `snap-t${upToTurnExclusive}`,
          olderCursor:
            olderRows.length > 0
              ? {
                  anchorId: `timeline-window:${boundarySeq}`,
                  anchorSeq: boundarySeq,
                }
              : null,
          olderRowsSourceSeqEnd: olderRows.length > 0 ? boundarySeq - 1 : null,
        },
      });
    };

    let olderFetches = 0;
    vi.spyOn(sdk.threads, "timeline").mockImplementation(async (args) => {
      if ("beforeAnchorSeq" in args && args.beforeAnchorSeq !== undefined) {
        olderFetches += 1;
        return buildLatest(2);
      }
      return buildLatest(2);
    });

    const layout = installTimelineFlowLayout(900);
    const { queryClient, wrapper: Wrapper } = createQueryClientTestHarness();
    render(
      <MemoryRouter>
        <Wrapper>
          <IntegratedTimeline threadId={threadId} />
        </Wrapper>
      </MemoryRouter>,
    );

    await advanceFrame(layout);

    for (let turn = 2; turn <= 13; turn += 1) {
      await act(async () => {
        queryClient.setQueryData(
          threadTimelineQueryKey(threadId),
          buildLatest(turn),
        );
      });
      await advanceFrame(layout);
    }

    for (let idle = 0; idle < 10; idle += 1) {
      await advanceFrame(layout);
    }

    expect(olderFetches).toBe(0);
    expect(getIntegratedScrollElement()?.scrollHeight).toBeGreaterThanOrEqual(
      1_800,
    );
    expect(
      document.querySelector('[data-timeline-row-id="user-0"]'),
    ).toBeNull();
    expect(
      document.querySelector('[data-timeline-row-id="assistant-12"]'),
    ).not.toBeNull();
  });

  it("evicts excess pages cleanly to a server-valid boundary on return to bottom and resumes scrollback without gaps", async () => {
    const threadId = "thr_integration_multipage";
    const pages: TimelineRow[][] = [];
    let seq = 1;
    for (let page = 0; page < 4; page += 1) {
      const pageRows: TimelineRow[] = [];
      for (let turn = 0; turn < 6; turn += 1) {
        const turnRows = makeFlatWorkTurnRows(
          threadId,
          page * 6 + turn,
          seq,
          8,
        );
        seq += turnRows.length;
        pageRows.push(...turnRows);
      }
      pages.push(pageRows);
    }
    const latestRows: TimelineRow[] = [];
    for (let turn = 24; turn < 26; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 3);
      seq += turnRows.length;
      latestRows.push(...turnRows);
    }
    const maxSeq = seq - 1;
    const cursorForPage = (pageIndex: number) => ({
      anchorId: `page-cursor:${pageIndex}`,
      anchorSeq: pages[pageIndex]![0]!.sourceSeqStart,
    });
    const latestCursor = {
      anchorId: "page-cursor:latest",
      anchorSeq: latestRows[0]!.sourceSeqStart,
    };

    const requestedAnchorIds: string[] = [];
    vi.spyOn(sdk.threads, "timeline").mockImplementation(async (args) => {
      if ("beforeAnchorId" in args && args.beforeAnchorId !== undefined) {
        requestedAnchorIds.push(args.beforeAnchorId);
        const pageIndex =
          args.beforeAnchorId === latestCursor.anchorId
            ? 3
            : Number(args.beforeAnchorId.split(":")[1]) - 1;
        return makeThreadTimelineResponse({
          rows: pages[pageIndex]!,
          maxSeq,
          completedTurnDisplay: "flat",
          timelinePage: {
            returnedSegmentCount: 6,
            historySnapshot: "snap-multipage",
            olderCursor: pageIndex > 0 ? cursorForPage(pageIndex) : null,
            olderRowsSourceSeqEnd: null,
          },
        });
      }
      return makeThreadTimelineResponse({
        rows: latestRows,
        maxSeq,
        completedTurnDisplay: "flat",
        timelinePage: {
          returnedSegmentCount: 2,
          historySnapshot: "snap-multipage",
          olderCursor: latestCursor,
          olderRowsSourceSeqEnd: latestCursor.anchorSeq - 1,
        },
      });
    });

    const layout = installTimelineFlowLayout(900);
    const { wrapper: Wrapper } = createQueryClientTestHarness();
    render(
      <MemoryRouter>
        <Wrapper>
          <IntegratedTimeline threadId={threadId} />
        </Wrapper>
      </MemoryRouter>,
    );

    for (let step = 0; step < 10; step += 1) {
      await advanceFrame(layout);
    }

    expect(requestedAnchorIds).toEqual(["page-cursor:latest"]);
    expect(
      screen.queryByRole("button", { name: "Load older messages" }),
    ).toBeNull();
    const pinnedFilledHeight = getIntegratedScrollElement()?.scrollHeight ?? 0;
    expect(pinnedFilledHeight).toBeGreaterThan(1_350);

    for (let step = 0; step < 6; step += 1) {
      act(() => {
        layout.userScrollTo(0);
      });
      await advanceFrame(layout);
    }

    expect(requestedAnchorIds).toEqual([
      "page-cursor:latest",
      "page-cursor:3",
      "page-cursor:2",
      "page-cursor:1",
    ]);
    const fullHistoryHeight = getIntegratedScrollElement()?.scrollHeight ?? 0;
    expect(fullHistoryHeight).toBeGreaterThan(pinnedFilledHeight + 2_000);

    act(() => {
      layout.userScrollTo(layout.maxScrollTop());
    });
    for (let step = 0; step < 10; step += 1) {
      await advanceFrame(layout);
    }

    expect(requestedAnchorIds).toHaveLength(4);
    expect(document.querySelector("[data-scroll-attached]")).not.toBeNull();
    const trimmedHeight = getIntegratedScrollElement()?.scrollHeight ?? 0;
    expect(trimmedHeight).toBeGreaterThanOrEqual(1_800);
    expect(trimmedHeight).toBeLessThan(fullHistoryHeight);

    act(() => {
      layout.userScrollTo(0);
    });
    for (let step = 0; step < 5; step += 1) {
      await advanceFrame(layout);
    }

    expect(requestedAnchorIds.length).toBeGreaterThan(4);
    expect(requestedAnchorIds[4]).toMatch(/^page-cursor:(1|2)$/);
  });

  it("auto-loads older rows on a tall latest window when scrolled up and releases cleanly upon returning to the bottom", async () => {
    const threadId = "thr_integration_scroll";
    const olderRows: TimelineRow[] = [];
    let seq = 1;
    for (let turn = 0; turn < 11; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 20);
      seq += turnRows.length;
      olderRows.push(...turnRows);
    }
    const boundarySeq = seq;
    const latestRows: TimelineRow[] = [];
    for (let turn = 11; turn < 21; turn += 1) {
      const turnRows = makeFlatWorkTurnRows(threadId, turn, seq, 3);
      seq += turnRows.length;
      latestRows.push(...turnRows);
    }
    const maxSeq = seq - 1;

    const latestResponse = makeThreadTimelineResponse({
      rows: latestRows,
      maxSeq,
      completedTurnDisplay: "flat",
      timelinePage: {
        returnedSegmentCount: 10,
        historySnapshot: "snap-scroll",
        olderCursor: {
          anchorId: `timeline-window:${boundarySeq}`,
          anchorSeq: boundarySeq,
        },
        olderRowsSourceSeqEnd: boundarySeq - 1,
      },
    });
    const olderResponse = makeThreadTimelineResponse({
      rows: olderRows,
      maxSeq,
      completedTurnDisplay: "flat",
      timelinePage: {
        returnedSegmentCount: 11,
        historySnapshot: "snap-scroll",
        olderCursor: null,
        olderRowsSourceSeqEnd: null,
      },
    });

    let olderFetches = 0;
    vi.spyOn(sdk.threads, "timeline").mockImplementation(async (args) => {
      if ("beforeAnchorSeq" in args && args.beforeAnchorSeq !== undefined) {
        olderFetches += 1;
        return olderResponse;
      }
      return latestResponse;
    });

    const layout = installTimelineFlowLayout(900);
    const { wrapper: Wrapper } = createQueryClientTestHarness();
    render(
      <MemoryRouter>
        <Wrapper>
          <IntegratedTimeline threadId={threadId} />
        </Wrapper>
      </MemoryRouter>,
    );

    for (let step = 0; step < 5; step += 1) {
      await advanceFrame(layout);
    }

    const latestScrollHeight = getIntegratedScrollElement()?.scrollHeight ?? 0;
    expect(latestScrollHeight).toBeGreaterThanOrEqual(1_800);
    expect(olderFetches).toBe(0);

    act(() => {
      layout.userScrollTo(100);
    });
    for (let step = 0; step < 5; step += 1) {
      await advanceFrame(layout);
    }

    expect(olderFetches).toBe(1);
    const expandedScrollHeight =
      getIntegratedScrollElement()?.scrollHeight ?? 0;
    expect(expandedScrollHeight).toBeGreaterThan(latestScrollHeight + 1_000);

    act(() => {
      layout.userScrollTo(layout.maxScrollTop());
    });
    for (let step = 0; step < 10; step += 1) {
      await advanceFrame(layout);
    }

    expect(olderFetches).toBe(1);
    expect(getIntegratedScrollElement()?.scrollHeight).toBe(latestScrollHeight);
    expect(document.querySelector("[data-scroll-attached]")).not.toBeNull();
  });
});
