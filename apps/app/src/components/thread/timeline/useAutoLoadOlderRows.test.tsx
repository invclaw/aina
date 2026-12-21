// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { BottomAnchorContext } from "@/components/ui/bottom-anchored-scroll-body.js";
import type { BottomAnchorContextValue } from "@/components/ui/bottom-anchored-scroll-body.js";
import { PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST } from "@bb/client-core";
import { useAutoLoadOlderRows } from "./useAutoLoadOlderRows.js";
import { ScrollPositionKeeper } from "@/components/ui/scroll-position-keeper";

function createBottomAnchor(
  scrollElement: HTMLElement = document.createElement("div"),
  options: { initiallyAttached?: boolean; isAtBottom?: boolean } = {},
): BottomAnchorContextValue {
  const { initiallyAttached = false, isAtBottom = false } = options;
  const positionKeeper = new ScrollPositionKeeper({
    bottomThresholdPx: 4,
    deferWritesWhileScrolling: false,
    getContentElement: () => null,
    getFloorElement: () => null,
    getFooterElement: () => null,
    getScrollElement: () => scrollElement,
    getTopLevelRows: () => [],
    initiallyAttached,
  });
  return {
    getScrollElement: () => scrollElement,
    isAtBottom,
    scrollToBottom: vi.fn(),
    scrollElementIntoView: vi.fn(),
    positionKeeper,
    holdContentPosition: vi.fn(),
  };
}

function notifyPosition(anchor: BottomAnchorContextValue): void {
  act(() => {
    anchor.positionKeeper.reconcile();
    vi.runOnlyPendingTimers();
  });
}

function paint(): void {
  act(() => {
    vi.advanceTimersToNextFrame();
    vi.runOnlyPendingTimers();
  });
}

function mockElementRect(
  element: HTMLElement,
  { bottom, top }: { bottom: number; top: number },
): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    bottom,
    height: bottom - top,
    left: 0,
    right: 100,
    top,
    width: 100,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
}

function renderAutoLoad(args: {
  anchor: BottomAnchorContextValue | null;
  loadedRowsAboveLatestCount?: number;
  onLoadOlderRows: () => Promise<void> | void;
}) {
  const anchor = args.anchor;
  function AnchorWrapper({ children }: { children: ReactNode }) {
    const [isAtBottom, setIsAtBottom] = useState(
      () => anchor?.isAtBottom ?? false,
    );
    useLayoutEffect(() => {
      if (anchor === null) return;
      return anchor.positionKeeper.subscribe(() => {
        setIsAtBottom(anchor.positionKeeper.isAttached());
      });
    }, []);
    const value = useMemo(
      () => (anchor === null ? null : { ...anchor, isAtBottom }),
      [isAtBottom],
    );
    return value === null ? (
      <>{children}</>
    ) : (
      <BottomAnchorContext.Provider value={value}>
        {children}
      </BottomAnchorContext.Provider>
    );
  }
  const result = renderHook(
    ({ isLoading }: { isLoading: boolean }) =>
      useAutoLoadOlderRows({
        hasOlderTimelineRows: true,
        isLoadingOlderTimelineRows: isLoading,
        loadedRowsAboveLatestCount: args.loadedRowsAboveLatestCount ?? 0,
        onLoadOlderRows: args.onLoadOlderRows,
      }),
    {
      initialProps: { isLoading: false },
      wrapper: AnchorWrapper,
    },
  );
  const sentinel = document.createElement("div");
  document.body.append(sentinel);
  mockElementRect(sentinel, { top: -2_000, bottom: -1_980 });
  act(() => {
    result.result.current.sentinelRef(sentinel);
  });
  return { ...result, sentinel };
}

function scrollElementAt(top: number, bottom: number): HTMLElement {
  const scrollElement = document.createElement("div");
  mockElementRect(scrollElement, { top, bottom });
  return scrollElement;
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
  });
});

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useAutoLoadOlderRows", () => {
  it("loads the next page when a position update brings the top of the window into range", () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { result, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    expect(result.current.isAutoLoadEnabled).toBe(true);
    expect(onLoadOlderRows).not.toHaveBeenCalled();

    mockElementRect(sentinel, { top: -400, bottom: -380 });
    notifyPosition(anchor);

    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("starts the next page three viewport heights before the reader reaches the top", () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(0, 800));
    const { sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    mockElementRect(sentinel, { top: -2_520, bottom: -2_500 });
    notifyPosition(anchor);
    expect(onLoadOlderRows).not.toHaveBeenCalled();

    mockElementRect(sentinel, { top: -2_320, bottom: -2_300 });
    notifyPosition(anchor);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("stays manual with no bottom anchor to keep the reading position", () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const { result } = renderAutoLoad({ anchor: null, onLoadOlderRows });

    expect(result.current.isAutoLoadEnabled).toBe(false);
    expect(onLoadOlderRows).not.toHaveBeenCalled();

    act(() => {
      result.current.loadOlderRows();
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("keeps loading while the sentinel stays in range after a page settles", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { rerender, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    mockElementRect(sentinel, { top: 100, bottom: 120 });
    notifyPosition(anchor);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ isLoading: true });
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ isLoading: false });
    });
    paint();
    expect(onLoadOlderRows).toHaveBeenCalledTimes(2);
  });

  it("checks the sentinel after the frame reconciles a prepended page, not inside its commit", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { rerender, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    mockElementRect(sentinel, { top: 100, bottom: 120 });
    notifyPosition(anchor);
    await act(async () => {
      rerender({ isLoading: true });
    });
    await act(async () => {
      rerender({ isLoading: false });
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
    mockElementRect(sentinel, { top: -3_800, bottom: -3_780 });
    paint();

    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("does not load again when a prepend moves the sentinel out of range", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { rerender, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    mockElementRect(sentinel, { top: 100, bottom: 120 });
    notifyPosition(anchor);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ isLoading: true });
    });
    mockElementRect(sentinel, { top: -3_800, bottom: -3_780 });
    await act(async () => {
      rerender({ isLoading: false });
    });
    notifyPosition(anchor);

    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("loads when the reader later scrolls back to the top after a prepend moved the sentinel away", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const anchor = createBottomAnchor(scrollElementAt(48, 900));
    const { rerender, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });

    mockElementRect(sentinel, { top: -540, bottom: -512 });
    notifyPosition(anchor);
    await act(async () => {
      rerender({ isLoading: true });
    });
    mockElementRect(sentinel, { top: -3_790, bottom: -3_762 });
    await act(async () => {
      rerender({ isLoading: false });
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    for (const top of [-2_400, -1_200, -564, 64]) {
      mockElementRect(sentinel, { top, bottom: top + 28 });
      notifyPosition(anchor);
    }

    expect(onLoadOlderRows).toHaveBeenCalledTimes(2);
  });

  it("stops auto-loading after a failure instead of retrying in a loop", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.reject(new Error("boom")));
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { result, rerender, sentinel } = renderAutoLoad({
      anchor,
      onLoadOlderRows,
    });

    mockElementRect(sentinel, { top: 100, bottom: 120 });
    notifyPosition(anchor);
    await act(async () => {});
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
    expect(result.current.isAutoLoadEnabled).toBe(false);

    await act(async () => {
      rerender({ isLoading: false });
    });
    notifyPosition(anchor);
    await act(async () => {});
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      result.current.loadOlderRows();
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(2);
  });

  it("does not retry every frame when a load settles without loading a page", async () => {
    const onLoadOlderRows = vi.fn(() => undefined);
    const anchor = createBottomAnchor(scrollElementAt(0, 500));
    const { sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });
    paint();

    mockElementRect(sentinel, { top: 100, bottom: 120 });
    notifyPosition(anchor);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    for (let frame = 0; frame < 5; frame += 1) {
      await act(async () => {});
      paint();
    }
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("does not auto-load while pinned with at least half a viewport of runway until the reader scrolls up", () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const scrollElement = scrollElementAt(0, 500);
    let scrollTopValue = 700;
    Object.defineProperty(scrollElement, "clientHeight", {
      configurable: true,
      value: 500,
    });
    Object.defineProperty(scrollElement, "scrollHeight", {
      configurable: true,
      value: 1_200,
    });
    Object.defineProperty(scrollElement, "scrollTop", {
      configurable: true,
      get: () => scrollTopValue,
      set: (value: number) => {
        scrollTopValue = value;
      },
    });
    const anchor = createBottomAnchor(scrollElement, {
      initiallyAttached: true,
      isAtBottom: true,
    });
    const disconnect = anchor.positionKeeper.connect(scrollElement);
    try {
      const { result, sentinel } = renderAutoLoad({ anchor, onLoadOlderRows });
      mockElementRect(sentinel, { top: -400, bottom: -380 });
      paint();

      expect(result.current.isAutoLoadEnabled).toBe(true);
      expect(onLoadOlderRows).not.toHaveBeenCalled();

      act(() => {
        scrollElement.dispatchEvent(new WheelEvent("wheel", { deltaY: -400 }));
        scrollTopValue = 300;
        scrollElement.dispatchEvent(new Event("scroll"));
        vi.runOnlyPendingTimers();
      });
      paint();

      expect(anchor.positionKeeper.isAttached()).toBe(false);
      expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
    } finally {
      disconnect();
    }
  });

  it("seamlessly auto-loads when pinned without runway and stops once runway exceeds half a viewport", async () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const scrollElement = scrollElementAt(0, 900);
    Object.defineProperty(scrollElement, "clientHeight", {
      configurable: true,
      value: 900,
    });
    Object.defineProperty(scrollElement, "scrollHeight", {
      configurable: true,
      value: 900,
    });
    const anchor = createBottomAnchor(scrollElement, {
      initiallyAttached: true,
      isAtBottom: true,
    });
    const { rerender, result, sentinel } = renderAutoLoad({
      anchor,
      onLoadOlderRows,
    });
    mockElementRect(sentinel, { top: 10, bottom: 30 });
    paint();

    expect(result.current.isAutoLoadEnabled).toBe(true);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender({ isLoading: true });
    });
    Object.defineProperty(scrollElement, "scrollHeight", {
      configurable: true,
      value: 1_500,
    });
    mockElementRect(sentinel, { top: -480, bottom: -460 });
    await act(async () => {
      rerender({ isLoading: false });
    });
    paint();

    expect(result.current.isAutoLoadEnabled).toBe(true);
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });

  it("pauses pinned auto-load and offers manual fallback only after reaching the pinned row cap without overflow", () => {
    const onLoadOlderRows = vi.fn(() => Promise.resolve());
    const scrollElement = scrollElementAt(0, 900);
    Object.defineProperty(scrollElement, "clientHeight", {
      configurable: true,
      value: 900,
    });
    Object.defineProperty(scrollElement, "scrollHeight", {
      configurable: true,
      value: 900,
    });
    const anchor = createBottomAnchor(scrollElement, {
      initiallyAttached: true,
      isAtBottom: true,
    });
    const { result, sentinel } = renderAutoLoad({
      anchor,
      loadedRowsAboveLatestCount: PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST,
      onLoadOlderRows,
    });
    mockElementRect(sentinel, { top: 10, bottom: 30 });
    paint();

    expect(result.current.isAutoLoadEnabled).toBe(false);
    expect(onLoadOlderRows).not.toHaveBeenCalled();

    act(() => {
      result.current.loadOlderRows();
    });
    expect(onLoadOlderRows).toHaveBeenCalledTimes(1);
  });
});
