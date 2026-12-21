export const DETACHED_OLDER_ROWS_PREFETCH_MARGIN_PX = 600;
export const DETACHED_OLDER_ROWS_PREFETCH_SCREENS = 3;
export const PINNED_OLDER_ROWS_LOW_WATER_RUNWAY_SCREENS = 0.5;
export const PINNED_OLDER_ROWS_KEEP_RUNWAY_SCREENS = 1;
export const PINNED_OLDER_ROWS_MIN_HYSTERESIS_PX = 300;
export const SCROLLABLE_OVERFLOW_THRESHOLD_PX = 4;
export const MIN_UNMEASURED_TIMELINE_ROW_HEIGHT_PX = 20;

export interface ReleaseRowsAboveLatestWindowOptions {
  expectedFirstRowId?: string | null;
  preserveFromRowId?: string | null;
}

export function detachedOlderRowsPrefetchMarginPx(
  viewportHeight: number,
): number {
  return Math.max(
    DETACHED_OLDER_ROWS_PREFETCH_MARGIN_PX,
    viewportHeight * DETACHED_OLDER_ROWS_PREFETCH_SCREENS,
  );
}

export function pinnedOlderRowsLowWaterRunwayPx(
  viewportHeight: number,
): number {
  return viewportHeight * PINNED_OLDER_ROWS_LOW_WATER_RUNWAY_SCREENS;
}

export function pinnedReleaseKeepHeightPx(viewportHeight: number): number {
  return (
    viewportHeight +
    Math.max(
      viewportHeight * PINNED_OLDER_ROWS_KEEP_RUNWAY_SCREENS,
      pinnedOlderRowsLowWaterRunwayPx(viewportHeight) +
        PINNED_OLDER_ROWS_MIN_HYSTERESIS_PX,
    )
  );
}
