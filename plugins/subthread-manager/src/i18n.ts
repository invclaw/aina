import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { SUBTHREAD_MANAGER_LOCALE_CATALOGS } from "./locales/index.js";

export const EN_SUBTHREAD_MANAGER_MESSAGES = {
  tabTitle: "Subthreads",
  loadingPolicy: "Loading delegation policy…",
  loadingThread: "Loading subthread status…",
  saving: "Saving…",
  saved: "Saved",

  defaultModeLabel: "Default delegation mode",
  defaultModeDescription:
    "Control whether agents can autonomously propose or spawn child threads.",
  defaultModeAriaLabel: "Default delegation mode",
  modeOffTitle: "Off",
  modeOffDescription:
    "Keep BB's default guard; agents only spawn child threads when you ask explicitly.",
  modeAskTitle: "Ask before spawning",
  modeAskDescription:
    "Agents can propose child threads, and you approve, subset, or decline before they start.",
  modeAutoTitle: "Auto within budget",
  modeAutoDescription:
    "Agents decide when and how many child threads to open within the limits below.",

  limitsSectionTitle: "Tree budgets & limits",
  limitsSectionDescription:
    "Hard limits enforced per root parent thread tree, including on direct CLI spawns.",
  maxConcurrentTitle: "Max concurrent children",
  maxConcurrentDescription:
    "Maximum child threads running simultaneously under one parent tree (1–20).",
  maxConcurrentAriaLabel: "Maximum concurrent children",
  maxTotalTitle: "Max total children",
  maxTotalDescription:
    "Maximum distinct child threads created under one parent tree (1–50).",
  maxTotalAriaLabel: "Maximum total children",
  maxDepthTitle: "Max delegation depth",
  maxDepthDescription:
    "1 lets root threads spawn children without grandchildren (1–3).",
  maxDepthAriaLabel: "Maximum delegation depth",
  maxBatchTitle: "Max batch size",
  maxBatchDescription:
    "Maximum child threads proposed in a single batch call (1–10).",
  maxBatchAriaLabel: "Maximum batch size",
  invalidIntegerRange: "Enter a whole number between {min} and {max}.",

  coordinationSectionTitle: "Routing & reporting",
  coordinationSectionDescription:
    "Role presets apply automatically: research shares the environment read-only, implement creates isolated worktrees, and review stays read-only.",
  aggregationLabel: "Batch completion reporting",
  aggregationDescription:
    "Batch waits for all children in a batch to settle and sends one combined summary.",
  aggregationAriaLabel: "Batch completion reporting",
  aggregationBatchTitle: "Batch summary",
  aggregationBatchDescription:
    "Deliver one consolidated summary when all children in a batch finish.",
  aggregationIndividualTitle: "Individual notices",
  aggregationIndividualDescription:
    "Wake the parent separately as each child finishes.",

  cleanupLabel: "After a child finishes",
  cleanupDescription:
    "Choose whether completed plugin-managed children stay live, stop their runtime, or archive.",
  cleanupAriaLabel: "Post-completion cleanup",
  cleanupKeepTitle: "Keep open",
  cleanupKeepDescription:
    "Leave completed child threads active in the sidebar.",
  cleanupStopTitle: "Stop runtime",
  cleanupStopDescription:
    "Stop completed children promptly to release memory while keeping them visible.",
  cleanupArchiveTitle: "Archive & stop",
  cleanupArchiveDescription:
    "Archive and stop succeeded children automatically.",

  reviewProviderTitle: "Prefer different provider for review",
  reviewProviderDescription:
    "When a review child has no explicit provider, choose another enabled provider if available.",
  reviewProviderAriaLabel: "Prefer different provider for review",

  projectOverridesTitle: "Project overrides",
  projectOverridesDescription:
    "Override the delegation mode for specific projects.",
  noProjects: "No projects available.",
  inheritGlobal: "Inherit ({mode})",
  inheritParent: "Inherit ({mode})",
  projectModeAriaLabel: "Delegation mode for {project}",

  approvalInvalidPayload: "This subthread proposal could not be displayed.",
  approvalHeader: "Proposed child threads ({count})",
  approvalBudgetLine:
    "Tree budget: {current}/{max} created · max {concurrent} concurrent · {aggregation}",
  approvalSelectTaskAriaLabel: "Include {title}",
  approvalApproveSelected: "Approve selected ({count})",
  approvalDecline: "Decline",
  approvalCancel: "Cancel",

  roleResearch: "Research",
  roleImplement: "Implement",
  roleReview: "Review",
  envWorktree: "Worktree",
  envShareParent: "Shared env",

  statusActive: "Active",
  statusCompleted: "Completed",
  statusFailed: "Failed",
  statusArchived: "Archived",
  statusDeleted: "Deleted",
  statusCancelled: "Cancelled",

  panelModeLabel: "Thread override",
  panelModeAriaLabel: "Delegation mode override for this thread",
  panelBudgetLine:
    "Active {active}/{maxConcurrent} · Total {total}/{maxTotal} · Depth {depth}/{maxDepth}",
  panelSourceLabel: "Policy source: {source}",
  sourceGlobal: "Global",
  sourceProject: "Project",
  sourceThread: "Thread",
  panelChildrenHeading: "Tracked child threads ({count})",
  panelNoChildren: "No child threads spawned under this tree yet.",
  panelBatchesHeading: "Batches ({count})",
  panelBatchProgress: "{done}/{total} settled",
  panelBatchDelivered: "Summary sent",
  panelBatchWaiting: "Waiting",
  panelStopChild: "Stop",
  panelStopAll: "Stop all active",
  panelArchiveCompleted: "Archive completed",
  panelOpenThread: "Open {title}",
  contextSegmentSummary: "Subthreads: {active}/{maxConcurrent} · {mode}",
  contextSegmentOpen: "Manage",
} satisfies Record<string, string>;

export type SubthreadManagerMessages = Readonly<
  typeof EN_SUBTHREAD_MANAGER_MESSAGES
>;

export const subthreadI18n = experimental_createPluginI18n({
  en: EN_SUBTHREAD_MANAGER_MESSAGES,
  ...SUBTHREAD_MANAGER_LOCALE_CATALOGS,
});
