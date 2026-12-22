import { z } from "zod";
import { BRIDGE_JSON_RPC_ERRORS } from "@get-bb/plugin-sdk/provider-bridge";
import {
  type AcpSessionFork,
  type AcpSessionUpdate,
  experimental_AcpAgentResponseError as AcpAgentResponseError,
} from "@get-bb/plugin-sdk/provider-bridge/acp";

const WORKBUDDY_CONVERSATION_FORK_METHOD = "_codebuddy.ai/conversations/fork";
const WORKBUDDY_CONVERSATION_FORK_ERROR_CODE = -32011;
const WORKBUDDY_SOURCE_LOAD_META: Readonly<Record<string, unknown>> = {
  "codebuddy.ai/suppressReplay": true,
};
const WORKBUDDY_TURN_CHECKPOINT_UPDATE_KINDS = new Set([
  "user_message_chunk",
  "agent_message_chunk",
  "agent_thought_chunk",
  "tool_call",
  "tool_call_update",
  "session_end",
]);

const workBuddyForkResultSchema = z
  .object({
    sessionId: z.string().min(1),
  })
  .passthrough();

const workBuddyPromptCheckpointSchema = z
  .object({
    userMessageId: z.string().optional(),
    _meta: z
      .object({
        "codebuddy.ai/conversationRequestId": z.string().optional(),
        "codebuddy.ai/requestId": z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const workBuddyUpdateCheckpointSchema = z
  .object({
    sessionUpdate: z.string(),
    messageId: z.string().optional(),
    _meta: z
      .object({
        "codebuddy.ai/conversationRequestId": z.string().optional(),
        "codebuddy.ai/requestId": z.string().optional(),
        "codebuddy.ai/messageId": z.string().optional(),
        "codebuddy.ai/parentToolCallId": z.unknown().optional(),
        "codebuddy.ai/memberEvent": z.unknown().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

function nonEmptyTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

function hasMetaFlag(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

function workBuddyCheckpointFromPromptResult(
  result: unknown,
): string | undefined {
  const parsed = workBuddyPromptCheckpointSchema.safeParse(result);
  if (!parsed.success) {
    return undefined;
  }
  return (
    nonEmptyTrimmed(
      parsed.data._meta?.["codebuddy.ai/conversationRequestId"],
    ) ??
    nonEmptyTrimmed(parsed.data._meta?.["codebuddy.ai/requestId"]) ??
    nonEmptyTrimmed(parsed.data.userMessageId)
  );
}

function workBuddyCheckpointFromSessionUpdate(
  update: AcpSessionUpdate,
): string | undefined {
  if (!WORKBUDDY_TURN_CHECKPOINT_UPDATE_KINDS.has(update.sessionUpdate)) {
    return undefined;
  }
  const parsed = workBuddyUpdateCheckpointSchema.safeParse(update);
  if (!parsed.success) {
    return undefined;
  }
  const meta = parsed.data._meta;
  if (
    hasMetaFlag(meta?.["codebuddy.ai/parentToolCallId"]) ||
    hasMetaFlag(meta?.["codebuddy.ai/memberEvent"])
  ) {
    return undefined;
  }
  const requestId =
    nonEmptyTrimmed(meta?.["codebuddy.ai/conversationRequestId"]) ??
    nonEmptyTrimmed(meta?.["codebuddy.ai/requestId"]);
  if (requestId !== undefined) {
    return requestId;
  }
  if (parsed.data.sessionUpdate === "user_message_chunk") {
    return (
      nonEmptyTrimmed(parsed.data.messageId) ??
      nonEmptyTrimmed(meta?.["codebuddy.ai/messageId"])
    );
  }
  return undefined;
}

export const WORKBUDDY_SESSION_FORK: AcpSessionFork = {
  supportsCheckpoint: true,
  requiresSourceOwnership: true,
  sourceLoadMeta: WORKBUDDY_SOURCE_LOAD_META,
  async probe(agent) {
    try {
      await agent.request(
        WORKBUDDY_CONVERSATION_FORK_METHOD,
        {},
        workBuddyForkResultSchema,
      );
      return { fork: true, checkpointFork: true };
    } catch (error) {
      if (error instanceof AcpAgentResponseError) {
        const supported =
          error.code === BRIDGE_JSON_RPC_ERRORS.INVALID_PARAMS ||
          error.code === WORKBUDDY_CONVERSATION_FORK_ERROR_CODE;
        return { fork: supported, checkpointFork: supported };
      }
      throw error;
    }
  },
  async fork(agent, request) {
    const result = await agent.request(
      WORKBUDDY_CONVERSATION_FORK_METHOD,
      {
        sessionId: request.sourceSessionId,
        ...(request.checkpointId === undefined
          ? {}
          : { requestId: request.checkpointId }),
        forkDeadline: Date.now() + request.timeoutMs,
      },
      workBuddyForkResultSchema,
      request.timeoutMs,
    );
    return { sessionId: result.sessionId };
  },
  async discard(agent, request) {
    await agent.request(
      WORKBUDDY_CONVERSATION_FORK_METHOD,
      {
        sessionId: request.sourceSessionId,
        discardSessionId: request.discardSessionId,
      },
      z.unknown(),
      request.timeoutMs,
    );
  },
  checkpointFromPromptResult: workBuddyCheckpointFromPromptResult,
  checkpointFromSessionUpdate: workBuddyCheckpointFromSessionUpdate,
};
