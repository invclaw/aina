import { useRef, useState, type ReactNode, type Ref } from "react";
import { useComposedRefs } from "@radix-ui/react-compose-refs";
import {
  useIsSidebarFramed,
  useIsSidebarShowing,
  useSidebarKeepsCollapsedRail,
} from "@/components/ui/sidebar.js";
import {
  COARSE_POINTER_HEADER_ICON_BUTTON_CLASS,
  COARSE_POINTER_HEADER_REDUCED_GLYPH_ICON_BUTTON_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import {
  CHROME_ROW_CLASS,
  CHROME_ROW_HEIGHT_CLASS,
  getBbDesktopInfo,
  MACOS_CHROME_CONTROL_AXIS_CLASS,
  MACOS_TITLE_BAR_BAND_CLASS,
  MACOS_TITLE_BAR_COLLAPSED_SIDEBAR_RESERVE_CLASS,
  MACOS_TITLE_BAR_CONTROL_AXIS_CLASS,
  MACOS_TITLE_BAR_CONTROL_SIZE_CLASS,
  MACOS_TITLE_BAR_ROW_CLASS,
  MACOS_WINDOW_DRAG_CLASS,
  MACOS_WINDOW_NO_DRAG_CLASS,
  shouldReserveMacosTrafficLights,
  shouldUseMacosDesktopChrome,
} from "@/lib/bb-desktop";
import { useDesktopWindowState } from "@/hooks/useDesktopWindowState";
import { cn } from "@bb/shared-ui/lib/utils";
import { scrollPageToTop } from "@/lib/page-scroll-to-top";
import { resolveWindowTopLeftReserveClassName } from "./windowTopLeftReserve";

export const HEADER_ICON_BUTTON_CLASS = COARSE_POINTER_HEADER_ICON_BUTTON_CLASS;

export const HEADER_PANE_ACTION_ICON_BUTTON_CLASS =
  COARSE_POINTER_HEADER_REDUCED_GLYPH_ICON_BUTTON_CLASS;

export const HEADER_SEAM_CLASS = "border-b border-border-seam-vertical/60";

export const APP_PAGE_HEADER_SURFACE_CLASS = "bg-surface-scrim";

export const FLOATING_HEADER_GLASS_PILL_CLASS =
  "rounded-full border border-border/50 bg-background/80 shadow-sm backdrop-blur-md transition-colors hover:bg-background/95 supports-[backdrop-filter]:bg-background/68";

export const FLOATING_HEADER_GLASS_ICON_BUTTON_CLASS = cn(
  HEADER_ICON_BUTTON_CLASS,
  "rounded-full border border-border/50 bg-background/80 shadow-sm backdrop-blur-md transition-colors hover:bg-background/95 supports-[backdrop-filter]:bg-background/68",
);

interface AppPageHeaderProps {
  center?: ReactNode;
  actions?: ReactNode;
  className?: string;
  headerRef?: Ref<HTMLElement>;
  isWindowDragRegion?: boolean;
  ownsWindowTopLeft?: boolean;
  variant?: "bar" | "floating";
}

export function AppPageHeader({
  center,
  actions,
  className,
  headerRef,
  isWindowDragRegion = true,
  ownsWindowTopLeft = true,
  variant = "bar",
}: AppPageHeaderProps) {
  const isFloating = variant === "floating";
  const isSidebarShowing = useIsSidebarShowing();
  const sidebarKeepsCollapsedRail = useSidebarKeepsCollapsedRail();
  const isCompactViewport = useIsCompactViewport();
  const isInTitleBar = useIsSidebarFramed() && isWindowDragRegion;
  const localHeaderRef = useRef<HTMLElement>(null);
  const composedHeaderRef = useComposedRefs(headerRef, localHeaderRef);
  const handleScrollToTop = () => {
    if (localHeaderRef.current) scrollPageToTop(localHeaderRef.current);
  };
  const [desktopInfo] = useState(getBbDesktopInfo);
  const desktopWindowState = useDesktopWindowState();
  const usesDesktopChrome = shouldUseMacosDesktopChrome(desktopInfo);
  const reserveMacosTrafficLights = shouldReserveMacosTrafficLights({
    desktopInfo,
    windowState: desktopWindowState,
  });
  const windowTopLeftReserveClassName =
    isInTitleBar &&
    ownsWindowTopLeft &&
    (isCompactViewport || !isSidebarShowing)
      ? MACOS_TITLE_BAR_COLLAPSED_SIDEBAR_RESERVE_CLASS
      : resolveWindowTopLeftReserveClassName({
          isCompactViewport,
          isSidebarShowing,
          ownsWindowTopLeft,
          reserveMacosTrafficLights,
          sidebarKeepsCollapsedRail,
        });
  return (
    <header
      ref={composedHeaderRef}
      data-header-variant={variant}
      onClick={
        isCompactViewport && !isFloating
          ? (event) => {
              if (
                event.defaultPrevented ||
                !(event.target instanceof Element) ||
                !event.currentTarget.contains(event.target) ||
                event.target.closest(
                  'button, a, input, textarea, select, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"])',
                )
              ) {
                return;
              }
              handleScrollToTop();
            }
          : undefined
      }
      className={cn(
        isFloating
          ? [
              "pointer-events-none absolute inset-x-0 top-0 z-30",
              isInTitleBar
                ? [
                    MACOS_TITLE_BAR_BAND_CLASS,
                    MACOS_TITLE_BAR_CONTROL_AXIS_CLASS,
                  ]
                : CHROME_ROW_HEIGHT_CLASS,
            ]
          : isInTitleBar
            ? [MACOS_TITLE_BAR_BAND_CLASS, MACOS_TITLE_BAR_CONTROL_AXIS_CLASS]
            : [
                CHROME_ROW_HEIGHT_CLASS,
                HEADER_SEAM_CLASS,
                APP_PAGE_HEADER_SURFACE_CLASS,
              ],
        "@container/page-header select-none px-3 md:px-4",
        !isFloating && "relative shrink-0",
        usesDesktopChrome && isWindowDragRegion && MACOS_WINDOW_DRAG_CLASS,
        className,
      )}
    >
      {isFloating ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-background/92 via-background/58 to-transparent"
        />
      ) : null}
      {isCompactViewport && !isFloating ? (
        <button
          type="button"
          aria-label="Scroll to top"
          className="absolute inset-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          onClick={handleScrollToTop}
        />
      ) : null}
      {isFloating && center ? (
        <div
          data-testid="app-page-header-floating-center"
          className="pointer-events-none absolute inset-x-0 top-1.5 z-20 flex justify-center px-14 md:px-16"
        >
          <div className="pointer-events-auto flex min-w-0 max-w-full items-center justify-center">
            {center}
          </div>
        </div>
      ) : null}
      <div
        data-testid="app-page-header-content-row"
        className={cn(
          CHROME_ROW_CLASS,
          isInTitleBar && MACOS_TITLE_BAR_ROW_CLASS,
          isFloating
            ? "pointer-events-none relative z-10 flex items-center justify-end gap-2"
            : "relative z-10 gap-1 md:gap-2",
          !isFloating && isCompactViewport && "pointer-events-none",
          usesDesktopChrome && [
            MACOS_CHROME_CONTROL_AXIS_CLASS,
            MACOS_TITLE_BAR_CONTROL_SIZE_CLASS,
          ],
          !isFloating && [
            "transition-[padding] duration-200 ease-linear",
            windowTopLeftReserveClassName,
          ],
        )}
      >
        {isFloating ? (
          <div
            className={cn(
              "pointer-events-auto flex shrink-0 items-center justify-end gap-1",
              usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS,
            )}
          >
            {actions}
          </div>
        ) : (
          <>
            {center ? (
              <div className="flex min-w-0 flex-1 items-center">
                <div className="pointer-events-auto flex min-w-0 max-w-full items-center gap-2">
                  {center}
                </div>
              </div>
            ) : (
              <div className="min-w-0 flex-1" />
            )}
            {actions ? (
              <div
                className={cn(
                  "pointer-events-auto flex shrink-0 items-center gap-1",
                  usesDesktopChrome && MACOS_WINDOW_NO_DRAG_CLASS,
                )}
              >
                {actions}
              </div>
            ) : null}
          </>
        )}
      </div>
    </header>
  );
}
