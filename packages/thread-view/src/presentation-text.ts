import {
  resolveTimelineText,
  type TimelineTextKey,
  type TimelineTextTranslate,
} from "./timeline-text.js";

export const EXACT_PRESENTATION_LABEL_KEYS: Readonly<
  Record<string, TimelineTextKey>
> = {
  "Agent finished": "presentation.agentFinished",
  Asked: "presentation.asked",
  "Asked a question": "presentation.askedQuestion",
  "Asked to add an MCP connection": "presentation.askedAddMcpConnection",
  "Asked to remove an MCP connection": "presentation.askedRemoveMcpConnection",
  "Asked to sign in to an MCP connection":
    "presentation.askedSignInMcpConnection",
  "Asking a question": "presentation.askingQuestion",
  "Asking to add an MCP connection": "presentation.askingAddMcpConnection",
  "Asking to remove an MCP connection":
    "presentation.askingRemoveMcpConnection",
  "Asking to sign in to an MCP connection":
    "presentation.askingSignInMcpConnection",
  "Background agent finished": "presentation.backgroundAgentFinished",
  "Background command finished": "presentation.backgroundCommandFinished",
  "Called an MCP tool": "presentation.calledMcpTool",
  "Calling an MCP tool": "presentation.callingMcpTool",
  "Changed an MCP connection": "presentation.changedMcpConnection",
  "Changing an MCP connection": "presentation.changingMcpConnection",
  "Closed agent": "presentation.closedAgent",
  "Closing agent": "presentation.closingAgent",
  "Compacted context": "presentation.compactedContext",
  "Compacting context": "presentation.compactingContext",
  "Created task": "presentation.createdTask",
  "Creating task": "presentation.creatingTask",
  "Deleted file": "presentation.deletedFile",
  "Deleted files": "presentation.deletedFiles",
  "Deleting file": "presentation.deletingFile",
  "Deleting files": "presentation.deletingFiles",
  "Edited file": "presentation.editedFile",
  "Edited files": "presentation.editedFiles",
  "Edited notebook": "presentation.editedNotebook",
  "Editing file": "presentation.editingFile",
  "Editing files": "presentation.editingFiles",
  "Editing notebook": "presentation.editingNotebook",
  "Entered plan mode": "presentation.enteredPlanMode",
  "Entered worktree": "presentation.enteredWorktree",
  "Entering plan mode": "presentation.enteringPlanMode",
  "Entering worktree": "presentation.enteringWorktree",
  Fetched: "presentation.fetched",
  "Fetched page": "presentation.fetchedPage",
  Fetching: "presentation.fetching",
  "Fetching page": "presentation.fetchingPage",
  "Finding files": "presentation.findingFiles",
  "Found files": "presentation.foundFiles",
  "Generated image": "image.generate.completed",
  "Generating image": "image.generate.pending",
  "Launched subagent": "presentation.launchedSubagent",
  "Launching subagent": "presentation.launchingSubagent",
  "Leaving worktree": "presentation.leavingWorktree",
  "Left worktree": "presentation.leftWorktree",
  "Listed agents": "presentation.listedAgents",
  "Listed directory": "presentation.listedDirectory",
  "Listed MCP connections": "presentation.listedMcpConnections",
  "Listed tasks": "presentation.listedTasks",
  "Listing agents": "presentation.listingAgents",
  "Listing directory": "presentation.listingDirectory",
  "Listing MCP connections": "presentation.listingMcpConnections",
  "Listing tasks": "presentation.listingTasks",
  "Loaded skill": "presentation.loadedSkill",
  "Loading skill": "presentation.loadingSkill",
  "Looked for MCP servers to import": "presentation.lookedForMcpServers",
  "Looking for MCP servers to import": "presentation.lookingForMcpServers",
  "Messaged agent": "presentation.messagedAgent",
  "Messaging agent": "presentation.messagingAgent",
  Monitored: "presentation.monitored",
  Monitoring: "presentation.monitoring",
  "Moved file": "presentation.movedFile",
  "Moved the thread directory": "presentation.movedThreadDirectory",
  "Moving file": "presentation.movingFile",
  "Moving the thread directory": "presentation.movingThreadDirectory",
  "Presented plan": "presentation.presentedPlan",
  "Presenting plan": "presentation.presentingPlan",
  "Ran command": "presentation.ranCommand",
  "Ran JavaScript": "presentation.ranJavaScript",
  "Ran script": "presentation.ranScript",
  "Ran skill": "presentation.ranSkill",
  "Ran tool": "execution.tool.completed",
  "Read file": "presentation.readFile",
  "Read shell output": "presentation.readShellOutput",
  "Read task": "presentation.readTask",
  "Read task output": "presentation.readTaskOutput",
  "Read todos": "presentation.readTodos",
  "Reading file": "presentation.readingFile",
  "Reading shell output": "presentation.readingShellOutput",
  "Reading task": "presentation.readingTask",
  "Reading task output": "presentation.readingTaskOutput",
  "Reading todos": "presentation.readingTodos",
  "Requested macOS permissions": "presentation.requestedMacOsPermissions",
  "Requesting macOS permissions": "presentation.requestingMacOsPermissions",
  "Reset JavaScript session": "presentation.resetJavaScriptSession",
  "Resetting JavaScript session": "presentation.resettingJavaScriptSession",
  Responded: "presentation.responded",
  Responding: "presentation.responding",
  "Resumed agent": "presentation.resumedAgent",
  "Resuming agent": "presentation.resumingAgent",
  "Returned structured output": "presentation.returnedStructuredOutput",
  "Returned structured result": "presentation.returnedStructuredResult",
  "Returning structured output": "presentation.returningStructuredOutput",
  "Returning structured result": "presentation.returningStructuredResult",
  "Running agent": "presentation.runningAgent",
  "Running background agent": "presentation.runningBackgroundAgent",
  "Running background command": "presentation.runningBackgroundCommand",
  "Running command": "presentation.runningCommand",
  "Running JavaScript": "presentation.runningJavaScript",
  "Running script": "presentation.runningScript",
  "Running skill": "presentation.runningSkill",
  "Running subagent": "presentation.runningSubagent",
  "Running tool": "presentation.runningTool",
  "Running workflow": "presentation.runningWorkflow",
  "Scheduled wake-up": "presentation.scheduledWakeUp",
  "Scheduling wake-up": "presentation.schedulingWakeUp",
  Searched: "search.completed",
  "Searched bb tools": "presentation.searchedBbTools",
  "Searched files": "presentation.searchedFiles",
  "Searched MCP tools": "presentation.searchedMcpTools",
  "Searched the web": "presentation.searchedWeb",
  "Searched tools": "presentation.searchedTools",
  Searching: "search.pending",
  "Searching bb tools": "presentation.searchingBbTools",
  "Searching files": "presentation.searchingFiles",
  "Searching MCP tools": "presentation.searchingMcpTools",
  "Searching the web": "presentation.searchingWeb",
  "Searching tools": "presentation.searchingTools",
  "Spawned agent": "presentation.spawnedAgent",
  "Spawning agent": "presentation.spawningAgent",
  "Started background command": "presentation.startedBackgroundCommand",
  "Started workflow": "presentation.startedWorkflow",
  "Starting background command": "presentation.startingBackgroundCommand",
  "Starting workflow": "presentation.startingWorkflow",
  "Stopped shell": "presentation.stoppedShell",
  "Stopped task": "presentation.stoppedTask",
  "Stopping shell": "presentation.stoppingShell",
  "Stopping task": "presentation.stoppingTask",
  "Subagent finished": "presentation.subagentFinished",
  "Switched mode": "presentation.switchedMode",
  "Switching mode": "presentation.switchingMode",
  "Tested an MCP connection": "presentation.testedMcpConnection",
  "Testing an MCP connection": "presentation.testingMcpConnection",
  Thinking: "reasoning.thinking",
  Thought: "reasoning.thought",
  "Updated plan": "plan.completed",
  "Updated task": "presentation.updatedTask",
  "Updated todos": "presentation.updatedTodos",
  "Updating plan": "plan.pending",
  "Updating task": "presentation.updatingTask",
  "Updating todos": "presentation.updatingTodos",
  "Waited for agents": "presentation.waitedForAgents",
  "Waiting for agents": "presentation.waitingForAgents",
  "Workflow finished": "presentation.workflowFinished",
  "Writing file": "presentation.writingFile",
  "Writing files": "presentation.writingFiles",
  "Writing plan": "presentation.writingPlan",
  "Wrote file": "presentation.wroteFile",
  "Wrote files": "presentation.wroteFiles",
  "Wrote plan": "presentation.wrotePlan",
};

export const EXACT_PRESENTATION_BADGE_KEYS: Readonly<
  Record<string, TimelineTextKey>
> = {
  "Outside of sandbox": "presentation.badge.outsideSandbox",
};

export interface PresentationTemplateRule {
  pattern: RegExp;
  key: TimelineTextKey;
  param: string;
}

export const PRESENTATION_LABEL_TEMPLATE_RULES: readonly PresentationTemplateRule[] =
  [
    {
      pattern: /^Waiting for a sign-in to (.+)$/u,
      key: "presentation.tpl.waitingForSignIn",
      param: "name",
    },
    {
      pattern: /^Signed in to (.+)$/u,
      key: "presentation.tpl.signedInTo",
      param: "name",
    },
    {
      pattern: /^Waiting for approval to (.+)$/u,
      key: "presentation.tpl.waitingForApprovalTo",
      param: "summary",
    },
    {
      pattern: /^Answered: (.+)$/u,
      key: "presentation.tpl.answeredColon",
      param: "summary",
    },
    {
      pattern: /^Waiting for the key for (.+)$/u,
      key: "presentation.tpl.waitingForKeyFor",
      param: "name",
    },
    {
      pattern: /^Key for (.+)$/u,
      key: "presentation.tpl.keyFor",
      param: "name",
    },
    {
      pattern: /^Waiting for (.+)$/u,
      key: "presentation.tpl.waitingFor",
      param: "subject",
    },
    {
      pattern: /^Submitted (.+)$/u,
      key: "presentation.tpl.submitted",
      param: "subject",
    },
    {
      pattern: /^Reading on (.+)$/u,
      key: "presentation.tpl.readingOn",
      param: "target",
    },
    {
      pattern: /^Read on (.+)$/u,
      key: "presentation.tpl.readOn",
      param: "target",
    },
    {
      pattern: /^Requesting (.+)$/u,
      key: "presentation.tpl.requesting",
      param: "names",
    },
    {
      pattern: /^Requested (.+)$/u,
      key: "presentation.tpl.requested",
      param: "names",
    },
    {
      pattern: /^Provided (.+)$/u,
      key: "presentation.tpl.provided",
      param: "names",
    },
    {
      pattern: /^(.+) is asking$/u,
      key: "presentation.tpl.isAsking",
      param: "name",
    },
    {
      pattern: /^Answered (.+)$/u,
      key: "presentation.tpl.answered",
      param: "name",
    },
    {
      pattern: /^Running (.+)$/u,
      key: "presentation.tpl.runningTool",
      param: "tool",
    },
    {
      pattern: /^Ran (.+)$/u,
      key: "presentation.tpl.ranTool",
      param: "tool",
    },
  ];

export function translateTimelinePresentationLabel(
  rawLabel: string,
  translate?: TimelineTextTranslate,
): string {
  const text = resolveTimelineText(translate);
  const exactKey = EXACT_PRESENTATION_LABEL_KEYS[rawLabel];
  if (exactKey) {
    return text(exactKey);
  }
  for (const rule of PRESENTATION_LABEL_TEMPLATE_RULES) {
    const match = rule.pattern.exec(rawLabel);
    if (match?.[1] !== undefined) {
      return text(rule.key, { [rule.param]: match[1] });
    }
  }
  return rawLabel;
}

export function translateTimelinePresentationBadgeText(
  rawText: string,
  translate?: TimelineTextTranslate,
): string {
  const text = resolveTimelineText(translate);
  const exactKey = EXACT_PRESENTATION_BADGE_KEYS[rawText];
  return exactKey ? text(exactKey) : rawText;
}
