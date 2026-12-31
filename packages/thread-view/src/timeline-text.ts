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
  "presentation.agentFinished": "Agent finished",
  "presentation.asked": "Asked",
  "presentation.askedAddMcpConnection": "Asked to add an MCP connection",
  "presentation.askedQuestion": "Asked a question",
  "presentation.askedRemoveMcpConnection": "Asked to remove an MCP connection",
  "presentation.askedSignInMcpConnection":
    "Asked to sign in to an MCP connection",
  "presentation.askingAddMcpConnection": "Asking to add an MCP connection",
  "presentation.askingQuestion": "Asking a question",
  "presentation.askingRemoveMcpConnection":
    "Asking to remove an MCP connection",
  "presentation.askingSignInMcpConnection":
    "Asking to sign in to an MCP connection",
  "presentation.backgroundAgentFinished": "Background agent finished",
  "presentation.backgroundCommandFinished": "Background command finished",
  "presentation.badge.outsideSandbox": "Outside of sandbox",
  "presentation.calledMcpTool": "Called an MCP tool",
  "presentation.callingMcpTool": "Calling an MCP tool",
  "presentation.changedMcpConnection": "Changed an MCP connection",
  "presentation.changingMcpConnection": "Changing an MCP connection",
  "presentation.closedAgent": "Closed agent",
  "presentation.closingAgent": "Closing agent",
  "presentation.compactedContext": "Compacted context",
  "presentation.compactingContext": "Compacting context",
  "presentation.createdTask": "Created task",
  "presentation.creatingTask": "Creating task",
  "presentation.deletedFile": "Deleted file",
  "presentation.deletedFiles": "Deleted files",
  "presentation.deletingFile": "Deleting file",
  "presentation.deletingFiles": "Deleting files",
  "presentation.editedFile": "Edited file",
  "presentation.editedFiles": "Edited files",
  "presentation.editedNotebook": "Edited notebook",
  "presentation.editingFile": "Editing file",
  "presentation.editingFiles": "Editing files",
  "presentation.editingNotebook": "Editing notebook",
  "presentation.enteredPlanMode": "Entered plan mode",
  "presentation.enteredWorktree": "Entered worktree",
  "presentation.enteringPlanMode": "Entering plan mode",
  "presentation.enteringWorktree": "Entering worktree",
  "presentation.fetched": "Fetched",
  "presentation.fetchedPage": "Fetched page",
  "presentation.fetching": "Fetching",
  "presentation.fetchingPage": "Fetching page",
  "presentation.findingFiles": "Finding files",
  "presentation.foundFiles": "Found files",
  "presentation.launchedSubagent": "Launched subagent",
  "presentation.launchingSubagent": "Launching subagent",
  "presentation.leavingWorktree": "Leaving worktree",
  "presentation.leftWorktree": "Left worktree",
  "presentation.listedAgents": "Listed agents",
  "presentation.listedDirectory": "Listed directory",
  "presentation.listedMcpConnections": "Listed MCP connections",
  "presentation.listedTasks": "Listed tasks",
  "presentation.listingAgents": "Listing agents",
  "presentation.listingDirectory": "Listing directory",
  "presentation.listingMcpConnections": "Listing MCP connections",
  "presentation.listingTasks": "Listing tasks",
  "presentation.loadedSkill": "Loaded skill",
  "presentation.loadingSkill": "Loading skill",
  "presentation.lookedForMcpServers": "Looked for MCP servers to import",
  "presentation.lookingForMcpServers": "Looking for MCP servers to import",
  "presentation.messagedAgent": "Messaged agent",
  "presentation.messagingAgent": "Messaging agent",
  "presentation.monitored": "Monitored",
  "presentation.monitoring": "Monitoring",
  "presentation.movedFile": "Moved file",
  "presentation.movedThreadDirectory": "Moved the thread directory",
  "presentation.movingFile": "Moving file",
  "presentation.movingThreadDirectory": "Moving the thread directory",
  "presentation.presentedPlan": "Presented plan",
  "presentation.presentingPlan": "Presenting plan",
  "presentation.ranCommand": "Ran command",
  "presentation.ranJavaScript": "Ran JavaScript",
  "presentation.ranScript": "Ran script",
  "presentation.ranSkill": "Ran skill",
  "presentation.readFile": "Read file",
  "presentation.readShellOutput": "Read shell output",
  "presentation.readTask": "Read task",
  "presentation.readTaskOutput": "Read task output",
  "presentation.readTodos": "Read todos",
  "presentation.readingFile": "Reading file",
  "presentation.readingShellOutput": "Reading shell output",
  "presentation.readingTask": "Reading task",
  "presentation.readingTaskOutput": "Reading task output",
  "presentation.readingTodos": "Reading todos",
  "presentation.requestedMacOsPermissions": "Requested macOS permissions",
  "presentation.requestingMacOsPermissions": "Requesting macOS permissions",
  "presentation.resetJavaScriptSession": "Reset JavaScript session",
  "presentation.resettingJavaScriptSession": "Resetting JavaScript session",
  "presentation.responded": "Responded",
  "presentation.responding": "Responding",
  "presentation.resumedAgent": "Resumed agent",
  "presentation.resumingAgent": "Resuming agent",
  "presentation.returnedStructuredOutput": "Returned structured output",
  "presentation.returnedStructuredResult": "Returned structured result",
  "presentation.returningStructuredOutput": "Returning structured output",
  "presentation.returningStructuredResult": "Returning structured result",
  "presentation.runningAgent": "Running agent",
  "presentation.runningBackgroundAgent": "Running background agent",
  "presentation.runningBackgroundCommand": "Running background command",
  "presentation.runningCommand": "Running command",
  "presentation.runningJavaScript": "Running JavaScript",
  "presentation.runningScript": "Running script",
  "presentation.runningSkill": "Running skill",
  "presentation.runningSubagent": "Running subagent",
  "presentation.runningTool": "Running tool",
  "presentation.runningWorkflow": "Running workflow",
  "presentation.scheduledWakeUp": "Scheduled wake-up",
  "presentation.schedulingWakeUp": "Scheduling wake-up",
  "presentation.searchedBbTools": "Searched aina tools",
  "presentation.searchedFiles": "Searched files",
  "presentation.searchedMcpTools": "Searched MCP tools",
  "presentation.searchedTools": "Searched tools",
  "presentation.searchedWeb": "Searched the web",
  "presentation.searchingBbTools": "Searching aina tools",
  "presentation.searchingFiles": "Searching files",
  "presentation.searchingMcpTools": "Searching MCP tools",
  "presentation.searchingTools": "Searching tools",
  "presentation.searchingWeb": "Searching the web",
  "presentation.spawnedAgent": "Spawned agent",
  "presentation.spawningAgent": "Spawning agent",
  "presentation.startedBackgroundCommand": "Started background command",
  "presentation.startedWorkflow": "Started workflow",
  "presentation.startingBackgroundCommand": "Starting background command",
  "presentation.startingWorkflow": "Starting workflow",
  "presentation.stoppedShell": "Stopped shell",
  "presentation.stoppedTask": "Stopped task",
  "presentation.stoppingShell": "Stopping shell",
  "presentation.stoppingTask": "Stopping task",
  "presentation.subagentFinished": "Subagent finished",
  "presentation.switchedMode": "Switched mode",
  "presentation.switchingMode": "Switching mode",
  "presentation.testedMcpConnection": "Tested an MCP connection",
  "presentation.testingMcpConnection": "Testing an MCP connection",
  "presentation.tpl.answered": "Answered {name}",
  "presentation.tpl.answeredColon": "Answered: {summary}",
  "presentation.tpl.isAsking": "{name} is asking",
  "presentation.tpl.keyFor": "Key for {name}",
  "presentation.tpl.provided": "Provided {names}",
  "presentation.tpl.ranTool": "Ran {tool}",
  "presentation.tpl.readOn": "Read on {target}",
  "presentation.tpl.readingOn": "Reading on {target}",
  "presentation.tpl.requested": "Requested {names}",
  "presentation.tpl.requesting": "Requesting {names}",
  "presentation.tpl.runningTool": "Running {tool}",
  "presentation.tpl.signedInTo": "Signed in to {name}",
  "presentation.tpl.submitted": "Submitted {subject}",
  "presentation.tpl.waitingFor": "Waiting for {subject}",
  "presentation.tpl.waitingForApprovalTo": "Waiting for approval to {summary}",
  "presentation.tpl.waitingForKeyFor": "Waiting for the key for {name}",
  "presentation.tpl.waitingForSignIn": "Waiting for a sign-in to {name}",
  "presentation.updatedTask": "Updated task",
  "presentation.updatedTodos": "Updated todos",
  "presentation.updatingTask": "Updating task",
  "presentation.updatingTodos": "Updating todos",
  "presentation.waitedForAgents": "Waited for agents",
  "presentation.waitingForAgents": "Waiting for agents",
  "presentation.workflowFinished": "Workflow finished",
  "presentation.writingFile": "Writing file",
  "presentation.writingFiles": "Writing files",
  "presentation.writingPlan": "Writing plan",
  "presentation.wroteFile": "Wrote file",
  "presentation.wroteFiles": "Wrote files",
  "presentation.wrotePlan": "Wrote plan",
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
  "system.compaction.completed": "Context compacted",
  "system.compaction.failed": "Context compaction failed",
  "system.compaction.interrupted": "Context compaction interrupted",
  "system.compaction.pending": "Compacting context",
  "system.compaction.skipped": "Context compaction skipped",
  "system.contextClear.completed": "Context cleared",
  "system.contextClear.interrupted": "Context clear interrupted",
  "system.error.activeTurnNotSteerable": "Turn is not steerable",
  "system.error.badRequest": "Provider rejected request",
  "system.error.billing": "Provider billing issue",
  "system.error.budgetExceeded": "Provider budget exceeded",
  "system.error.connectionFailed": "Provider connection failed",
  "system.error.contextWindowExceeded": "Context window exceeded",
  "system.error.internal": "Provider internal error",
  "system.error.maxOutputTokens": "Provider output token limit reached",
  "system.error.maxTurns": "Maximum turns reached",
  "system.error.overloaded": "Provider overloaded",
  "system.error.policy": "Provider policy blocked request",
  "system.error.provider": "Provider error",
  "system.error.rateLimit": "Provider rate limit reached",
  "system.error.sandbox": "Provider sandbox error",
  "system.error.streamDisconnected": "Provider stream disconnected",
  "system.error.structuredOutputRetries": "Structured output retries exhausted",
  "system.error.system": "System error",
  "system.error.threadRollbackFailed": "Thread rollback failed",
  "system.error.tooManyAttempts": "Provider failed after too many attempts",
  "system.error.unauthorized": "Provider authorization failed",
  "system.interrupted.daemonRestarted": "Stopped — host daemon restarted",
  "system.interrupted.hostLost": "Stopped — connection to host was lost",
  "system.interrupted.machineRemoved":
    "Stopped because the machine was removed",
  "system.interrupted.manual": "Stopped manually",
  "system.interrupted.serverRestarted":
    "Stopped because the aina server restarted",
  "system.interrupted.turnUnresponsive":
    "Stopped — provider turn stopped responding",
  "system.operation.foldersMissing": "Folders missing on this machine",
  "system.operation.interrupted": "Operation interrupted",
  "system.operation.providerEnvResolved": "Provider environment resolved",
  "system.operation.turnUnresponsive": "Provider turn stopped responding",
  "system.operation.unhandledProviderEvent": "Unhandled {provider} event",
  "system.operation.update": "Operation update",
  "system.ownership.completed": "Ownership change completed",
  "system.ownership.failed": "Ownership change failed",
  "system.ownership.status": "Ownership change {status}",
  "system.reconnect.progress": "Reconnecting... {attempt}/{total}",
  "system.warning.config": "Configuration warning",
  "system.warning.deprecation": "Deprecation notice",
  "system.warning.generic": "Warning",
  "system.warning.modelFallback": "Model fallback: {from} → {to}",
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
