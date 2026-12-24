import {
  PluginCliError,
  cliCommand,
  defineCli,
  defineRpcContract,
  type BbPluginApi,
  type PluginAiServiceStatus,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import { completeWithCustomAi, type FetchLike } from "./client.js";
import {
  CUSTOM_AI_DISPLAY_NAME,
  CUSTOM_AI_PROTOCOLS,
  CUSTOM_AI_PROTOCOL_LABELS,
  CUSTOM_AI_SERVICE_ID,
  DEFAULT_BASE_URLS,
  DEFAULT_MAX_TOKENS,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  apiKeySettingSchema,
  baseUrlSettingSchema,
  customAiProtocolSchema,
  evaluateCustomAiConfig,
  maxTokensSettingSchema,
  modelSettingSchema,
  parseProtocol,
  type CustomAiProtocol,
  type CustomAiSettings,
} from "./config.js";

const CLI_TEST_TIMEOUT_MS = 8_000;
const SAMPLE_TEST_PROMPT =
  "Reply with only a concise 3-5 word coding task title for: Add a dark mode toggle to the settings page.";

const JSON_OPTION = {
  type: "boolean",
  description: "Emit machine-readable JSON",
} as const;

const statusSchema = z.discriminatedUnion("ready", [
  z.object({ ready: z.literal(true) }),
  z.object({ ready: z.literal(false), message: z.string() }),
]);

export const customAiOverviewSchema = z.object({
  serviceId: z.literal(CUSTOM_AI_SERVICE_ID),
  protocol: customAiProtocolSchema,
  baseUrl: z.string(),
  effectiveBaseUrl: z.string().nullable(),
  model: z.string(),
  maxTokens: z.number().int(),
  apiKeyConfigured: z.boolean(),
  loopback: z.boolean(),
  status: statusSchema,
});

export type CustomAiOverview = z.infer<typeof customAiOverviewSchema>;

export const customAiRpcContract = defineRpcContract({
  overview: {
    experimental_description:
      "Read the redacted Custom AI endpoint configuration and readiness status.",
    input: z.null(),
    output: customAiOverviewSchema,
  },
});

function formatOverviewText(overview: CustomAiOverview): string {
  const endpoint =
    overview.effectiveBaseUrl === null
      ? `${overview.baseUrl} (invalid)`
      : overview.baseUrl.length === 0
        ? `${overview.effectiveBaseUrl} (default)`
        : overview.effectiveBaseUrl;
  const authLine = overview.apiKeyConfigured
    ? "configured"
    : overview.loopback
      ? "not set (optional for loopback)"
      : "missing";
  const readiness = overview.status.ready
    ? "Ready"
    : `Not ready: ${overview.status.message}`;
  return [
    `Protocol: ${CUSTOM_AI_PROTOCOL_LABELS[overview.protocol]} (${overview.protocol})`,
    `Base URL: ${endpoint}`,
    `Model: ${overview.model || "<unset>"}`,
    `API key: ${authLine}`,
    `Max output tokens: ${overview.maxTokens}`,
    readiness,
  ].join("\n");
}

function linkTimeoutSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; dispose(): void; timedOut(): boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  timer.unref();
  const onParentAbort = (): void => controller.abort(parent?.reason);
  if (parent?.aborted) {
    onParentAbort();
  } else {
    parent?.addEventListener("abort", onParentAbort, { once: true });
  }
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

export interface CustomAiPluginDeps {
  fetchFn?: FetchLike;
}

export function createCustomAiPlugin(
  deps: CustomAiPluginDeps = {},
): (bb: BbPluginApi) => Promise<void> {
  return async function customAiPlugin(bb: BbPluginApi): Promise<void> {
    const settings = bb.settings.define({
      protocol: {
        type: "select",
        label: "API protocol",
        description:
          "HTTP wire format used for thread titles and commit messages.",
        options: [...CUSTOM_AI_PROTOCOLS],
        experimental_optionLabels: { ...CUSTOM_AI_PROTOCOL_LABELS },
        default: "openai-chat",
      },
      baseUrl: {
        type: "string",
        label: "Base URL",
        description: `Optional API base URL (for example http://127.0.0.1:11434/v1 or an OpenAI-compatible gateway). Leave empty for the protocol default (${DEFAULT_BASE_URLS["openai-chat"]}).`,
        experimental_schema: baseUrlSettingSchema,
        default: "",
      },
      apiKey: {
        type: "string",
        label: "API key",
        description:
          "Stored as a server-only secret. Optional for loopback URLs such as local Ollama or vLLM.",
        secret: true,
        experimental_schema: apiKeySettingSchema,
        default: "",
      },
      model: {
        type: "string",
        label: "Model",
        description:
          "Fast, low-cost model identifier for titles and commit messages (for example gpt-4o-mini, deepseek-chat, claude-haiku-4-5, or gemini-2.5-flash).",
        experimental_schema: modelSettingSchema,
        default: "",
      },
      maxTokens: {
        type: "number",
        label: "Max output tokens",
        description: `Maximum output tokens requested per helper task (${MIN_MAX_TOKENS}-${MAX_MAX_TOKENS}).`,
        experimental_schema: maxTokensSettingSchema,
        default: DEFAULT_MAX_TOKENS,
      },
    });

    function normalizeSettings(
      raw: Awaited<ReturnType<typeof settings.get>>,
    ): CustomAiSettings {
      return {
        protocol: parseProtocol(raw.protocol),
        baseUrl: raw.baseUrl,
        apiKey: raw.apiKey,
        model: raw.model,
        maxTokens: raw.maxTokens,
      };
    }

    let current: CustomAiSettings = normalizeSettings(await settings.get());
    settings.onChange((next) => {
      current = normalizeSettings(next);
    });

    function buildOverview(values: CustomAiSettings): CustomAiOverview {
      const evaluated = evaluateCustomAiConfig(values);
      return {
        serviceId: CUSTOM_AI_SERVICE_ID,
        protocol: values.protocol,
        baseUrl: values.baseUrl.trim(),
        effectiveBaseUrl: evaluated.ready
          ? evaluated.resolved.baseUrl
          : evaluated.effectiveBaseUrl,
        model: values.model.trim(),
        maxTokens: values.maxTokens,
        apiKeyConfigured: values.apiKey.trim().length > 0,
        loopback: evaluated.ready
          ? evaluated.resolved.loopback
          : evaluated.loopback,
        status: evaluated.status,
      };
    }

    async function status(): Promise<PluginAiServiceStatus> {
      return evaluateCustomAiConfig(current).status;
    }

    async function complete(
      prompt: string,
      options: { signal: AbortSignal },
    ): Promise<string> {
      const evaluated = evaluateCustomAiConfig(current);
      if (!evaluated.ready) {
        throw new Error(evaluated.status.message);
      }
      return completeWithCustomAi({
        config: evaluated.resolved,
        prompt,
        signal: options.signal,
        ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
      });
    }

    bb.experimental_aiServices.register({
      id: CUSTOM_AI_SERVICE_ID,
      displayName: CUSTOM_AI_DISPLAY_NAME,
      complete,
      status,
    });

    bb.rpc.register(customAiRpcContract, {
      overview: () => buildOverview(current),
    });

    bb.cli.register(
      defineCli({
        name: "custom-ai",
        summary:
          "Configure and test the Custom AI service for thread titles and commit messages",
        description:
          "Custom AI registers the `custom` AI service backed by any OpenAI-compatible, Anthropic, or Gemini HTTP API. Select it with `bb settings ai-services set thread-title custom` or keep Automatic enabled.",
        commands: {
          status: cliCommand({
            summary:
              "Show the current Custom AI endpoint, model, and readiness (never prints the API key)",
            options: { json: JSON_OPTION },
            run(input) {
              const overview = buildOverview(current);
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(overview)
                  : formatOverviewText(overview),
              };
            },
          }),
          configure: cliCommand({
            summary: "Update Custom AI protocol, endpoint, model, or API key",
            options: {
              protocol: {
                type: "enum",
                values: CUSTOM_AI_PROTOCOLS,
                description:
                  "HTTP API protocol (openai-chat, openai-responses, anthropic, gemini)",
              },
              "base-url": {
                type: "string",
                aliases: ["url"],
                description: "Custom HTTP/HTTPS base URL",
              },
              "clear-base-url": {
                type: "boolean",
                description: "Reset base URL to the selected protocol default",
              },
              model: {
                type: "string",
                description: "Model identifier sent to the API",
              },
              "clear-model": {
                type: "boolean",
                description: "Clear the configured model",
              },
              "api-key": {
                type: "string",
                stdin: true,
                description:
                  "API key stored as a server secret (prefer --api-key-stdin to keep it out of process args)",
              },
              "clear-api-key": {
                type: "boolean",
                description: "Remove the stored API key",
              },
              "max-tokens": {
                type: "integer",
                min: MIN_MAX_TOKENS,
                max: MAX_MAX_TOKENS,
                description: `Maximum output tokens (${MIN_MAX_TOKENS}-${MAX_MAX_TOKENS})`,
              },
              json: JSON_OPTION,
            },
            constraints: [
              { kind: "at-most-one", options: ["base-url", "clear-base-url"] },
              { kind: "at-most-one", options: ["model", "clear-model"] },
              { kind: "at-most-one", options: ["api-key", "clear-api-key"] },
            ],
            async run(input) {
              const patch: Partial<{
                protocol: CustomAiProtocol;
                baseUrl: string;
                apiKey: string;
                model: string;
                maxTokens: number;
              }> = {};

              if (input.options.protocol !== undefined) {
                patch.protocol = input.options.protocol;
              }
              if (input.options["clear-base-url"]) {
                patch.baseUrl = "";
              } else if (input.options["base-url"] !== undefined) {
                patch.baseUrl = input.options["base-url"].trim();
              }
              if (input.options["clear-model"]) {
                patch.model = "";
              } else if (input.options.model !== undefined) {
                patch.model = input.options.model.trim();
              }
              if (input.options["clear-api-key"]) {
                patch.apiKey = "";
              } else if (input.options["api-key"] !== undefined) {
                patch.apiKey = input.options["api-key"].trim();
              }
              if (input.options["max-tokens"] !== undefined) {
                patch.maxTokens = input.options["max-tokens"];
              }

              if (Object.keys(patch).length === 0) {
                throw new PluginCliError(
                  "No settings were provided to update",
                  {
                    code: "missing_changes",
                    hint: "Pass at least one option such as --protocol, --base-url, --model, --api-key-stdin, or --max-tokens.",
                  },
                );
              }

              try {
                current = normalizeSettings(
                  await settings.experimental_set(patch),
                );
              } catch (error) {
                throw new PluginCliError(
                  error instanceof Error
                    ? error.message
                    : "Invalid Custom AI settings",
                  { code: "invalid_settings" },
                );
              }
              const overview = buildOverview(current);
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(overview)
                  : formatOverviewText(overview),
              };
            },
          }),
          test: cliCommand({
            summary:
              "Send a sample completion request to verify Custom AI works",
            options: {
              prompt: {
                type: "string",
                description: "Optional custom prompt to send",
              },
              json: JSON_OPTION,
            },
            async run(input, ctx) {
              const evaluated = evaluateCustomAiConfig(current);
              if (!evaluated.ready) {
                throw new PluginCliError(evaluated.status.message, {
                  code: "not_configured",
                  hint: "Configure Custom AI with `bb custom-ai configure --model <id> --api-key-stdin`.",
                });
              }
              const startedAt = Date.now();
              const link = linkTimeoutSignal(ctx.signal, CLI_TEST_TIMEOUT_MS);
              try {
                const text = await completeWithCustomAi({
                  config: evaluated.resolved,
                  prompt: input.options.prompt?.trim() || SAMPLE_TEST_PROMPT,
                  signal: link.signal,
                  ...(deps.fetchFn === undefined
                    ? {}
                    : { fetchFn: deps.fetchFn }),
                });
                const durationMs = Date.now() - startedAt;
                const payload = {
                  ok: true,
                  protocol: evaluated.resolved.protocol,
                  baseUrl: evaluated.resolved.baseUrl,
                  model: evaluated.resolved.model,
                  text,
                  durationMs,
                };
                return {
                  exitCode: 0,
                  stdout: input.options.json
                    ? JSON.stringify(payload)
                    : `${CUSTOM_AI_DISPLAY_NAME} (${durationMs}ms): ${text}`,
                };
              } catch (error) {
                const message = link.timedOut()
                  ? `Timed out after ${CLI_TEST_TIMEOUT_MS}ms`
                  : error instanceof Error
                    ? error.message
                    : "Request failed";
                throw new PluginCliError(message, {
                  code: link.timedOut() ? "timeout" : "request_failed",
                  hint: "Verify the protocol, base URL, model, and API key with `bb custom-ai status`.",
                });
              } finally {
                link.dispose();
              }
            },
          }),
          reset: cliCommand({
            summary: "Clear all Custom AI settings and remove the stored key",
            options: { json: JSON_OPTION },
            async run(input) {
              current = normalizeSettings(
                await settings.experimental_set({
                  protocol: "openai-chat",
                  baseUrl: "",
                  apiKey: "",
                  model: "",
                  maxTokens: DEFAULT_MAX_TOKENS,
                }),
              );
              const overview = buildOverview(current);
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(overview)
                  : "Custom AI settings reset.",
              };
            },
          }),
        },
      }),
    );
  };
}

export default createCustomAiPlugin();
