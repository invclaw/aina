/**
 * The host RPC contract a provider plugin implements when its declaration sets
 * `capabilities.experimental_supportsSessionImport: true`.
 *
 * Core calls `nativeSessionImport.sources` to discover local history stores on
 * an online host, `nativeSessionImport.list` to page through importable native
 * sessions, and `nativeSessionImport.read` to translate selected sessions into
 * BB's provider-agnostic transcript format. Native session files are strictly
 * read-only during discovery and import.
 */
import type { z } from "zod";
import {
  nativeSessionImportListHostInputSchema,
  nativeSessionImportListHostOutputSchema,
  nativeSessionImportReadHostInputSchema,
  nativeSessionImportReadHostOutputSchema,
  nativeSessionImportSourcesHostInputSchema,
  nativeSessionImportSourcesHostOutputSchema,
  nativeSessionItemSchema,
  nativeSessionItemStatusSchema,
  nativeSessionProjectSchema,
  nativeSessionSourceSchema,
  nativeSessionSummarySchema,
  nativeSessionTranscriptSchema,
  nativeSessionTurnSchema,
  nativeSessionUserContentSchema,
  nativeSessionWatchTargetSchema,
  type NativeSessionItem,
  type NativeSessionItemStatus,
  type NativeSessionProject,
  type NativeSessionSource,
  type NativeSessionSummary,
  type NativeSessionTranscript,
  type NativeSessionTurn,
  type NativeSessionUserContent,
  type NativeSessionWatchTarget,
} from "@bb/server-contract";
import { defineRpcContract } from "./rpc-contract.js";

export {
  nativeSessionProjectSchema as experimental_nativeSessionProjectSchema,
  nativeSessionSourceSchema as experimental_nativeSessionSourceSchema,
  nativeSessionWatchTargetSchema as experimental_nativeSessionWatchTargetSchema,
  nativeSessionSummarySchema as experimental_nativeSessionSummarySchema,
  nativeSessionUserContentSchema as experimental_nativeSessionUserContentSchema,
  nativeSessionItemStatusSchema as experimental_nativeSessionItemStatusSchema,
  nativeSessionItemSchema as experimental_nativeSessionItemSchema,
  nativeSessionTurnSchema as experimental_nativeSessionTurnSchema,
  nativeSessionTranscriptSchema as experimental_nativeSessionTranscriptSchema,
  nativeSessionImportSourcesHostInputSchema as experimental_nativeSessionImportSourcesInputSchema,
  nativeSessionImportSourcesHostOutputSchema as experimental_nativeSessionImportSourcesOutputSchema,
  nativeSessionImportListHostInputSchema as experimental_nativeSessionImportListInputSchema,
  nativeSessionImportListHostOutputSchema as experimental_nativeSessionImportListOutputSchema,
  nativeSessionImportReadHostInputSchema as experimental_nativeSessionImportReadInputSchema,
  nativeSessionImportReadHostOutputSchema as experimental_nativeSessionImportReadOutputSchema,
};

export type ExperimentalNativeSessionProject = NativeSessionProject;
export type ExperimentalNativeSessionSource = NativeSessionSource;
export type ExperimentalNativeSessionWatchTarget = NativeSessionWatchTarget;
export type ExperimentalNativeSessionSummary = NativeSessionSummary;
export type ExperimentalNativeSessionUserContent = NativeSessionUserContent;
export type ExperimentalNativeSessionItemStatus = NativeSessionItemStatus;
export type ExperimentalNativeSessionItem = NativeSessionItem;
export type ExperimentalNativeSessionTurn = NativeSessionTurn;
export type ExperimentalNativeSessionTranscript = NativeSessionTranscript;
export type ExperimentalNativeSessionImportSourcesInput = z.infer<
  typeof nativeSessionImportSourcesHostInputSchema
>;
export type ExperimentalNativeSessionImportSourcesOutput = z.infer<
  typeof nativeSessionImportSourcesHostOutputSchema
>;
export type ExperimentalNativeSessionImportListInput = z.infer<
  typeof nativeSessionImportListHostInputSchema
>;
export type ExperimentalNativeSessionImportListOutput = z.infer<
  typeof nativeSessionImportListHostOutputSchema
>;
export type ExperimentalNativeSessionImportReadInput = z.infer<
  typeof nativeSessionImportReadHostInputSchema
>;
export type ExperimentalNativeSessionImportReadOutput = z.infer<
  typeof nativeSessionImportReadHostOutputSchema
>;

export const experimental_sessionImportHostContract = defineRpcContract({
  "nativeSessionImport.sources": {
    input: nativeSessionImportSourcesHostInputSchema,
    output: nativeSessionImportSourcesHostOutputSchema,
    experimental_retryable: true,
  },
  "nativeSessionImport.list": {
    input: nativeSessionImportListHostInputSchema,
    output: nativeSessionImportListHostOutputSchema,
    experimental_retryable: true,
  },
  "nativeSessionImport.read": {
    input: nativeSessionImportReadHostInputSchema,
    output: nativeSessionImportReadHostOutputSchema,
    experimental_retryable: true,
  },
});
export type ExperimentalSessionImportHostContract =
  typeof experimental_sessionImportHostContract;

/**
 * Safe serialized byte budget for `nativeSessionImport.read` responses, leaving
 * headroom under the host daemon's 8 MiB RPC output cap.
 */
export const EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES = 6 * 1024 * 1024;

const utf8Encoder = new TextEncoder();

function serializedByteLength(value: unknown): number {
  return utf8Encoder.encode(JSON.stringify(value)).byteLength;
}

function truncateString(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return "";
  return `${text.slice(0, maxChars)}\n...[truncated]`;
}

function compactUnknownValue(value: unknown, maxChars: number): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return truncateString(value, maxChars);
  }
  const serialized = JSON.stringify(value);
  if (serialized === undefined || serialized.length <= maxChars) {
    return value;
  }
  return truncateString(serialized, maxChars);
}

function compactToolArguments(
  args: Record<string, unknown> | undefined,
  maxValueChars: number,
): Record<string, unknown> | undefined {
  if (args === undefined) return undefined;
  if (maxValueChars <= 0) return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    result[key] = compactUnknownValue(value, maxValueChars);
  }
  return result;
}

function compactTurn(
  turn: ExperimentalNativeSessionTurn,
  limits: {
    commandOutputChars: number;
    toolResultChars: number;
    toolArgChars: number;
    reasoningChars: number | null;
  },
): ExperimentalNativeSessionTurn {
  return {
    ...turn,
    items: turn.items.map((item): ExperimentalNativeSessionItem => {
      if (item.type === "commandExecution") {
        const output =
          item.aggregatedOutput === undefined
            ? undefined
            : limits.commandOutputChars <= 0
              ? undefined
              : truncateString(
                  item.aggregatedOutput,
                  limits.commandOutputChars,
                );
        return {
          ...item,
          ...(output === undefined ? {} : { aggregatedOutput: output }),
          ...(output === undefined && item.aggregatedOutput !== undefined
            ? { aggregatedOutput: "[omitted due to size limit]" }
            : {}),
        };
      }
      if (item.type === "toolCall") {
        const nextArgs = compactToolArguments(
          item.arguments,
          limits.toolArgChars,
        );
        const nextResult =
          item.result === undefined
            ? undefined
            : limits.toolResultChars <= 0
              ? "[omitted due to size limit]"
              : compactUnknownValue(item.result, limits.toolResultChars);
        const nextError =
          item.error === undefined
            ? undefined
            : limits.toolResultChars <= 0
              ? truncateString(item.error, 256)
              : truncateString(item.error, limits.toolResultChars);
        const next: ExperimentalNativeSessionItem = {
          type: "toolCall",
          id: item.id,
          ...(item.server === undefined ? {} : { server: item.server }),
          tool: item.tool,
          ...(nextArgs === undefined ? {} : { arguments: nextArgs }),
          status: item.status,
          ...(nextResult === undefined ? {} : { result: nextResult }),
          ...(nextError === undefined ? {} : { error: nextError }),
          ...(item.durationMs === undefined
            ? {}
            : { durationMs: item.durationMs }),
        };
        return next;
      }
      if (item.type === "reasoning" && limits.reasoningChars !== null) {
        const maxChars = limits.reasoningChars;
        return {
          ...item,
          summary: item.summary.map((part) => truncateString(part, maxChars)),
          content: item.content.map((part) => truncateString(part, maxChars)),
        };
      }
      return item;
    }),
  };
}

/**
 * Progressively compacts oversized tool outputs, arguments, and reasoning so
 * `nativeSessionImport.read` stays safely inside the host RPC output limit
 * while preserving user and assistant messages intact whenever possible.
 */
export function experimental_fitNativeSessionTranscript(
  transcript: ExperimentalNativeSessionTranscript,
  maxBytes = EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES,
): ExperimentalNativeSessionTranscript {
  if (serializedByteLength(transcript) <= maxBytes) {
    return transcript;
  }

  const preserveRecentTurns = 10;
  const passes: ReadonlyArray<{
    keepRecent: number;
    commandOutputChars: number;
    toolResultChars: number;
    toolArgChars: number;
    reasoningChars: number | null;
  }> = [
    {
      keepRecent: preserveRecentTurns,
      commandOutputChars: 2048,
      toolResultChars: 2048,
      toolArgChars: 1024,
      reasoningChars: null,
    },
    {
      keepRecent: 0,
      commandOutputChars: 2048,
      toolResultChars: 2048,
      toolArgChars: 1024,
      reasoningChars: null,
    },
    {
      keepRecent: 0,
      commandOutputChars: 512,
      toolResultChars: 512,
      toolArgChars: 256,
      reasoningChars: 1024,
    },
    {
      keepRecent: 0,
      commandOutputChars: 0,
      toolResultChars: 0,
      toolArgChars: 0,
      reasoningChars: 256,
    },
  ];

  let candidate = transcript;
  for (const pass of passes) {
    const cutoff = Math.max(0, candidate.turns.length - pass.keepRecent);
    candidate = {
      ...transcript,
      turns: transcript.turns.map((turn, index) =>
        index < cutoff ? compactTurn(turn, pass) : turn,
      ),
    };
    if (serializedByteLength(candidate) <= maxBytes) {
      return candidate;
    }
  }

  const keptTurns: ExperimentalNativeSessionTurn[] = [];
  const shellBytes = serializedByteLength({ ...candidate, turns: [] });
  let runningBytes = shellBytes;
  for (let index = candidate.turns.length - 1; index >= 0; index -= 1) {
    const turn = candidate.turns[index]!;
    const turnBytes = serializedByteLength(turn) + 1;
    if (runningBytes + turnBytes > maxBytes && keptTurns.length > 0) {
      break;
    }
    keptTurns.push(turn);
    runningBytes += turnBytes;
  }
  keptTurns.reverse();
  return {
    ...candidate,
    turns: keptTurns,
  };
}
