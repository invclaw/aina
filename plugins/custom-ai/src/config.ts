import type { PluginAiServiceStatus } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const CUSTOM_AI_SERVICE_ID = "custom";
export const CUSTOM_AI_DISPLAY_NAME = "Custom AI";

export const CUSTOM_AI_PROTOCOLS = [
  "openai-chat",
  "openai-responses",
  "anthropic",
  "gemini",
] as const;

export type CustomAiProtocol = (typeof CUSTOM_AI_PROTOCOLS)[number];

export const customAiProtocolSchema = z.enum(CUSTOM_AI_PROTOCOLS);

export const CUSTOM_AI_PROTOCOL_LABELS: Readonly<
  Record<CustomAiProtocol, string>
> = {
  "openai-chat": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  anthropic: "Anthropic Messages",
  gemini: "Google Gemini",
};

export const DEFAULT_BASE_URLS: Readonly<Record<CustomAiProtocol, string>> = {
  "openai-chat": "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export const MIN_MAX_TOKENS = 16;
export const MAX_MAX_TOKENS = 4096;
export const DEFAULT_MAX_TOKENS = 200;

const MAX_BASE_URL_CHARS = 2048;
const MAX_MODEL_CHARS = 256;
const MAX_API_KEY_CHARS = 4096;

export const CUSTOM_AI_CONFIGURE_HINT =
  "Settings → Plugins → Custom AI or `bb custom-ai configure`";

export function validateOptionalBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_BASE_URL_CHARS) {
    return `Base URL must be at most ${MAX_BASE_URL_CHARS} characters`;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "Base URL must be a valid http:// or https:// URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "Base URL must start with http:// or https://";
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return "Base URL must not embed credentials; put the key in the API key setting";
  }
  return null;
}

export const baseUrlSettingSchema = z.string().superRefine((value, ctx) => {
  const issue = validateOptionalBaseUrl(value);
  if (issue !== null) {
    ctx.addIssue({ code: "custom", message: issue });
  }
});

export const modelSettingSchema = z
  .string()
  .max(
    MAX_MODEL_CHARS,
    `Model name must be at most ${MAX_MODEL_CHARS} characters`,
  );

export const apiKeySettingSchema = z
  .string()
  .max(
    MAX_API_KEY_CHARS,
    `API key must be at most ${MAX_API_KEY_CHARS} characters`,
  );

export const maxTokensSettingSchema = z
  .number()
  .int("Max output tokens must be a whole number")
  .min(MIN_MAX_TOKENS, `Max output tokens must be at least ${MIN_MAX_TOKENS}`)
  .max(MAX_MAX_TOKENS, `Max output tokens must be at most ${MAX_MAX_TOKENS}`);

export interface CustomAiSettings {
  protocol: CustomAiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
}

export interface ResolvedCustomAiConfig {
  protocol: CustomAiProtocol;
  baseUrl: string;
  apiKey: string | null;
  model: string;
  maxTokens: number;
  loopback: boolean;
}

export type CustomAiConfigEvaluation =
  | {
      ready: true;
      status: Extract<PluginAiServiceStatus, { ready: true }>;
      resolved: ResolvedCustomAiConfig;
    }
  | {
      ready: false;
      status: Extract<PluginAiServiceStatus, { ready: false }>;
      effectiveBaseUrl: string | null;
      loopback: boolean;
    };

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (
    normalized === "localhost" ||
    normalized === "::1" ||
    normalized === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(normalized);
  if (ipv4 === null) return false;
  const octets = ipv4.slice(1).map((part) => Number(part));
  return (
    octets.every((octet) => octet >= 0 && octet <= 255) && octets[0] === 127
  );
}

export function isLoopbackBaseUrl(urlString: string): boolean {
  try {
    return isLoopbackHostname(new URL(urlString).hostname);
  } catch {
    return false;
  }
}

export function parseProtocol(value: string): CustomAiProtocol {
  const parsed = customAiProtocolSchema.safeParse(value);
  return parsed.success ? parsed.data : "openai-chat";
}

export function resolveEffectiveBaseUrl(
  protocol: CustomAiProtocol,
  configuredBaseUrl: string,
): string {
  const trimmed = configuredBaseUrl.trim();
  return trimmed.length > 0 ? trimmed : DEFAULT_BASE_URLS[protocol];
}

export function evaluateCustomAiConfig(
  settings: CustomAiSettings,
): CustomAiConfigEvaluation {
  const baseUrlIssue = validateOptionalBaseUrl(settings.baseUrl);
  if (baseUrlIssue !== null) {
    return {
      ready: false,
      status: { ready: false, message: baseUrlIssue },
      effectiveBaseUrl: null,
      loopback: false,
    };
  }
  const effectiveBaseUrl = resolveEffectiveBaseUrl(
    settings.protocol,
    settings.baseUrl,
  );
  const loopback = isLoopbackBaseUrl(effectiveBaseUrl);
  const model = settings.model.trim();
  if (model.length === 0) {
    return {
      ready: false,
      status: {
        ready: false,
        message: `Set a model in ${CUSTOM_AI_CONFIGURE_HINT}`,
      },
      effectiveBaseUrl,
      loopback,
    };
  }
  const apiKey = settings.apiKey.trim();
  if (apiKey.length === 0 && !loopback) {
    return {
      ready: false,
      status: {
        ready: false,
        message: `Add an API key in ${CUSTOM_AI_CONFIGURE_HINT}`,
      },
      effectiveBaseUrl,
      loopback,
    };
  }
  const maxTokens = maxTokensSettingSchema.safeParse(settings.maxTokens).success
    ? settings.maxTokens
    : DEFAULT_MAX_TOKENS;
  return {
    ready: true,
    status: { ready: true },
    resolved: {
      protocol: settings.protocol,
      baseUrl: effectiveBaseUrl,
      apiKey: apiKey.length > 0 ? apiKey : null,
      model,
      maxTokens,
      loopback,
    },
  };
}
