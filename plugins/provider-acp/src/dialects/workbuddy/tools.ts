import { z } from "zod";
import {
  type DeltaItemShape,
  experimental_presentationTitle as presentationTitle,
  experimental_withTitle as withTitle,
  experimental_searchPresentation as searchPresentation,
} from "@get-bb/plugin-sdk/provider-bridge";
import {
  type AcpClassifiedToolCall,
  type AcpToolIdentity,
  type AcpToolCallUpdateEvent,
  type AcpToolKind,
  experimental_acpToolItem as acpToolItem,
  experimental_delegationPresentation as delegationPresentation,
} from "@get-bb/plugin-sdk/provider-bridge/acp";

const workBuddyToolMetaSchema = z
  .object({
    "codebuddy.ai/toolName": z.string().min(1).optional(),
    "codebuddy.ai/isSubagent": z.boolean().optional(),
    "codebuddy.ai/subagentType": z.string().min(1).nullish(),
    "codebuddy.ai/isBackground": z.boolean().optional(),
    "codebuddy.ai/memberName": z.string().min(1).nullish(),
    "codebuddy.ai/description": z.string().nullish(),
  })
  .passthrough();

const WORKBUDDY_TOOL_KINDS: Readonly<Record<string, AcpToolKind>> = {
  Read: "read",
  LS: "read",
  NotebookRead: "read",
  Write: "edit",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Bash: "execute",
  PowerShell: "execute",
  BashOutput: "execute",
  KillShell: "execute",
  Glob: "search",
  Grep: "search",
  WebSearch: "search",
  WebFetch: "fetch",
  TodoWrite: "think",
};

export function workBuddyToolMeta(event: AcpToolCallUpdateEvent) {
  const parsed = workBuddyToolMetaSchema.safeParse(event["_meta"]);
  return parsed.success ? parsed.data : undefined;
}

export function workBuddyToolIdentity(
  event: AcpToolCallUpdateEvent,
): AcpToolIdentity | undefined {
  const meta = workBuddyToolMeta(event);
  const name = meta?.["codebuddy.ai/toolName"];
  if (name === undefined) {
    return undefined;
  }
  const kind = WORKBUDDY_TOOL_KINDS[name];
  return {
    name,
    ...(kind === undefined ? {} : { kind }),
  };
}

const workBuddySubagentInputSchema = z
  .object({
    description: z.string().optional(),
    prompt: z.string().optional(),
    subagent_type: z.string().optional(),
    name: z.string().optional(),
    run_in_background: z.boolean().optional(),
  })
  .passthrough();

const workBuddyWebSearchInputSchema = z
  .object({
    query: z.string().min(1),
  })
  .passthrough();

export function workBuddyClassifyToolCall(
  event: AcpToolCallUpdateEvent,
): AcpClassifiedToolCall | undefined {
  const meta = workBuddyToolMeta(event);
  const name = meta?.["codebuddy.ai/toolName"] ?? event.name;

  if (name === "AskUserQuestion") {
    const parsed = workBuddyAskInputSchema.safeParse(event.rawInput);
    const question = parsed.success
      ? parsed.data.questions?.[0]?.question
      : undefined;
    return acpToolItem(
      event,
      "AskUserQuestion",
      withTitle(
        {
          label: {
            pending: "Asking a question",
            completed: "Asked a question",
          },
          icon: { glyph: "MessageQuestion" },
        },
        question === undefined ? undefined : presentationTitle(question),
      ),
    );
  }

  if (meta?.["codebuddy.ai/isSubagent"] === true || name === "Agent") {
    const parsed = workBuddySubagentInputSchema.safeParse(event.rawInput);
    const input = parsed.success ? parsed.data : undefined;
    const memberName =
      meta?.["codebuddy.ai/memberName"]?.trim() || input?.name?.trim();
    const subagentType =
      meta?.["codebuddy.ai/subagentType"]?.trim() ||
      input?.subagent_type?.trim();
    const description =
      meta?.["codebuddy.ai/description"]?.trim() || input?.description?.trim();
    const background =
      meta?.["codebuddy.ai/isBackground"] === true ||
      input?.run_in_background === true;
    const label =
      description ||
      (memberName ? `@${memberName}` : undefined) ||
      input?.prompt?.trim() ||
      event.title?.trim() ||
      "Subagent";
    const detail =
      memberName && subagentType
        ? `@${memberName} · ${subagentType}`
        : (subagentType ?? (memberName ? `@${memberName}` : undefined));
    const shape: DeltaItemShape = {
      type: "delegation",
      childRef: event.toolCallId,
      label,
      background,
    };
    return {
      item: shape,
      presentation: delegationPresentation({
        label,
        ...(detail === undefined ? {} : { detail }),
      }),
    };
  }

  if (name === "WebSearch") {
    const parsed = workBuddyWebSearchInputSchema.safeParse(event.rawInput);
    if (parsed.success) {
      return {
        item: { type: "search", mode: "content", query: parsed.data.query },
        presentation: searchPresentation({
          mode: "content",
          query: parsed.data.query,
        }),
      };
    }
  }

  return undefined;
}

export const workBuddyAskOptionSchema = z.union([
  z.string(),
  z
    .object({
      label: z.string(),
      description: z.string().optional(),
    })
    .passthrough(),
]);

const workBuddyAskQuestionSchema = z
  .object({
    id: z.string().optional(),
    question: z.string(),
    header: z.string().optional(),
    multiSelect: z.boolean().optional(),
    options: z.array(workBuddyAskOptionSchema).optional(),
    answers: z.array(workBuddyAskOptionSchema).optional(),
  })
  .passthrough();

export const workBuddyAskInputSchema = z
  .object({
    questions: z.array(workBuddyAskQuestionSchema).min(1),
  })
  .passthrough();
