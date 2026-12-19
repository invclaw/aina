import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asStr,
  codeBlock,
  parseRawInput,
  pick,
  textBlock,
  toolCallUpdate,
  toolKind,
} from "../utils";

export function otherUpdate(stepRow: StepRow): SessionUpdate {
  const { stepPayload } = stepRow;
  const toolRun = stepPayload.toolRun;
  const name = toolRun?.call?.namePrimary ?? "";
  const rawInput = parseRawInput(stepRow);

  switch (name) {
    case "manage_task": {
      const action =
        asStr(pick(rawInput, "Action", "action"))?.trim() || "manage";
      const taskId = asStr(pick(rawInput, "TaskId", "taskId"));
      const title = `Manage task ${action}`;
      const content: Record<string, unknown>[] = [];
      if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
        content.push(codeBlock(stepRow.toolOutput.trim()));
      } else if (taskId) {
        content.push(textBlock(`Task: ${taskId}`));
      }
      return toolCallUpdate({ stepRow, title, kind: "other", content });
    }

    case "schedule": {
      const duration = asStr(
        pick(rawInput, "DurationSeconds", "durationSeconds"),
      );
      const prompt = asStr(pick(rawInput, "Prompt", "prompt"))?.trim();
      const title = duration
        ? `Schedule timer (${duration}s)`
        : "Schedule timer";
      const content: Record<string, unknown>[] = [];
      if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
        content.push(codeBlock(stepRow.toolOutput.trim()));
      } else if (prompt) {
        content.push(textBlock(prompt));
      }
      return toolCallUpdate({ stepRow, title, kind: "other", content });
    }

    case "send_message": {
      const message = asStr(pick(rawInput, "Message", "message"))?.trim();
      const title = "Send message to subagent";
      const content: Record<string, unknown>[] = [];
      if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
        content.push(codeBlock(stepRow.toolOutput.trim()));
      } else if (message) {
        content.push(textBlock(message));
      }
      return toolCallUpdate({ stepRow, title, kind: "other", content });
    }

    case "manage_subagents": {
      const action =
        asStr(pick(rawInput, "Action", "action"))?.trim() || "manage";
      const content: Record<string, unknown>[] = [];
      if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
        content.push(codeBlock(stepRow.toolOutput.trim()));
      }
      return toolCallUpdate({
        stepRow,
        title: `Subagents: ${action}`,
        kind: "other",
        content,
      });
    }
  }

  const title =
    asStr(toolRun?.titlePrimary)?.trim() ||
    asStr(pick(rawInput, "toolSummary", "ToolSummary"))?.trim() ||
    asStr(toolRun?.titleSecondary)?.trim() ||
    name ||
    "Tool";

  const content: Record<string, unknown>[] = [];
  if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
    content.push(codeBlock(stepRow.toolOutput.trim()));
  } else if (
    rawInput &&
    typeof rawInput === "object" &&
    !Array.isArray(rawInput)
  ) {
    const {
      toolAction: _toolAction,
      toolSummary: _toolSummary,
      ...rest
    } = rawInput as Record<string, unknown>;
    if (Object.keys(rest).length > 0) {
      content.push(codeBlock(JSON.stringify(rest, null, 2)));
    }
  }

  return toolCallUpdate({ stepRow, title, kind: toolKind(name), content });
}
