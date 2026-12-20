import { toString as cronstrueToString } from "cronstrue";
import type { AutomationTrigger } from "../src/rpc-types";
import { automationsI18n, experimental_getLocale } from "../i18n.js";

export const PERSONAL_PROJECT_ID = "proj_personal";

const SCHEDULE_RUN_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

interface FormatScheduleStatusLabelArgs {
  enabled: boolean;
  nextRunAt: number | null;
  trigger?: AutomationTrigger;
  runCount?: number;
  lastRunStatus?: "running" | "succeeded" | "failed" | "skipped" | null;
  now?: number;
}

interface OverviewScheduleMetadata {
  isNextRun: boolean;
  text: string;
}

export type AutomationStatusFilter = "active" | "paused";

interface OneShotLifecycleArgs {
  enabled: boolean;
  trigger: AutomationTrigger;
  runCount: number;
  lastRunStatus: "running" | "succeeded" | "failed" | "skipped" | null;
  now?: number;
}

type OneShotLifecycle =
  | "scheduled"
  | "paused"
  | "expired"
  | "running"
  | "completed"
  | "failed"
  | "skipped";

const DAY_ABBREVIATION: Record<string, string> = {
  Sunday: "Sun",
  Monday: "Mon",
  Tuesday: "Tue",
  Wednesday: "Wed",
  Thursday: "Thu",
  Friday: "Fri",
  Saturday: "Sat",
};

function formatCronCadence(cron: string): string {
  let text: string;
  try {
    text = cronstrueToString(cron, { verbose: false });
  } catch {
    return automationsI18n.tFor(experimental_getLocale(), "customSchedule");
  }
  return text
    .replace(/^At /, "")
    .replace(
      /\b0?(\d{1,2}):(\d{2})\s*(AM|PM)\b/g,
      (_all, hour, minute, meridiem) =>
        minute === "00" ? `${hour}${meridiem}` : `${hour}:${minute}${meridiem}`,
    )
    .replace(
      /\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/g,
      (day) => DAY_ABBREVIATION[day] ?? day,
    )
    .replace(
      /\bbetween (\d{1,2}(?::\d{2})?[AP]M) and (\d{1,2}(?::\d{2})?[AP]M)\b/g,
      "$1-$2",
    )
    .replace(/ through /g, "-")
    .replace(/,? only on /g, " ")
    .replace(/,? and /g, ", ")
    .replace(/\bminutes?\b/g, "min")
    .replace(/\bseconds?\b/g, "sec")
    .replace(/([AP]M),(?!\s+\d{1,2}(?::\d{2})?[AP]M\b)\s+/g, "$1 ")
    .trim();
}

export function formatAutomationTrigger(trigger: AutomationTrigger): string {
  if (trigger.triggerType === "once") {
    return automationsI18n.tFor(experimental_getLocale(), "oneTime");
  }
  return formatCronCadence(trigger.cron);
}

export function getOneShotLifecycle({
  enabled,
  trigger,
  runCount,
  lastRunStatus,
  now = Date.now(),
}: OneShotLifecycleArgs): OneShotLifecycle | null {
  if (trigger.triggerType !== "once") return null;
  if (enabled) return "scheduled";
  if (runCount > 0) {
    if (lastRunStatus === "running") return "running";
    if (lastRunStatus === "failed") return "failed";
    if (lastRunStatus === "skipped") return "skipped";
    return "completed";
  }
  return trigger.runAt <= now ? "expired" : "paused";
}

export function oneShotLifecycleAllowsToggle(
  lifecycle: OneShotLifecycle | null,
): boolean {
  return (
    lifecycle === null || lifecycle === "scheduled" || lifecycle === "paused"
  );
}

export function formatScheduleRunTime(timestamp: number): string {
  const locale = experimental_getLocale();
  return new Intl.DateTimeFormat(
    locale === "en" ? undefined : locale,
    SCHEDULE_RUN_DATE_OPTIONS,
  ).format(new Date(timestamp));
}

type ScheduleStatusResolution =
  | {
      kind:
        | "running"
        | "failed"
        | "skipped"
        | "completed"
        | "expired"
        | "paused"
        | "not-scheduled";
    }
  | { kind: "next"; nextRunAt: number };

function resolveScheduleStatus({
  enabled,
  nextRunAt,
  trigger,
  runCount = 0,
  lastRunStatus = null,
  now = Date.now(),
}: FormatScheduleStatusLabelArgs): ScheduleStatusResolution {
  if (trigger !== undefined) {
    const oneShotLifecycle = getOneShotLifecycle({
      enabled,
      trigger,
      runCount,
      lastRunStatus,
      now,
    });
    if (oneShotLifecycle === "running") return { kind: "running" };
    if (oneShotLifecycle === "failed") return { kind: "failed" };
    if (oneShotLifecycle === "skipped") return { kind: "skipped" };
    if (oneShotLifecycle === "completed") return { kind: "completed" };
    if (oneShotLifecycle === "expired") return { kind: "expired" };
  }
  if (!enabled) {
    return { kind: "paused" };
  }
  if (nextRunAt === null) {
    return { kind: "not-scheduled" };
  }
  return { kind: "next", nextRunAt };
}

function formatResolvedScheduleStatus(
  resolution: ScheduleStatusResolution,
): string {
  const locale = experimental_getLocale();
  switch (resolution.kind) {
    case "running":
      return automationsI18n.tFor(locale, "running");
    case "failed":
      return automationsI18n.tFor(locale, "failed");
    case "skipped":
      return automationsI18n.tFor(locale, "skipped");
    case "completed":
      return automationsI18n.tFor(locale, "completed");
    case "expired":
      return automationsI18n.tFor(locale, "expiredReschedule");
    case "paused":
      return automationsI18n.tFor(locale, "paused");
    case "not-scheduled":
      return automationsI18n.tFor(locale, "notScheduled");
    case "next":
      return automationsI18n.tFor(locale, "nextRunPrefix", {
        time: formatScheduleRunTime(resolution.nextRunAt),
      });
  }
}

export function formatScheduleStatusLabel(
  args: FormatScheduleStatusLabelArgs,
): string {
  return formatResolvedScheduleStatus(resolveScheduleStatus(args));
}

export function formatOverviewScheduleMetadata(
  args: FormatScheduleStatusLabelArgs,
): OverviewScheduleMetadata | null {
  const resolution = resolveScheduleStatus(args);
  if (
    resolution.kind === "failed" ||
    resolution.kind === "paused" ||
    resolution.kind === "completed" ||
    resolution.kind === "expired"
  ) {
    return null;
  }
  if (resolution.kind === "next") {
    return {
      isNextRun: true,
      text: formatScheduleRunTime(resolution.nextRunAt),
    };
  }
  return { isNextRun: false, text: formatResolvedScheduleStatus(resolution) };
}

export function formatDetailScheduleStatusMetadata(
  args: FormatScheduleStatusLabelArgs,
): OverviewScheduleMetadata | null {
  const resolution = resolveScheduleStatus(args);
  if (resolution.kind === "paused" || resolution.kind === "completed") {
    return null;
  }
  if (resolution.kind === "next") {
    return {
      isNextRun: true,
      text: formatScheduleRunTime(resolution.nextRunAt),
    };
  }
  return { isNextRun: false, text: formatResolvedScheduleStatus(resolution) };
}

export function formatDetailScheduleStatusLabel(
  args: FormatScheduleStatusLabelArgs,
): string | null {
  const resolution = resolveScheduleStatus(args);
  return resolution.kind === "paused" || resolution.kind === "completed"
    ? null
    : formatResolvedScheduleStatus(resolution);
}

export function matchesAutomationStatusFilters(
  automation: FormatScheduleStatusLabelArgs,
  filters: readonly AutomationStatusFilter[],
): boolean {
  if (filters.length === 0) return true;
  if (automation.enabled) return filters.includes("active");
  if (automation.trigger?.triggerType !== "once") {
    return filters.includes("paused");
  }
  const lifecycle = getOneShotLifecycle({
    enabled: automation.enabled,
    trigger: automation.trigger,
    runCount: automation.runCount ?? 0,
    lastRunStatus: automation.lastRunStatus ?? null,
    now: automation.now,
  });
  if (lifecycle === "running") return filters.includes("active");
  if (lifecycle === "paused" || lifecycle === "completed") {
    return filters.includes("paused");
  }
  return false;
}
