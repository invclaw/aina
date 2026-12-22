import { z } from "zod";
import {
  type AcpNativeModelSupport,
  experimental_buildAcpNativeReasoningSupport as buildAcpNativeReasoningSupport,
} from "@get-bb/plugin-sdk/provider-bridge/acp";

const workBuddyUserInfoSchema = z
  .object({
    userInfo: z
      .object({
        userId: z.string().optional(),
        userName: z.string().nullish(),
        userNickname: z.string().nullish(),
        enterpriseName: z.string().nullish(),
        accessToken: z.string().nullish(),
        token: z.string().nullish(),
      })
      .passthrough()
      .nullish(),
  })
  .passthrough();

function formatUserLabel(info: {
  userName?: string | null;
  userNickname?: string | null;
  enterpriseName?: string | null;
}): string | null {
  const candidates = [info.userNickname, info.userName, info.enterpriseName];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function parseWorkBuddyUserInfo(raw: unknown): {
  authenticated: boolean;
  accountLabel: string | null;
} {
  const parsed = workBuddyUserInfoSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.userInfo) {
    return { authenticated: false, accountLabel: null };
  }
  const info = parsed.data.userInfo;
  const hasToken =
    (typeof info.accessToken === "string" &&
      info.accessToken.trim().length > 0) ||
    (typeof info.token === "string" && info.token.trim().length > 0);
  if (!hasToken) {
    return { authenticated: false, accountLabel: null };
  }
  return {
    authenticated: true,
    accountLabel: formatUserLabel(info),
  };
}

const workBuddyEffortOptionSchema = z
  .object({
    value: z.string().min(1),
    name: z.string().nullish(),
    description: z.string().nullish(),
  })
  .passthrough();

const workBuddyModelMetaSchema = z
  .object({
    supportsReasoning: z.boolean().nullish(),
    effortOptions: z.array(workBuddyEffortOptionSchema).nullish(),
  })
  .passthrough();

const workBuddySessionModelsSchema = z
  .object({
    availableModels: z.array(
      z
        .object({
          modelId: z.string().min(1),
          _meta: workBuddyModelMetaSchema.nullish(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

export function workBuddyModelSupportFromSessionModels(
  models: unknown,
): ReadonlyMap<string, AcpNativeModelSupport> {
  const parsed = workBuddySessionModelsSchema.safeParse(models);
  const supportByModel = new Map<string, AcpNativeModelSupport>();
  if (!parsed.success) {
    return supportByModel;
  }
  for (const model of parsed.data.availableModels) {
    const meta = model._meta;
    if (meta === null || meta === undefined) {
      continue;
    }
    if (meta.supportsReasoning === false) {
      supportByModel.set(model.modelId, {
        ...buildAcpNativeReasoningSupport({
          id: "thought_level",
          category: "thought_level",
          type: "select",
          options: [],
        }),
        supportedServiceTiers: [],
      });
      continue;
    }
    const efforts = meta.effortOptions;
    if (!efforts || efforts.length === 0) {
      continue;
    }
    const currentValue =
      efforts.find((effort) => effort.value === "medium")?.value ??
      efforts[0]?.value;
    supportByModel.set(model.modelId, {
      ...buildAcpNativeReasoningSupport({
        id: "thought_level",
        category: "thought_level",
        type: "select",
        ...(currentValue === undefined ? {} : { currentValue }),
        options: efforts.map((effort) => ({
          value: effort.value,
          ...(effort.name ? { name: effort.name } : {}),
          ...(effort.description ? { description: effort.description } : {}),
        })),
      }),
      supportedServiceTiers: [],
    });
  }
  return supportByModel;
}

const workBuddyPromptErrorMetaSchema = z
  .object({
    _meta: z
      .object({
        "codebuddy.ai/errorMessage": z.string().min(1).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const workBuddyErrorPayloadSchema = z
  .object({
    message: z.string().min(1).optional(),
    data: z
      .object({
        details: z.string().min(1).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function workBuddyPromptResultError(
  result: unknown,
): string | undefined {
  const parsed = workBuddyPromptErrorMetaSchema.safeParse(result);
  if (!parsed.success) {
    return undefined;
  }
  const raw = parsed.data._meta?.["codebuddy.ai/errorMessage"]?.trim();
  if (!raw) {
    return undefined;
  }
  try {
    const payload = workBuddyErrorPayloadSchema.safeParse(JSON.parse(raw));
    if (payload.success) {
      const details = payload.data.data?.details?.trim();
      if (details) return details;
      const message = payload.data.message?.trim();
      if (message) return message;
    }
  } catch {
    return raw;
  }
  return raw;
}
