import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST } from "@bb/client-core";
import {
  useBottomAnchoredScroll,
  type BottomAnchorContextValue,
} from "@/components/ui/bottom-anchored-scroll-body.js";
import {
  detachedOlderRowsPrefetchMarginPx,
  pinnedOlderRowsLowWaterRunwayPx,
  SCROLLABLE_OVERFLOW_THRESHOLD_PX,
} from "./timeline-scroll-watermarks.js";

interface UseAutoLoadOlderRowsArgs {
  hasOlderTimelineRows: boolean;
  isLoadingOlderTimelineRows: boolean;
  loadedRowsAboveLatestCount?: number;
  onLoadOlderRows: (() => Promise<void> | void) | undefined;
}

interface AutoLoadOlderRows {
  sentinelRef: (node: HTMLElement | null) => void;
  isAutoLoadEnabled: boolean;
  loadOlderRows: () => void;
}

function isScrollContainerOverflowing(scrollElement: HTMLElement): boolean {
  return (
    scrollElement.clientHeight <= 0 ||
    scrollElement.scrollHeight - scrollElement.clientHeight >
      SCROLLABLE_OVERFLOW_THRESHOLD_PX
  );
}

function isPinnedToBottom(
  bottomAnchor: BottomAnchorContextValue | null,
  isAtBottom: boolean,
): bottomAnchor is BottomAnchorContextValue {
  return (
    bottomAnchor !== null &&
    isAtBottom &&
    bottomAnchor.positionKeeper.isAttached()
  );
}

function isSentinelWithinPrefetchRange({
  pinnedToBottom,
  scrollElement,
  sentinel,
}: {
  pinnedToBottom: boolean;
  scrollElement: HTMLElement;
  sentinel: HTMLElement;
}): boolean {
  const scrollRect = scrollElement.getBoundingClientRect();
  if (scrollRect.height <= 0) {
    return false;
  }
  const sentinelRect = sentinel.getBoundingClientRect();
  const margin = pinnedToBottom
    ? pinnedOlderRowsLowWaterRunwayPx(scrollRect.height)
    : detachedOlderRowsPrefetchMarginPx(scrollRect.height);
  return (
    sentinelRect.bottom >= scrollRect.top - margin &&
    sentinelRect.top <= scrollRect.bottom
  );
}

type OlderRowsLoadPhase = "idle" | "loading" | "settled";

async function runOlderRowsLoad(
  onLoadOlderRows: () => Promise<void> | void,
  loadPhaseRef: RefObject<OlderRowsLoadPhase>,
  setAutoLoadFailed: (failed: boolean) => void,
  setSettledLoads: (update: (count: number) => number) => void,
): Promise<void> {
  try {
    await onLoadOlderRows();
  } catch {
    setAutoLoadFailed(true);
  } finally {
    loadPhaseRef.current = "settled";
    setSettledLoads((count) => count + 1);
  }
}

export function useAutoLoadOlderRows({
  hasOlderTimelineRows,
  isLoadingOlderTimelineRows,
  loadedRowsAboveLatestCount = 0,
  onLoadOlderRows,
}: UseAutoLoadOlderRowsArgs): AutoLoadOlderRows {
  const bottomAnchor = useBottomAnchoredScroll();
  const sentinelNodeRef = useRef<HTMLElement | null>(null);
  const loadPhaseRef = useRef<OlderRowsLoadPhase>("idle");
  const [autoLoadFailed, setAutoLoadFailed] = useState(false);
  const [requiresManualLoad, setRequiresManualLoad] = useState(false);
  const [, setSettledLoads] = useState(0);

  const sentinelRef = useCallback((node: HTMLElement | null) => {
    sentinelNodeRef.current = node;
  }, []);

  const isAtBottom = bottomAnchor?.isAtBottom ?? false;
  const isAutoLoadEnabled =
    bottomAnchor !== null &&
    hasOlderTimelineRows &&
    onLoadOlderRows !== undefined &&
    !autoLoadFailed &&
    !requiresManualLoad;

  const startLoad = useCallback(() => {
    if (!onLoadOlderRows) {
      return;
    }
    loadPhaseRef.current = "loading";
    void runOlderRowsLoad(
      onLoadOlderRows,
      loadPhaseRef,
      setAutoLoadFailed,
      setSettledLoads,
    );
  }, [onLoadOlderRows, setSettledLoads]);

  const loadOlderRows = useCallback(() => {
    setAutoLoadFailed(false);
    startLoad();
  }, [startLoad]);

  const liveRef = useRef({
    autoLoadFailed,
    hasOlderTimelineRows,
    isAtBottom,
    isLoadingOlderTimelineRows,
    loadedRowsAboveLatestCount,
    onLoadOlderRows,
    startLoad,
  });
  useLayoutEffect(() => {
    liveRef.current = {
      autoLoadFailed,
      hasOlderTimelineRows,
      isAtBottom,
      isLoadingOlderTimelineRows,
      loadedRowsAboveLatestCount,
      onLoadOlderRows,
      startLoad,
    };
    if (loadPhaseRef.current === "settled") loadPhaseRef.current = "idle";
  });

  const loadIfSentinelInRange = useCallback(() => {
    const live = liveRef.current;
    const scrollElement = bottomAnchor?.getScrollElement() ?? null;
    const pinnedToBottom = isPinnedToBottom(bottomAnchor, live.isAtBottom);
    const pinnedAutoLoadCapped =
      pinnedToBottom &&
      live.loadedRowsAboveLatestCount >= PINNED_AUTO_LOAD_MAX_ROWS_ABOVE_LATEST;
    const needsManualLoad =
      pinnedAutoLoadCapped &&
      live.hasOlderTimelineRows &&
      live.onLoadOlderRows !== undefined &&
      scrollElement !== null &&
      !isScrollContainerOverflowing(scrollElement);
    setRequiresManualLoad(needsManualLoad);
    const canAutoLoad =
      bottomAnchor !== null &&
      live.hasOlderTimelineRows &&
      live.onLoadOlderRows !== undefined &&
      !live.autoLoadFailed &&
      !pinnedAutoLoadCapped;
    if (
      !canAutoLoad ||
      live.isLoadingOlderTimelineRows ||
      loadPhaseRef.current !== "idle"
    ) {
      return;
    }
    const sentinel = sentinelNodeRef.current;
    if (!sentinel?.isConnected || !scrollElement) {
      return;
    }
    if (
      isSentinelWithinPrefetchRange({
        pinnedToBottom,
        scrollElement,
        sentinel,
      })
    ) {
      live.startLoad();
    }
  }, [bottomAnchor]);

  const positionKeeper = bottomAnchor?.positionKeeper ?? null;
  useEffect(() => {
    if (positionKeeper === null) return;
    const scheduled: { timeout: number | null } = { timeout: null };
    const unsubscribe = positionKeeper.subscribePosition(() => {
      if (scheduled.timeout !== null) return;
      scheduled.timeout = window.setTimeout(() => {
        scheduled.timeout = null;
        loadIfSentinelInRange();
      }, 0);
    });
    return () => {
      unsubscribe();
      if (scheduled.timeout !== null) window.clearTimeout(scheduled.timeout);
    };
  }, [loadIfSentinelInRange, positionKeeper]);

  useEffect(() => {
    let timeout: number | null = null;
    const frame = window.requestAnimationFrame(() => {
      timeout = window.setTimeout(loadIfSentinelInRange, 0);
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (timeout !== null) window.clearTimeout(timeout);
    };
  }, [
    hasOlderTimelineRows,
    isAtBottom,
    isAutoLoadEnabled,
    isLoadingOlderTimelineRows,
    loadedRowsAboveLatestCount,
    loadIfSentinelInRange,
    startLoad,
  ]);

  return { sentinelRef, isAutoLoadEnabled, loadOlderRows };
}
