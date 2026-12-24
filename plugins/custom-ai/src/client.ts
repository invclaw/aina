import { z } from "zod";
import type { CustomAiProtocol, ResolvedCustomAiConfig } from "./config.js";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

const SYSTEM_INSTRUCTION =
  "Follow the user prompt. Reply with only the requested text, without quotes or commentary.";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_ERROR_BYTES = 8 * 1024;
const MAX_ERROR_MESSAGE_CHARS = 400;

const openAiChatResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z
              .union([
                z.string(),
                z.array(
                  z.object({
                    type: z.string().optional(),
                    text: z.string().optional(),
                  }),
                ),
                z.null(),
              ])
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const openAiResponsesSchema = z.object({
  output_text: z.string().optional(),
  output: z
    .array(
      z.object({
        type: z.string().optional(),
        content: z
          .array(
            z.object({
              type: z.string().optional(),
              text: z.string().optional(),
              output_text: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

const anthropicResponseSchema = z.object({
  content: z
    .array(
      z.object({
        type: z.string(),
        text: z.string().optional(),
      }),
    )
    .optional(),
});

const geminiResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                }),
              )
              .optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

function appendUrlPath(baseUrl: string, suffix: string): string {
  const url = new URL(baseUrl);
  const basePath = url.pathname.replace(/\/+$/u, "");
  if (!basePath.endsWith(suffix)) {
    url.pathname = `${basePath}${suffix}`;
  }
  return url.toString();
}

function normalizeGeminiModelPath(model: string): string {
  const stripped = model.startsWith("models/")
    ? model.slice("models/".length)
    : model;
  return `/models/${encodeURIComponent(stripped)}:generateContent`;
}

export function buildCompletionUrl(
  protocol: CustomAiProtocol,
  baseUrl: string,
  model: string,
): string {
  switch (protocol) {
    case "openai-chat":
      return appendUrlPath(baseUrl, "/chat/completions");
    case "openai-responses":
      return appendUrlPath(baseUrl, "/responses");
    case "anthropic":
      return appendUrlPath(baseUrl, "/messages");
    case "gemini": {
      const url = new URL(baseUrl);
      const basePath = url.pathname.replace(/\/+$/u, "");
      if (basePath.endsWith(":generateContent")) {
        return url.toString();
      }
      url.pathname = `${basePath}${normalizeGeminiModelPath(model)}`;
      return url.toString();
    }
  }
}

export interface BuiltCompletionRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export function buildCompletionRequest(
  config: ResolvedCustomAiConfig,
  prompt: string,
): BuiltCompletionRequest {
  const url = buildCompletionUrl(config.protocol, config.baseUrl, config.model);
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
  };

  switch (config.protocol) {
    case "openai-chat":
      if (config.apiKey !== null) {
        headers.authorization = `Bearer ${config.apiKey}`;
      }
      return {
        url,
        headers,
        body: {
          model: config.model,
          messages: [
            { role: "system", content: SYSTEM_INSTRUCTION },
            { role: "user", content: prompt },
          ],
          max_tokens: config.maxTokens,
        },
      };
    case "openai-responses":
      if (config.apiKey !== null) {
        headers.authorization = `Bearer ${config.apiKey}`;
      }
      return {
        url,
        headers,
        body: {
          model: config.model,
          instructions: SYSTEM_INSTRUCTION,
          input: prompt,
          max_output_tokens: config.maxTokens,
          store: false,
        },
      };
    case "anthropic":
      if (config.apiKey !== null) {
        headers["x-api-key"] = config.apiKey;
      }
      headers["anthropic-version"] = ANTHROPIC_VERSION;
      return {
        url,
        headers,
        body: {
          model: config.model,
          system: SYSTEM_INSTRUCTION,
          max_tokens: config.maxTokens,
          messages: [{ role: "user", content: prompt }],
        },
      };
    case "gemini":
      if (config.apiKey !== null) {
        headers["x-goog-api-key"] = config.apiKey;
      }
      return {
        url,
        headers,
        body: {
          systemInstruction: {
            parts: [{ text: SYSTEM_INSTRUCTION }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }],
            },
          ],
          generationConfig: {
            maxOutputTokens: config.maxTokens,
          },
        },
      };
  }
}

export function extractCompletionText(
  protocol: CustomAiProtocol,
  payload: unknown,
): string | null {
  switch (protocol) {
    case "openai-chat": {
      const parsed = openAiChatResponseSchema.safeParse(payload);
      if (!parsed.success) return null;
      const content = parsed.data.choices?.[0]?.message?.content;
      if (typeof content === "string") {
        const trimmed = content.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      if (Array.isArray(content)) {
        const joined = content
          .map((part) => (typeof part.text === "string" ? part.text : ""))
          .join("")
          .trim();
        return joined.length > 0 ? joined : null;
      }
      return null;
    }
    case "openai-responses": {
      const parsed = openAiResponsesSchema.safeParse(payload);
      if (!parsed.success) return null;
      if (
        typeof parsed.data.output_text === "string" &&
        parsed.data.output_text.trim().length > 0
      ) {
        return parsed.data.output_text.trim();
      }
      const joined = (parsed.data.output ?? [])
        .flatMap((item) => item.content ?? [])
        .filter((part) => part.type === "output_text" || part.type === "text")
        .map((part) => part.text ?? part.output_text ?? "")
        .join("")
        .trim();
      return joined.length > 0 ? joined : null;
    }
    case "anthropic": {
      const parsed = anthropicResponseSchema.safeParse(payload);
      if (!parsed.success) return null;
      const joined = (parsed.data.content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text ?? "")
        .join("")
        .trim();
      return joined.length > 0 ? joined : null;
    }
    case "gemini": {
      const parsed = geminiResponseSchema.safeParse(payload);
      if (!parsed.success) return null;
      const joined = (parsed.data.candidates?.[0]?.content?.parts ?? [])
        .filter((part) => part.thought !== true)
        .map((part) => part.text ?? "")
        .join("")
        .trim();
      return joined.length > 0 ? joined : null;
    }
  }
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
  overflow: "throw" | "truncate",
): Promise<string> {
  if (response.body === null) {
    const text = await response.text();
    const bytes = new TextEncoder().encode(text).byteLength;
    if (bytes > maxBytes) {
      if (overflow === "throw") {
        throw new Error("Custom AI response exceeded the size limit");
      }
      return text.slice(0, maxBytes);
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let totalBytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      totalBytes += chunk.value.byteLength;
      if (totalBytes > maxBytes) {
        if (overflow === "throw") {
          throw new Error("Custom AI response exceeded the size limit");
        }
        const allowed = chunk.value.byteLength - (totalBytes - maxBytes);
        if (allowed > 0) {
          chunks.push(
            decoder.decode(chunk.value.slice(0, allowed), { stream: true }),
          );
        }
        break;
      }
      chunks.push(decoder.decode(chunk.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

const errorRecordSchema = z.record(z.string(), z.unknown());

function extractNestedErrorMessage(value: unknown): string | null {
  if (typeof value === "string") {
    const normalized = value.replace(/\s+/gu, " ").trim();
    return normalized.length > 0 ? normalized : null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractNestedErrorMessage(item);
      if (found !== null) return found;
    }
    return null;
  }
  const parsed = errorRecordSchema.safeParse(value);
  if (parsed.success) {
    for (const key of ["message", "detail", "error"]) {
      if (key in parsed.data) {
        const found = extractNestedErrorMessage(parsed.data[key]);
        if (found !== null) return found;
      }
    }
  }
  return null;
}

function summarizeErrorBody(
  rawText: string,
  contentType: string | null,
): string | null {
  if (contentType?.toLowerCase().startsWith("text/html")) {
    return null;
  }
  const normalized = rawText.replace(/\s+/gu, " ").trim();
  if (normalized.length === 0) return null;
  let message = normalized;
  try {
    const parsed: unknown = JSON.parse(normalized);
    message = extractNestedErrorMessage(parsed) ?? normalized;
  } catch {
    message = normalized;
  }
  return message.length > MAX_ERROR_MESSAGE_CHARS
    ? `${message.slice(0, MAX_ERROR_MESSAGE_CHARS)}...`
    : message;
}

export async function completeWithCustomAi(args: {
  config: ResolvedCustomAiConfig;
  prompt: string;
  signal: AbortSignal;
  fetchFn?: FetchLike;
}): Promise<string> {
  args.signal.throwIfAborted();
  const request = buildCompletionRequest(args.config, args.prompt);
  const fetchImpl = args.fetchFn ?? globalThis.fetch;
  const response = await fetchImpl(request.url, {
    method: "POST",
    headers: request.headers,
    body: JSON.stringify(request.body),
    signal: args.signal,
  });

  if (!response.ok) {
    const rawError = await readBoundedText(
      response,
      MAX_ERROR_BYTES,
      "truncate",
    ).catch(() => "");
    const detail = summarizeErrorBody(
      rawError,
      response.headers.get("content-type"),
    );
    throw new Error(
      detail === null
        ? `Custom AI request failed with HTTP ${response.status}`
        : `Custom AI request failed with HTTP ${response.status}: ${detail}`,
    );
  }

  const rawBody = await readBoundedText(response, MAX_RESPONSE_BYTES, "throw");
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    throw new Error("Custom AI returned invalid JSON");
  }
  const text = extractCompletionText(args.config.protocol, payload);
  if (text === null) {
    throw new Error("Custom AI returned an empty reply");
  }
  return text;
}
