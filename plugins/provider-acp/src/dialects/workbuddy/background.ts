import { z } from "zod";
import { LOCAL_BASH_TASK_TYPE } from "@get-bb/plugin-sdk/provider-bridge";
import {
  type AcpToolCallContent,
  type AcpToolCallUpdateEvent,
  type AcpDialectAgent,
  type AcpBackgroundTaskEvent,
  type AcpStopBackgroundTaskResult,
  type AcpSessionUpdate,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import { workBuddyToolNameForEvent } from "./questions.js";

const WORKBUDDY_CANCEL_BACKGROUND_TASK_METHOD =
  "_codebuddy.ai/session/cancelBackgroundTask";

const workBuddyTerminalExitStatusSchema = z
  .object({
    exitCode: z.number().int().nullable().optional(),
    signal: z.string().nullable().optional(),
  })
  .passthrough();

const workBuddyTerminalEndMetaSchema = z
  .object({
    reason: z.string().optional(),
    detail: z.string().optional(),
  })
  .passthrough();

const workBuddyTerminalUpdateSchema = z
  .object({
    sessionUpdate: z.literal("terminal_update"),
    terminalId: z.string().min(1),
    command: z.string().optional(),
    cwd: z.string().optional(),
    exitStatus: workBuddyTerminalExitStatusSchema.optional(),
    _meta: z
      .object({
        "codebuddy.ai": z
          .object({
            end: workBuddyTerminalEndMetaSchema.optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const workBuddyCommandInputSchema = z
  .object({
    command: z.string().optional(),
    description: z.string().optional(),
  })
  .passthrough();

export function workBuddyBackgroundTaskEvent(
  update: AcpSessionUpdate,
): AcpBackgroundTaskEvent | undefined {
  if (update.sessionUpdate !== "terminal_update") {
    return undefined;
  }
  const parsed = workBuddyTerminalUpdateSchema.safeParse(update);
  if (!parsed.success) {
    return undefined;
  }
  const { terminalId, command, exitStatus, _meta } = parsed.data;
  const end = _meta?.["codebuddy.ai"]?.end;
  if (exitStatus !== undefined || end !== undefined) {
    const reason = end?.reason;
    const detail = end?.detail?.trim() || undefined;
    const exitCode = exitStatus?.exitCode ?? null;
    const signal = exitStatus?.signal ?? null;
    if (
      reason === "cancelled-by-user" ||
      reason === "stopped" ||
      reason === "interrupted"
    ) {
      return {
        kind: "completed",
        familyId: terminalId,
        taskStatus: "stopped",
      };
    }
    if (reason === "output-limit" || reason === "sandbox-denied") {
      return {
        kind: "completed",
        familyId: terminalId,
        taskStatus: "failed",
        ...(detail === undefined ? {} : { error: detail }),
      };
    }
    if (exitCode !== null) {
      return exitCode === 0
        ? {
            kind: "completed",
            familyId: terminalId,
            taskStatus: "completed",
          }
        : {
            kind: "completed",
            familyId: terminalId,
            taskStatus: "failed",
            error: detail ?? `Command exited with code ${exitCode}`,
          };
    }
    if (signal !== null) {
      return {
        kind: "completed",
        familyId: terminalId,
        taskStatus: "killed",
        ...(detail === undefined ? {} : { error: detail }),
      };
    }
    if (detail !== undefined) {
      return {
        kind: "completed",
        familyId: terminalId,
        taskStatus: "failed",
        error: detail,
      };
    }
    return {
      kind: "completed",
      familyId: terminalId,
      taskStatus: "completed",
    };
  }
  return {
    kind: "started",
    familyId: terminalId,
    taskType: LOCAL_BASH_TASK_TYPE,
    description: command?.trim() || "Background command",
    stoppable: true,
  };
}

export function workBuddyBackgroundTaskFromToolCall(
  event: AcpToolCallUpdateEvent,
): AcpBackgroundTaskEvent | undefined {
  const terminal = event.content?.find(
    (entry): entry is Extract<AcpToolCallContent, { type: "terminal" }> =>
      entry.type === "terminal" && entry.terminalId.trim().length > 0,
  );
  if (terminal === undefined) {
    return undefined;
  }
  const toolName = workBuddyToolNameForEvent(event);
  if (
    toolName !== "Bash" &&
    toolName !== "PowerShell" &&
    event.kind !== "execute"
  ) {
    return undefined;
  }
  const parsedInput = workBuddyCommandInputSchema.safeParse(event.rawInput);
  const command = parsedInput.success
    ? parsedInput.data.command?.trim() || parsedInput.data.description?.trim()
    : undefined;
  const rawTitle = event.title?.trim();
  const title =
    rawTitle !== undefined &&
    rawTitle.length >= 2 &&
    rawTitle.startsWith("`") &&
    rawTitle.endsWith("`")
      ? rawTitle.slice(1, -1).trim()
      : rawTitle;
  return {
    kind: "started",
    familyId: terminal.terminalId.trim(),
    taskType: LOCAL_BASH_TASK_TYPE,
    description: command || title || "Background command",
    stoppable: true,
    parentToolCallId: event.toolCallId,
  };
}

const workBuddyCancelBackgroundTaskResultSchema = z
  .object({
    outcome: z.enum([
      "cancelled",
      "already_exited",
      "not_found",
      "cancel_failed",
    ]),
    terminalId: z.string().optional(),
  })
  .passthrough();

export async function workBuddyStopBackgroundTask(
  agent: AcpDialectAgent,
  familyId: string,
): Promise<AcpStopBackgroundTaskResult> {
  const result = await agent.request(
    WORKBUDDY_CANCEL_BACKGROUND_TASK_METHOD,
    {
      sessionId: agent.sessionId,
      terminalId: familyId,
    },
    workBuddyCancelBackgroundTaskResultSchema,
  );
  switch (result.outcome) {
    case "cancelled":
      return { outcome: "stopped" };
    case "already_exited":
      return { outcome: "already_exited" };
    case "not_found":
      return { outcome: "not_found" };
    case "cancel_failed":
      return {
        outcome: "failed",
        error: `WorkBuddy failed to cancel background task "${familyId}"`,
      };
  }
}
