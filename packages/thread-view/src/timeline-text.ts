import { formatMessage } from "@bb/domain";

export const EN_TIMELINE_TEXT = {
  "activity.list.completed": "Listed",
  "activity.list.files": "files",
  "activity.list.filesInPath": "files in {path}",
  "activity.list.pending": "Listing",
  "activity.read.completed": "Read",
  "activity.read.pending": "Reading",
  "activity.search.completed": "Searched",
  "activity.search.files": "files",
  "activity.search.inPath": "in {path}",
  "activity.search.pending": "Searching",
  "activity.search.query": "for {query}",
  "activity.search.queryInPath": "for {query} in {path}",
  "approval.permissionDenied": "Permission denied",
  "approval.permissionDeniedPrefix": "Permission denied:",
  "approval.toUse": "to use",
  "background.running": "Running in background:",
  "backgroundAgent.completed": "Ran background agent:",
  "backgroundAgent.error": "Background agent failed:",
  "backgroundAgent.interrupted": "Background agent interrupted:",
  "backgroundAgent.pending": "Running background agent:",
  "backgroundCommand.completed": "Ran background command:",
  "backgroundCommand.error": "Background command failed:",
  "backgroundCommand.interrupted": "Background command interrupted:",
  "backgroundCommand.pending": "Running background command:",
  "conversation.assistant": "Assistant",
  "conversation.user": "User",
  "count.command.one": "{count} command",
  "count.command.other": "{count} commands",
  "count.error.one": "{count} error",
  "count.error.other": "{count} errors",
  "count.file.one": "{count} file",
  "count.file.other": "{count} files",
  "count.fileChange.one": "{count} file change",
  "count.fileChange.other": "{count} file changes",
  "count.image.one": "{count} image",
  "count.image.other": "{count} images",
  "count.interrupted.one": "{count} interrupted",
  "count.interrupted.other": "{count} interrupted",
  "count.list.one": "{count} list",
  "count.list.other": "{count} lists",
  "count.pluginStep.one": "{count} plugin step",
  "count.pluginStep.other": "{count} plugin steps",
  "count.search.one": "{count} search",
  "count.search.other": "{count} searches",
  "count.searchQuery.one": "{count} search query",
  "count.searchQuery.other": "{count} search queries",
  "count.subagent.one": "{count} subagent",
  "count.subagent.other": "{count} subagents",
  "count.time.one": "{count} time",
  "count.time.other": "{count} times",
  "count.tool.one": "{count} tool",
  "count.tool.other": "{count} tools",
  "count.webPage.one": "{count} web page",
  "count.webPage.other": "{count} web pages",
  "decoration.parenthesized": "({text})",
  "duration.hour": "{count}h",
  "duration.millisecond": "{count}ms",
  "duration.minute": "{count}m",
  "duration.second": "{count}s",
  "execution.command.completed": "Ran",
  "execution.command.pending": "Running",
  "execution.tool.completed": "Ran tool",
  "execution.tool.pending": "Running tool:",
  "execution.waiting.commandPrefix": "Waiting for approval to run",
  "execution.waiting.fileChangePrefix": "Waiting for approval to edit",
  "execution.waiting.toolPrefix": "Waiting for approval to use",
  "fileChange.created.completed": "Created",
  "fileChange.created.pending": "Creating",
  "fileChange.deleted.completed": "Deleted",
  "fileChange.deleted.pending": "Deleting",
  "fileChange.edited.completed": "Edited",
  "fileChange.edited.pending": "Editing",
  "fileChange.failed.created": "Failed to create",
  "fileChange.failed.deleted": "Failed to delete",
  "fileChange.failed.edited": "Failed to edit",
  "fileChange.failed.renamed": "Failed to rename",
  "fileChange.interrupted.created": "Interrupted while creating",
  "fileChange.interrupted.deleted": "Interrupted while deleting",
  "fileChange.interrupted.edited": "Interrupted while editing",
  "fileChange.interrupted.renamed": "Interrupted while renaming",
  "fileChange.renamed.completed": "Renamed",
  "fileChange.renamed.pending": "Renaming",
  "fileEditApproval.deniedTarget": "file changes",
  "fileEditApproval.files": "files",
  "fileEditApproval.waiting": "Waiting for approval to edit",
  "image.generate.completed": "Generated image",
  "image.generate.error": "Image generation failed",
  "image.generate.interrupted": "Interrupted image generation",
  "image.generate.pending": "Generating image",
  "image.view.completed": "Viewed image",
  "image.view.pending": "Viewing image",
  "ownership.parentFallback": "parent",
  "ownership.verb.assign": "assigned to",
  "ownership.verb.release": "released from",
  "ownership.verb.transfer": "transferred to",
  "permission.delivering": "Delivering permission",
  "permission.deliveringPlural": "Delivering permissions",
  "permission.granted": "Permission granted",
  "permission.granted.prefix": "Permission granted:",
  "permission.granted.scoped": "Permission granted {scope}",
  "permission.granted.scopedPrefix": "Permission granted {scope}:",
  "permission.grantInterrupted": "Permission grant interrupted",
  "permission.grantInterruptedPrefix": "Permission grant interrupted:",
  "permission.scope.session": "for this session",
  "permission.scope.turn": "for this turn",
  "permission.waiting": "Waiting for permission",
  "permission.waitingPlural": "Waiting for permissions",
  "plan.completed": "Updated plan",
  "plan.pending": "Updating plan",
  "plan.stepsDone": "{completed}/{total} steps done",
  "provisioning.completed": "Provisioned thread",
  "provisioning.error": "Provisioning thread failed",
  "provisioning.interrupted": "Provisioning thread interrupted",
  "provisioning.pending": "Provisioning thread",
  "provisioning.provider.personalFolder": "Personal folder",
  "provisioning.provider.projectCheckout": "Project checkout",
  "provisioning.provider.worktree": "Worktree",
  "provisioning.step.alreadyOnBranch": "Already on branch {branch}",
  "provisioning.step.copiedWorktreeInclude":
    "Copied {count} file(s) from {file}",
  "provisioning.step.createdBranch": "Created branch {branch}",
  "provisioning.step.createdWorktree": "Created worktree",
  "provisioning.step.creatingBranch": "Creating branch {branch}",
  "provisioning.step.creatingEnvironment": "Creating environment",
  "provisioning.step.creatingProvider": "Creating {name}…",
  "provisioning.step.creatingWorktree": "Creating worktree",
  "provisioning.step.failedToCreateBranch": "Failed to create branch {branch}",
  "provisioning.step.failedToFetch": "Failed to fetch {branch}",
  "provisioning.step.failedToSwitchBranch":
    "Failed to switch to branch {branch}",
  "provisioning.step.failedWaitingCreateBranch":
    "Failed waiting to create branch {branch}",
  "provisioning.step.failedWaitingSwitchBranch":
    "Failed waiting to switch to branch {branch}",
  "provisioning.step.fetchedBranch": "Fetched {branch}",
  "provisioning.step.fetchingBranch": "Fetching {branch}",
  "provisioning.step.preparingEnvironment": "Preparing environment",
  "provisioning.step.preparingProvider": "Preparing {name}…",
  "provisioning.step.readyToCreateBranch": "Ready to create branch {branch}",
  "provisioning.step.readyToSwitchBranch": "Ready to switch to branch {branch}",
  "provisioning.step.removedAbandonedWorktree":
    "Removed the worktree an earlier attempt left behind",
  "provisioning.step.removingAbandonedWorktree":
    "Removing the worktree an earlier attempt left behind",
  "provisioning.step.restoringProvider": "Restoring {name}…",
  "provisioning.step.retryingSetup": "Retrying environment setup",
  "provisioning.step.runningScript": "Running {script}",
  "provisioning.step.scriptCancelled": "{script} cancelled",
  "provisioning.step.scriptFailed": "{script} failed",
  "provisioning.step.scriptFinished": "{script} finished",
  "provisioning.step.settingUpProjectOnMachine":
    "Setting up project on machine",
  "provisioning.step.stoppedByUser": "Provisioning stopped by user request",
  "provisioning.step.switchedToBranch": "Switched to branch {branch}",
  "provisioning.step.switchingToBranch": "Switching to branch {branch}",
  "provisioning.step.usingBranch": "Using branch: {branch}",
  "provisioning.step.usingFolder": "Using folder: {path}",
  "provisioning.step.usingLastFetched":
    "Using the last fetched {branch} ({commit}); it may be out of date",
  "provisioning.step.waitingToCreateBranch":
    "Waiting to create branch {branch}",
  "provisioning.step.waitingToSwitchBranch":
    "Waiting to switch to branch {branch}",
  "provisioning.step.worktreeAt": "Worktree at {path}",
  "provisioning.step.worktreeSetupFailed": "Worktree setup failed",
  "provisioning.withDuration": "{text} ({duration})",
  "question.answerSummary": "— {text}",
  "question.answered": "Answered",
  "question.asked": "Asked",
  "question.count": "{count} questions",
  "question.delivering.many": "Delivering answers to",
  "question.delivering.one": "Delivering answer",
  "question.waiting.many": "Waiting for answers to",
  "question.waiting.one": "Waiting for answer",
  "reasoning.thought": "Thought",
  "reasoning.thinking": "Thinking",
  "reasoning.thinkingEllipsis": "Thinking…",
  "search.completed": "Searched",
  "search.pending": "Searching",
  "searchContent.content": "for {query}",
  "searchContent.contentInPath": "for {query} in {path}",
  "searchContent.inPath": "in {path}",
  "searchContent.matching": "matching {query}",
  "searchContent.matchingInPath": "matching {query} in {path}",
  "status.decoration.statusOnly": "({status})",
  "status.decoration.withDuration": "({duration}, {status})",
  "status.denied": "denied",
  "status.error": "error",
  "status.interrupted": "interrupted",
  "subagent.completed": "Ran subagent:",
  "subagent.error": "Failed subagent:",
  "subagent.interrupted": "Interrupted subagent:",
  "subagent.pending": "Running subagent:",
  "summary.approval.deniedVerb": "Denied",
  "summary.approval.waitingRest": "for approval on {detail}",
  "summary.approval.waitingVerb": "Waiting",
  "summary.detail.plan": "plan",
  "summary.detail.planWithCount": "plan {countLabel}",
  "summary.detailJoiner": ", ",
  "summary.fallback.worked": "Worked",
  "summary.fallback.working": "Working",
  "summary.phrase": "{verb} {detail}",
  "summary.phraseJoiner": ", ",
  "summary.verb.explored": "Explored",
  "summary.verb.exploring": "Exploring",
  "summary.verb.generated": "Generated",
  "summary.verb.generating": "Generating",
  "summary.verb.researched": "Researched",
  "summary.verb.researching": "Researching",
  "summary.verb.updated": "Updated",
  "summary.verb.updating": "Updating",
  "summary.verb.viewed": "Viewed",
  "summary.verb.viewing": "Viewing",
  "toolCall.completed": "Ran tool:",
  "toolCall.error": "Failed tool:",
  "toolCall.interrupted": "Interrupted tool:",
  "toolCall.pending": "Running tool:",
  "turn.worked": "Worked",
  "turn.workedFor": "Worked for",
  "turn.working": "Working",
  "unreadDivider.ariaLabel": "New messages",
  "unreadDivider.label": "New",
  "webFetch.completed": "Fetched:",
  "webFetch.interrupted": "Interrupted fetch:",
  "webFetch.pending": "Fetching:",
  "webSearch.completed": "Ran web search:",
  "webSearch.fallback": "web search",
  "webSearch.interrupted": "Interrupted web search:",
  "webSearch.pending": "Running web search:",
  "workflow.agentsProgress": "({done}/{total} agents)",
  "workflow.completed": "Ran workflow:",
  "workflow.error": "Failed workflow:",
  "workflow.interrupted": "Interrupted workflow:",
  "workflow.pending": "Running workflow:",
} as const;

export type TimelineTextKey = keyof typeof EN_TIMELINE_TEXT;
type TimelineTextParams = Readonly<Record<string, string | number>>;
export type TimelineTextTranslate = (
  key: TimelineTextKey,
  params?: TimelineTextParams,
) => string;

const englishTimelineText: TimelineTextTranslate = (key, params) =>
  formatMessage(EN_TIMELINE_TEXT[key], params);

export function resolveTimelineText(
  translate?: TimelineTextTranslate,
): TimelineTextTranslate {
  return translate ?? englishTimelineText;
}

type TimelineCountNoun =
  | "command"
  | "error"
  | "file"
  | "fileChange"
  | "image"
  | "interrupted"
  | "list"
  | "pluginStep"
  | "search"
  | "searchQuery"
  | "subagent"
  | "time"
  | "tool"
  | "webPage";

export function timelineCountText(
  translate: TimelineTextTranslate,
  noun: TimelineCountNoun,
  count: number,
): string {
  return translate(count === 1 ? `count.${noun}.one` : `count.${noun}.other`, {
    count,
  });
}

function compactDurationParts(durationMs: number): {
  milliseconds?: number;
  seconds: number;
  minutes: number;
  hours: number;
} {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return { seconds: 0, minutes: 0, hours: 0 };
  }
  if (durationMs < 1_000) {
    return {
      milliseconds: Math.round(durationMs),
      seconds: 0,
      minutes: 0,
      hours: 0,
    };
  }
  const totalSeconds = Math.round(durationMs / 1_000);
  return {
    hours: Math.floor(totalSeconds / 3_600),
    minutes: Math.floor((totalSeconds % 3_600) / 60),
    seconds: totalSeconds % 60,
  };
}

export function formatTimelineDuration(
  durationMs: number,
  translate: TimelineTextTranslate = englishTimelineText,
): string {
  const parts = compactDurationParts(durationMs);
  if (parts.milliseconds !== undefined) {
    return translate("duration.millisecond", { count: parts.milliseconds });
  }
  if (parts.hours === 0 && parts.minutes === 0) {
    return translate("duration.second", {
      count: parts.seconds,
    });
  }
  const formatted: string[] = [];
  if (parts.hours > 0) {
    formatted.push(translate("duration.hour", { count: parts.hours }));
  }
  if (parts.minutes > 0) {
    formatted.push(translate("duration.minute", { count: parts.minutes }));
  }
  if (parts.seconds > 0) {
    formatted.push(translate("duration.second", { count: parts.seconds }));
  }
  return formatted.join(" ");
}

export function timelineStatusText(
  status: "denied" | "error" | "interrupted",
  translate: TimelineTextTranslate,
): string {
  switch (status) {
    case "denied":
      return translate("status.denied");
    case "error":
      return translate("status.error");
    case "interrupted":
      return translate("status.interrupted");
  }
}

export function timelineSummaryStatusText(
  {
    errorCount,
    interruptedCount,
  }: { errorCount: number; interruptedCount: number },
  translate: TimelineTextTranslate,
): string {
  const parts: string[] = [];
  if (errorCount > 0) {
    parts.push(timelineCountText(translate, "error", errorCount));
  }
  if (interruptedCount > 0) {
    parts.push(timelineCountText(translate, "interrupted", interruptedCount));
  }
  return parts.join(translate("summary.detailJoiner"));
}
