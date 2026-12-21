import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Icon } from "@bb/shared-ui/icon";
import { OverflowFade } from "@bb/shared-ui/overflow-fade";
import { observeSharedResize } from "@bb/shared-ui/lib/shared-resize-observer";
import { cn } from "@bb/shared-ui/lib/utils";

const EDGE_EPSILON_PX = 1;
const DRAG_THRESHOLD_PX = 5;
const DEFAULT_SCROLL_STEP_PX = 120;
const MIN_SCROLL_STEP_PX = 96;
const TAB_EDGE_CLEARANCE_PX = 24;

interface ProviderTabOverflowState {
  hasOverflow: boolean;
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

const INITIAL_OVERFLOW_STATE: ProviderTabOverflowState = {
  hasOverflow: false,
  canScrollLeft: false,
  canScrollRight: false,
};

interface ActiveDragState {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
  active: boolean;
}

export interface ProviderTabStripProps {
  ariaLabel: string;
  scrollLeftLabel: string;
  scrollRightLabel: string;
  activeKey: string;
  itemCount: number;
  children: ReactNode;
}

export function ProviderTabStrip({
  ariaLabel,
  scrollLeftLabel,
  scrollRightLabel,
  activeKey,
  itemCount,
  children,
}: ProviderTabStripProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const leftButtonRef = useRef<HTMLButtonElement>(null);
  const rightButtonRef = useRef<HTMLButtonElement>(null);
  const scrollFrameRef = useRef<number | null>(null);
  const dragRef = useRef<ActiveDragState | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const focusedScrollButtonRef = useRef<"left" | "right" | null>(null);
  const lastRevealedKeyRef = useRef<string | null>(null);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);

  const [overflow, setOverflow] = useState<ProviderTabOverflowState>(
    INITIAL_OVERFLOW_STATE,
  );
  const [isDragging, setIsDragging] = useState(false);

  const readOverflow = useCallback((): ProviderTabOverflowState => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return INITIAL_OVERFLOW_STATE;
    }
    const maxScrollLeft = Math.max(
      0,
      viewport.scrollWidth - viewport.clientWidth,
    );
    if (maxScrollLeft <= EDGE_EPSILON_PX) {
      return INITIAL_OVERFLOW_STATE;
    }
    const { scrollLeft } = viewport;
    return {
      hasOverflow: true,
      canScrollLeft: scrollLeft > EDGE_EPSILON_PX,
      canScrollRight: scrollLeft < maxScrollLeft - EDGE_EPSILON_PX,
    };
  }, []);

  const applyOverflow = useCallback((next: ProviderTabOverflowState) => {
    setOverflow((previous) =>
      previous.hasOverflow === next.hasOverflow &&
      previous.canScrollLeft === next.canScrollLeft &&
      previous.canScrollRight === next.canScrollRight
        ? previous
        : next,
    );
  }, []);

  const measure = useCallback(() => {
    applyOverflow(readOverflow());
  }, [applyOverflow, readOverflow]);

  const revealTab = useCallback(
    (tab: HTMLElement | null) => {
      const viewport = viewportRef.current;
      if (viewport === null || tab === null) {
        return;
      }
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth,
      );
      if (maxScrollLeft <= EDGE_EPSILON_PX) {
        return;
      }
      const edgeClearance = Math.max(
        TAB_EDGE_CLEARANCE_PX,
        leftButtonRef.current?.offsetWidth ?? 0,
        rightButtonRef.current?.offsetWidth ?? 0,
      );
      const tabStart = tab.offsetLeft - edgeClearance;
      const tabEnd = tab.offsetLeft + tab.offsetWidth + edgeClearance;
      if (tabStart < viewport.scrollLeft) {
        viewport.scrollLeft = Math.max(0, tabStart);
      } else if (tabEnd > viewport.scrollLeft + viewport.clientWidth) {
        viewport.scrollLeft = Math.min(
          maxScrollLeft,
          tabEnd - viewport.clientWidth,
        );
      }
      measure();
    },
    [measure],
  );

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return;
    }
    const handleScroll = () => {
      if (scrollFrameRef.current !== null) {
        return;
      }
      scrollFrameRef.current = window.requestAnimationFrame(() => {
        scrollFrameRef.current = null;
        measure();
      });
    };
    viewport.addEventListener("scroll", handleScroll, { passive: true });
    const unobserve = observeSharedResize(
      [viewport, contentRef.current].filter((target) => target !== null),
      { read: readOverflow, write: applyOverflow },
    );
    return () => {
      viewport.removeEventListener("scroll", handleScroll);
      unobserve();
      if (scrollFrameRef.current !== null) {
        window.cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
    };
  }, [applyOverflow, measure, readOverflow]);

  useEffect(() => {
    let cancelled = false;
    void document.fonts?.ready?.then(() => {
      if (!cancelled) {
        measure();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [measure]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return;
    }
    const maxScrollLeft = Math.max(
      0,
      viewport.scrollWidth - viewport.clientWidth,
    );
    if (
      maxScrollLeft > EDGE_EPSILON_PX &&
      !dragRef.current?.active &&
      lastRevealedKeyRef.current !== activeKey
    ) {
      const activeTab = viewport.querySelector<HTMLElement>(
        'button[aria-pressed="true"]',
      );
      revealTab(activeTab);
      lastRevealedKeyRef.current = activeKey;
      return;
    }
    measure();
  }, [activeKey, itemCount, measure, overflow.hasOverflow, revealTab]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const focused = document.activeElement;
    const activeTab =
      viewport?.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]',
      ) ?? null;
    if (!overflow.hasOverflow) {
      if (focusedScrollButtonRef.current !== null) {
        focusedScrollButtonRef.current = null;
        activeTab?.focus();
      }
      return;
    }
    if (!overflow.canScrollLeft && focused === leftButtonRef.current) {
      (overflow.canScrollRight ? rightButtonRef.current : activeTab)?.focus();
      return;
    }
    if (!overflow.canScrollRight && focused === rightButtonRef.current) {
      (overflow.canScrollLeft ? leftButtonRef.current : activeTab)?.focus();
    }
  }, [overflow.canScrollLeft, overflow.canScrollRight, overflow.hasOverflow]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (viewport === null) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.deltaY === 0 ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY)
      ) {
        return;
      }
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth,
      );
      if (maxScrollLeft <= EDGE_EPSILON_PX) {
        return;
      }
      const deltaY =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * viewport.clientWidth
            : event.deltaY;
      const { scrollLeft } = viewport;
      const canScrollInDirection =
        deltaY > 0
          ? scrollLeft < maxScrollLeft - EDGE_EPSILON_PX
          : scrollLeft > EDGE_EPSILON_PX;
      if (!canScrollInDirection) {
        return;
      }
      viewport.scrollLeft = Math.min(
        maxScrollLeft,
        Math.max(0, scrollLeft + deltaY),
      );
      event.preventDefault();
      measure();
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      viewport.removeEventListener("wheel", handleWheel);
    };
  }, [measure]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
    };
  }, []);

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (
        event.button !== 0 ||
        event.pointerType === "touch" ||
        event.pointerType === "pen"
      ) {
        return;
      }
      const viewport = viewportRef.current;
      if (viewport === null) {
        return;
      }
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth,
      );
      if (maxScrollLeft <= EDGE_EPSILON_PX) {
        return;
      }
      dragCleanupRef.current?.();
      const drag: ActiveDragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startScrollLeft: viewport.scrollLeft,
        active: false,
      };
      dragRef.current = drag;

      const ownerWindow = viewport.ownerDocument.defaultView;
      if (ownerWindow === null) {
        return;
      }

      const finish = () => {
        ownerWindow.removeEventListener("pointermove", handleMove);
        ownerWindow.removeEventListener("pointerup", handleEnd);
        ownerWindow.removeEventListener("pointercancel", handleEnd);
        ownerWindow.removeEventListener("blur", finish);
        dragCleanupRef.current = null;
        if (dragRef.current === drag) {
          dragRef.current = null;
        }
        if (drag.active) {
          setIsDragging(false);
          suppressNextClickRef.current = true;
          if (suppressClickTimerRef.current !== null) {
            ownerWindow.clearTimeout(suppressClickTimerRef.current);
          }
          suppressClickTimerRef.current = ownerWindow.setTimeout(() => {
            suppressNextClickRef.current = false;
            suppressClickTimerRef.current = null;
          }, 0);
        }
      };

      const handleMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== drag.pointerId) {
          return;
        }
        if (moveEvent.buttons === 0) {
          finish();
          return;
        }
        const deltaX = moveEvent.clientX - drag.startX;
        if (!drag.active) {
          if (Math.abs(deltaX) < DRAG_THRESHOLD_PX) {
            return;
          }
          drag.active = true;
          setIsDragging(true);
        }
        const liveMaxScrollLeft = Math.max(
          0,
          viewport.scrollWidth - viewport.clientWidth,
        );
        viewport.scrollLeft = Math.min(
          liveMaxScrollLeft,
          Math.max(0, drag.startScrollLeft - deltaX),
        );
        moveEvent.preventDefault();
        measure();
      };

      const handleEnd = (endEvent: PointerEvent) => {
        if (endEvent.pointerId !== drag.pointerId) {
          return;
        }
        finish();
      };

      dragCleanupRef.current = () => {
        ownerWindow.removeEventListener("pointermove", handleMove);
        ownerWindow.removeEventListener("pointerup", handleEnd);
        ownerWindow.removeEventListener("pointercancel", handleEnd);
        ownerWindow.removeEventListener("blur", finish);
        dragRef.current = null;
        setIsDragging(false);
      };

      ownerWindow.addEventListener("pointermove", handleMove);
      ownerWindow.addEventListener("pointerup", handleEnd);
      ownerWindow.addEventListener("pointercancel", handleEnd);
      ownerWindow.addEventListener("blur", finish);
    },
    [measure],
  );

  const handleClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      if (!suppressNextClickRef.current) {
        return;
      }
      suppressNextClickRef.current = false;
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
        suppressClickTimerRef.current = null;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    [],
  );

  const scrollByStep = useCallback(
    (direction: -1 | 1) => {
      const viewport = viewportRef.current;
      if (viewport === null) {
        return;
      }
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth,
      );
      if (maxScrollLeft <= EDGE_EPSILON_PX) {
        return;
      }
      const step =
        viewport.clientWidth > 0
          ? Math.max(MIN_SCROLL_STEP_PX, Math.round(viewport.clientWidth * 0.5))
          : DEFAULT_SCROLL_STEP_PX;
      if (typeof viewport.scrollBy === "function") {
        viewport.scrollBy({
          left: direction * step,
          behavior: "smooth",
        });
      } else {
        viewport.scrollLeft = Math.min(
          maxScrollLeft,
          Math.max(0, viewport.scrollLeft + direction * step),
        );
        measure();
      }
    },
    [measure],
  );

  return (
    <div className="relative min-w-0 shrink-0 border-b border-border bg-background">
      <OverflowFade
        placement="left"
        tone="background"
        className={cn(
          "z-10 transition-opacity",
          overflow.canScrollLeft ? "opacity-100" : "opacity-0",
        )}
      />
      <OverflowFade
        placement="right"
        tone="background"
        className={cn(
          "z-10 transition-opacity",
          overflow.canScrollRight ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        ref={viewportRef}
        role="group"
        aria-label={ariaLabel}
        onMouseDown={(event) => {
          if (event.button === 0) {
            event.preventDefault();
          }
        }}
        onPointerDown={handlePointerDown}
        onClickCapture={handleClickCapture}
        onDragStart={(event) => event.preventDefault()}
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) {
            revealTab(event.target.closest("button") ?? event.target);
          }
        }}
        className={cn(
          "no-scrollbar relative min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain",
          isDragging && "cursor-grabbing select-none",
        )}
      >
        <div
          ref={contentRef}
          data-provider-tab-content=""
          className={cn(
            "flex w-max items-center gap-0.5 px-2.5 pt-1",
            isDragging && "pointer-events-none",
          )}
        >
          {children}
        </div>
      </div>
      {overflow.hasOverflow ? (
        <>
          <button
            ref={leftButtonRef}
            type="button"
            aria-label={scrollLeftLabel}
            aria-hidden={!overflow.canScrollLeft}
            tabIndex={overflow.canScrollLeft ? 0 : -1}
            onFocus={() => {
              focusedScrollButtonRef.current = "left";
            }}
            onBlur={() => {
              if (focusedScrollButtonRef.current === "left") {
                focusedScrollButtonRef.current = null;
              }
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => scrollByStep(-1)}
            className={cn(
              "absolute inset-y-0 left-0 z-20 flex w-6 items-center justify-center bg-gradient-to-r from-background via-background/95 to-transparent pt-1 text-muted-foreground transition-opacity hover:text-foreground focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring max-md:pointer-coarse:w-8",
              overflow.canScrollLeft
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0",
            )}
          >
            <Icon name="ChevronLeft" className="size-3.5" />
          </button>
          <button
            ref={rightButtonRef}
            type="button"
            aria-label={scrollRightLabel}
            aria-hidden={!overflow.canScrollRight}
            tabIndex={overflow.canScrollRight ? 0 : -1}
            onFocus={() => {
              focusedScrollButtonRef.current = "right";
            }}
            onBlur={() => {
              if (focusedScrollButtonRef.current === "right") {
                focusedScrollButtonRef.current = null;
              }
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => scrollByStep(1)}
            className={cn(
              "absolute inset-y-0 right-0 z-20 flex w-6 items-center justify-center bg-gradient-to-l from-background via-background/95 to-transparent pt-1 text-muted-foreground transition-opacity hover:text-foreground focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring max-md:pointer-coarse:w-8",
              overflow.canScrollRight
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0",
            )}
          >
            <Icon name="ChevronRight" className="size-3.5" />
          </button>
        </>
      ) : null}
    </div>
  );
}
