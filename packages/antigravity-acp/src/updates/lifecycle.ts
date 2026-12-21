import type { StepRow } from "../types";

export const LIFECYCLE_STEP_TYPES = new Set<number>([90, 98, 101]);

export function lifecycleUpdate(_stepRow: StepRow): null {
  return null;
}
