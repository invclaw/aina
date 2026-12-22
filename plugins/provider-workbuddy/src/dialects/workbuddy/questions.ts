import { z } from "zod";
import {
  USER_QUESTION_MAX_OPTIONS,
  USER_QUESTION_MAX_QUESTIONS,
  type PendingInteractionUserQuestionQuestion,
  experimental_userQuestionPendingInteractionPayloadSchema as userQuestionPendingInteractionPayloadSchema,
} from "@get-bb/plugin-sdk/provider-bridge";
import {
  type AcpToolCallUpdateEvent,
  type AcpDialectAgent,
  type AcpDialectInterruptionQuestion,
  type AcpDialectQuestionMatch,
  type AcpDialectQuestionOutcome,
  type AcpDialectQuestionResolution,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import {
  workBuddyToolMeta,
  workBuddyAskOptionSchema,
  workBuddyAskInputSchema,
} from "./tools.js";

const WORKBUDDY_ASK_USER_QUESTION_TOOL = "AskUserQuestion";
const WORKBUDDY_RESOLVE_INTERRUPTION_METHOD =
  "_codebuddy.ai/resolveInterruption";
const workBuddyResolveInterruptionResultSchema = z
  .object({
    resolved: z.boolean(),
    queued: z.boolean().optional(),
  })
  .passthrough();

const workBuddyInterruptionRequestPayloadSchema = z
  .object({
    interruptionId: z.string().min(1).optional(),
    toolCallId: z.string().min(1).optional(),
    toolName: z.string().min(1).optional(),
    toolInput: z.unknown().optional(),
  })
  .passthrough();

const workBuddySessionInfoInterruptionMetaSchema = z
  .object({
    "codebuddy.ai/interruptionRequest":
      workBuddyInterruptionRequestPayloadSchema,
  })
  .passthrough();

function parseWorkBuddyRawInput(rawInput: unknown): unknown {
  if (typeof rawInput !== "string") {
    return rawInput;
  }
  try {
    return JSON.parse(rawInput);
  } catch {
    return rawInput;
  }
}

function normalizeWorkBuddyAskOptions(
  rawOptions: readonly z.infer<typeof workBuddyAskOptionSchema>[] | undefined,
): { label: string; description?: string }[] {
  if (rawOptions === undefined) {
    return [];
  }
  const normalized: { label: string; description?: string }[] = [];
  for (const option of rawOptions) {
    if (typeof option === "string") {
      const label = option.trim();
      if (label.length > 0) {
        normalized.push({ label });
      }
      continue;
    }
    const label = option.label.trim();
    if (label.length === 0) {
      continue;
    }
    const description = option.description?.trim();
    normalized.push({
      label,
      ...(description !== undefined && description.length > 0
        ? { description }
        : {}),
    });
  }
  return normalized;
}

async function resolveWorkBuddyInterruption(
  agent: AcpDialectAgent,
  toolCallId: string,
  outcome: AcpDialectQuestionResolution,
): Promise<AcpDialectQuestionOutcome> {
  const params: Record<string, unknown> =
    outcome.kind === "answered"
      ? {
          sessionId: agent.sessionId,
          toolCallId,
          decision: "allow",
          answers: outcome.answers,
        }
      : {
          sessionId: agent.sessionId,
          toolCallId,
          decision: "deny",
        };
  try {
    const result = await agent.request(
      WORKBUDDY_RESOLVE_INTERRUPTION_METHOD,
      params,
      workBuddyResolveInterruptionResultSchema,
    );
    if (
      result.resolved ||
      (outcome.kind === "cancelled" && result.queued === true)
    ) {
      return {
        kind: "resolved",
        allowPermission: outcome.kind === "answered",
      };
    }
    return {
      kind: "unresolved",
      detail: "WorkBuddy had no active pending question to resolve",
    };
  } catch (error) {
    return {
      kind: "unresolved",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

function buildWorkBuddyAskUserQuestionPlan(
  rawToolCallId: string,
  rawInput: unknown,
): AcpDialectQuestionMatch {
  const toolCallId = rawToolCallId.trim();
  const cancel =
    toolCallId.length === 0
      ? undefined
      : async (agent: AcpDialectAgent): Promise<void> => {
          await resolveWorkBuddyInterruption(agent, toolCallId, {
            kind: "cancelled",
          });
        };
  if (toolCallId.length === 0) {
    return {
      kind: "invalid",
      detail: "the AskUserQuestion request is missing toolCallId",
    };
  }
  const parsed = workBuddyAskInputSchema.safeParse(
    parseWorkBuddyRawInput(rawInput),
  );
  if (!parsed.success) {
    return {
      kind: "invalid",
      toolCallId,
      detail: "the AskUserQuestion input is invalid",
      ...(cancel === undefined ? {} : { cancel }),
    };
  }
  if (parsed.data.questions.length > USER_QUESTION_MAX_QUESTIONS) {
    return {
      kind: "invalid",
      toolCallId,
      detail: `bb shows at most ${USER_QUESTION_MAX_QUESTIONS} questions and this request has ${parsed.data.questions.length}`,
      ...(cancel === undefined ? {} : { cancel }),
    };
  }

  const usedIds = new Set<string>();
  const questions: PendingInteractionUserQuestionQuestion[] = [];
  for (const [index, rawQuestion] of parsed.data.questions.entries()) {
    const prompt = rawQuestion.question.trim();
    if (prompt.length === 0) {
      return {
        kind: "invalid",
        toolCallId,
        detail: `AskUserQuestion question ${index + 1} is blank`,
        ...(cancel === undefined ? {} : { cancel }),
      };
    }
    const baseId = rawQuestion.id?.trim() || `q_${index}`;
    const id = usedIds.has(baseId) ? `q_${index}_${usedIds.size}` : baseId;
    usedIds.add(id);
    const shortLabel = rawQuestion.header?.trim();
    const options = normalizeWorkBuddyAskOptions(
      rawQuestion.options ?? rawQuestion.answers,
    );
    if (options.length > USER_QUESTION_MAX_OPTIONS) {
      return {
        kind: "invalid",
        toolCallId,
        detail: `bb shows at most ${USER_QUESTION_MAX_OPTIONS} options per question and "${id}" has ${options.length}`,
        ...(cancel === undefined ? {} : { cancel }),
      };
    }
    questions.push({
      id,
      prompt,
      ...(shortLabel !== undefined && shortLabel.length > 0
        ? { shortLabel }
        : {}),
      multiSelect: rawQuestion.multiSelect === true,
      ...(options.length > 0
        ? {
            options: options.map((option) => ({
              value: option.label,
              label: option.label,
              ...(option.description === undefined
                ? {}
                : { description: option.description }),
            })),
          }
        : {}),
      allowFreeText: true,
      required: parsed.data.questions.length > 1,
    });
  }

  const payload = userQuestionPendingInteractionPayloadSchema.safeParse({
    kind: "user_question",
    questions,
  });
  if (!payload.success) {
    return {
      kind: "invalid",
      toolCallId,
      detail:
        payload.error.issues[0]?.message ??
        "the AskUserQuestion payload could not be shown",
      ...(cancel === undefined ? {} : { cancel }),
    };
  }

  return {
    kind: "question",
    plan: {
      toolCallId,
      payload: payload.data,
      mapResolution(resolution) {
        const answers: Record<string, string> = {};
        for (const question of payload.data.questions) {
          const answer = resolution.answers[question.id];
          const selected = (answer?.selected ?? [])
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0);
          const freeText = answer?.freeText?.trim() || undefined;
          if (!question.multiSelect && selected.length > 1) {
            return {
              kind: "unmappable",
              detail: `multiple choices were selected for single-select question "${question.id}"`,
            };
          }
          if (selected.length > 0) {
            const allowed = new Set(
              (question.options ?? []).map((option) => option.value),
            );
            if (!selected.every((value) => allowed.has(value))) {
              return {
                kind: "unmappable",
                detail: `the answer to "${question.id}" does not match an offered option`,
              };
            }
          }
          const combined = [
            ...selected,
            ...(freeText === undefined ? [] : [freeText]),
          ];
          if (combined.length === 0) {
            return {
              kind: "unmappable",
              detail: `no answer was provided for "${question.id}"`,
            };
          }
          answers[question.prompt] = combined.join(", ");
        }
        return { kind: "answered", answers };
      },
      resolve: (agent, outcome) =>
        resolveWorkBuddyInterruption(agent, toolCallId, outcome),
    },
  };
}

export function workBuddyToolNameForEvent(
  event: AcpToolCallUpdateEvent | undefined,
): string | undefined {
  if (event === undefined) {
    return undefined;
  }
  return workBuddyToolMeta(event)?.["codebuddy.ai/toolName"] ?? event.name;
}

function workBuddyInterruptionToolCallId(
  data: z.infer<typeof workBuddyInterruptionRequestPayloadSchema>,
): string {
  const explicit = data.toolCallId?.trim();
  if (explicit) {
    return explicit;
  }
  const interruptionId = data.interruptionId?.trim();
  if (!interruptionId) {
    return "";
  }
  return interruptionId.startsWith("ir-")
    ? interruptionId.slice(3).trim()
    : interruptionId;
}

export const WORKBUDDY_INTERRUPTION_QUESTION: AcpDialectInterruptionQuestion = {
  fromPermission({ toolCall, startedToolCall }) {
    const toolName =
      workBuddyToolNameForEvent(toolCall) ??
      workBuddyToolNameForEvent(startedToolCall);
    if (toolName !== WORKBUDDY_ASK_USER_QUESTION_TOOL) {
      return undefined;
    }
    const toolCallId =
      toolCall?.toolCallId ?? startedToolCall?.toolCallId ?? "";
    const rawInput = toolCall?.rawInput ?? startedToolCall?.rawInput;
    return buildWorkBuddyAskUserQuestionPlan(toolCallId, rawInput);
  },
  fromSessionUpdate(update) {
    if (update.sessionUpdate === "interruption_request") {
      const parsed =
        workBuddyInterruptionRequestPayloadSchema.safeParse(update);
      if (
        !parsed.success ||
        parsed.data.toolName !== WORKBUDDY_ASK_USER_QUESTION_TOOL
      ) {
        return undefined;
      }
      return buildWorkBuddyAskUserQuestionPlan(
        workBuddyInterruptionToolCallId(parsed.data),
        parsed.data.toolInput,
      );
    }
    if (update.sessionUpdate === "session_info_update") {
      const parsedMeta = workBuddySessionInfoInterruptionMetaSchema.safeParse(
        update["_meta"],
      );
      if (!parsedMeta.success) {
        return undefined;
      }
      const req = parsedMeta.data["codebuddy.ai/interruptionRequest"];
      if (req.toolName !== WORKBUDDY_ASK_USER_QUESTION_TOOL) {
        return undefined;
      }
      return buildWorkBuddyAskUserQuestionPlan(
        workBuddyInterruptionToolCallId(req),
        req.toolInput,
      );
    }
    return undefined;
  },
};
