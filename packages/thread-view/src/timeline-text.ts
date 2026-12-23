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
  "summary.verb.created.first": "Created",
  "summary.verb.created.next": "created",
  "summary.verb.creating.first": "Creating",
  "summary.verb.creating.next": "creating",
  "summary.verb.deleted.first": "Deleted",
  "summary.verb.deleted.next": "deleted",
  "summary.verb.deleting.first": "Deleting",
  "summary.verb.deleting.next": "deleting",
  "summary.verb.edited.first": "Edited",
  "summary.verb.edited.next": "edited",
  "summary.verb.editing.first": "Editing",
  "summary.verb.editing.next": "editing",
  "summary.verb.explored.first": "Explored",
  "summary.verb.explored.next": "explored",
  "summary.verb.exploring.first": "Exploring",
  "summary.verb.exploring.next": "exploring",
  "summary.verb.generated.first": "Generated",
  "summary.verb.generated.next": "generated",
  "summary.verb.generating.first": "Generating",
  "summary.verb.generating.next": "generating",
  "summary.verb.ran.first": "Ran",
  "summary.verb.ran.next": "ran",
  "summary.verb.running.first": "Running",
  "summary.verb.running.next": "running",
  "summary.verb.renamed.first": "Renamed",
  "summary.verb.renamed.next": "renamed",
  "summary.verb.renaming.first": "Renaming",
  "summary.verb.renaming.next": "renaming",
  "summary.verb.researched.first": "Researched",
  "summary.verb.researched.next": "researched",
  "summary.verb.researching.first": "Researching",
  "summary.verb.researching.next": "researching",
  "summary.verb.updated.first": "Updated",
  "summary.verb.updated.next": "updated",
  "summary.verb.updating.first": "Updating",
  "summary.verb.updating.next": "updating",
  "summary.verb.viewed.first": "Viewed",
  "summary.verb.viewed.next": "viewed",
  "summary.verb.viewing.first": "Viewing",
  "summary.verb.viewing.next": "viewing",
  "toolCall.completed": "Ran tool:",
  "toolCall.error": "Failed tool:",
  "toolCall.interrupted": "Interrupted tool:",
  "toolCall.pending": "Running tool:",
  "turn.worked": "Worked",
  "turn.workedFor": "Worked for",
  "turn.working": "Working",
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
export type TimelineTextParams = Readonly<Record<string, string | number>>;
export type TimelineTextTranslate = (
  key: TimelineTextKey,
  params?: TimelineTextParams,
) => string;

export const englishTimelineText: TimelineTextTranslate = (key, params) =>
  formatMessage(EN_TIMELINE_TEXT[key], params);

export function resolveTimelineText(
  translate?: TimelineTextTranslate,
): TimelineTextTranslate {
  return translate ?? englishTimelineText;
}

export type TimelineCountNoun =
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
