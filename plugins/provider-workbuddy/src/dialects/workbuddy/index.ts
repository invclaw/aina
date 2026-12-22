import { z } from "zod";
import {
  type AcpDialect,
  type AcpCompactionOutcome,
  type AcpSessionSteering,
  type AcpContentBlock,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import {
  parseWorkBuddyUserInfo,
  workBuddyModelSupportFromSessionModels,
  workBuddyPromptResultError,
} from "./models.js";
import { workBuddyToolIdentity, workBuddyClassifyToolCall } from "./tools.js";
import { WORKBUDDY_INTERRUPTION_QUESTION } from "./questions.js";
import {
  workBuddyBackgroundTaskEvent,
  workBuddyBackgroundTaskFromToolCall,
  workBuddyStopBackgroundTask,
} from "./background.js";
import { WORKBUDDY_SESSION_FORK } from "./fork.js";

function steerText(prompt: readonly AcpContentBlock[]): string {
  return prompt
    .map((block) => (typeof block["text"] === "string" ? block["text"] : ""))
    .join("\n");
}
const workBuddySteerResultSchema = z
  .object({
    steered: z.boolean(),
    ownerRequestId: z.string().min(1).optional(),
    reason: z.string().min(1).optional(),
  })
  .passthrough();

const WORKBUDDY_STEERING: AcpSessionSteering = {
  takes(prompt) {
    const text = steerText(prompt);
    if (text.trimStart().startsWith("/")) {
      return false;
    }
    return (
      text.trim().length > 0 || prompt.some((block) => block.type === "image")
    );
  },
  async send(agent, message) {
    try {
      const result = await agent.request(
        "session/steer",
        {
          sessionId: agent.sessionId,
          contentBlocks: message.prompt,
        },
        workBuddySteerResultSchema,
      );
      if (result.steered) {
        return "injected";
      }
      return result.reason === "idle" || result.reason === "stale"
        ? "promptRequired"
        : "refused";
    } catch {
      return "refused";
    }
  },
};

const workBuddyCompactResultMetaSchema = z
  .object({
    _meta: z
      .object({
        compact: z
          .object({
            status: z.string().min(1).optional(),
            message: z.string().min(1).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

function workBuddyCompactionOutcome(
  result: unknown,
): AcpCompactionOutcome | undefined {
  const parsed = workBuddyCompactResultMetaSchema.safeParse(result);
  const compact = parsed.success ? parsed.data._meta?.compact : undefined;
  if (compact?.status === "failed")
    return {
      status: "failed",
      error: compact.message?.trim() || "Context compaction failed",
    };
  if (compact?.status === "skipped") {
    return {
      status: "skipped",
      detail: compact.message?.trim() || "Context compaction skipped",
    };
  }
  return undefined;
}

export const workBuddyDialect = {
  id: "workbuddy",
  consumedUpdates: [
    "terminal_update",
    "terminal_output_chunk",
    "interruption_request",
  ],
  toolIdentity: workBuddyToolIdentity,
  classifyToolCall: workBuddyClassifyToolCall,
  maintenance: {
    loginCommand: null,
    readAccount: async ({ request }) => {
      const info = parseWorkBuddyUserInfo(
        await request("_codebuddy.ai/getUserInfo", {}),
      );
      return info.authenticated ? { email: info.accountLabel } : null;
    },
  },
  modelSupportFromSessionModels: workBuddyModelSupportFromSessionModels,
  steering: () => WORKBUDDY_STEERING,
  fork: (capabilities) =>
    capabilities.session.load || capabilities.session.resume
      ? WORKBUDDY_SESSION_FORK
      : undefined,
  promptResultError: workBuddyPromptResultError,
  compactionOutcome: workBuddyCompactionOutcome,
  clientCapabilitiesMeta: ({ hasInjectedUserQuestion }) => ({
    "codebuddy.ai": {
      ...(hasInjectedUserQuestion ? {} : { question: true }),
      terminalOutput: true,
    },
  }),
  interruptionQuestion: WORKBUDDY_INTERRUPTION_QUESTION,
  backgroundTaskEvent: workBuddyBackgroundTaskEvent,
  backgroundTaskFromToolCall: workBuddyBackgroundTaskFromToolCall,
  stopBackgroundTask: workBuddyStopBackgroundTask,
} satisfies AcpDialect;
