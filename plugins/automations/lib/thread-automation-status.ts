import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type {
  AutomationThreadRelation,
  ThreadAutomationEntry,
} from "../src/rpc-types";

export type AutomationThreadStatus =
  | "needs-attention"
  | "failed"
  | "running"
  | "triggered"
  | "scheduled"
  | "inactive";

export const AUTOMATION_THREAD_STATUS_PRIORITY: Record<
  AutomationThreadStatus,
  number
> = {
  "needs-attention": 5,
  failed: 4,
  running: 3,
  triggered: 2,
  scheduled: 1,
  inactive: 0,
};

export type ThreadAttentionContext = Pick<
  PluginSidebarThread,
  "lastReadAt" | "hasPendingInteraction"
>;

export function resolveAutomationThreadStatus(
  entry: ThreadAutomationEntry,
  thread?: ThreadAttentionContext,
): AutomationThreadStatus {
  const { automation } = entry;
  if ("problem" in automation) return "needs-attention";
  if (
    automation.attentionState === "needs-attention" ||
    automation.attentionState === "waiting-interaction"
  ) {
    return "needs-attention";
  }
  if (
    thread?.hasPendingInteraction === true &&
    automation.lastRunStatus === "running" &&
    (entry.relations.includes("run") || entry.relations.includes("target"))
  ) {
    return "needs-attention";
  }
  if (
    automation.lastRunStatus === "failed" ||
    (automation.lastRunStatus !== "running" && automation.lastError !== null)
  ) {
    return "failed";
  }
  if (automation.lastRunStatus === "running") {
    return "running";
  }
  if (
    automation.lastRunStatus === "succeeded" &&
    automation.lastRunAt !== null &&
    thread !== undefined &&
    automation.lastRunAt > (thread.lastReadAt ?? 0)
  ) {
    return "triggered";
  }
  if (
    automation.enabled &&
    (entry.relations.includes("target") || entry.relations.includes("created"))
  ) {
    return "scheduled";
  }
  return "inactive";
}

export function resolveAutomationStatusDetail(
  entry: ThreadAutomationEntry,
  status: AutomationThreadStatus,
): string | null {
  const { automation } = entry;
  if ("problem" in automation) return null;
  if (status === "needs-attention") {
    return automation.attentionMessage;
  }
  if (status === "failed") {
    return automation.lastError;
  }
  return null;
}

export function primaryAutomationRelation(
  relations: readonly AutomationThreadRelation[],
): AutomationThreadRelation {
  if (relations.includes("target")) return "target";
  if (relations.includes("created")) return "created";
  return "run";
}

export interface RankedThreadAutomationEntry {
  entry: ThreadAutomationEntry;
  status: AutomationThreadStatus;
  detail: string | null;
}

export function rankThreadAutomationEntries(
  entries: readonly ThreadAutomationEntry[],
  thread?: ThreadAttentionContext,
): RankedThreadAutomationEntry[] {
  return entries
    .map((entry, index) => {
      const status = resolveAutomationThreadStatus(entry, thread);
      return {
        entry,
        status,
        detail: resolveAutomationStatusDetail(entry, status),
        index,
      };
    })
    .sort(
      (left, right) =>
        AUTOMATION_THREAD_STATUS_PRIORITY[right.status] -
          AUTOMATION_THREAD_STATUS_PRIORITY[left.status] ||
        left.index - right.index,
    )
    .map(({ entry, status, detail }) => ({ entry, status, detail }));
}

export interface SidebarAutomationSummary {
  status: Exclude<AutomationThreadStatus, "inactive">;
  entries: RankedThreadAutomationEntry[];
  primary: RankedThreadAutomationEntry;
}

export function summarizeSidebarThreadAutomations(
  entries: readonly ThreadAutomationEntry[] | undefined,
  thread: ThreadAttentionContext,
): SidebarAutomationSummary | null {
  if (entries === undefined || entries.length === 0) return null;
  const ranked = rankThreadAutomationEntries(entries, thread);
  const primary = ranked[0];
  if (primary === undefined || primary.status === "inactive") return null;
  return {
    status: primary.status,
    entries: ranked,
    primary,
  };
}
