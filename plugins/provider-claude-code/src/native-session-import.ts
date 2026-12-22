import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  getSessionInfo,
  getSessionMessages,
  listSessions,
  type SessionMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  ExperimentalNativeSessionItem as NativeSessionItem,
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
  ExperimentalNativeSessionTurn as NativeSessionTurn,
  ExperimentalNativeSessionUserContent as NativeSessionUserContent,
  ExperimentalNativeSessionWatchTarget as NativeSessionWatchTarget,
} from "@get-bb/plugin-sdk/host";

const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,128}$/u;
const PAGE_SIZE = 200;

let envQueue: Promise<unknown> = Promise.resolve();

function withClaudeConfigDir<T>(
  configDir: string,
  task: () => Promise<T>,
): Promise<T> {
  const run = async (): Promise<T> => {
    const previous = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = configDir;
    try {
      return await task();
    } finally {
      if (previous === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = previous;
      }
    }
  };
  const next = envQueue.then(run, run);
  envQueue = next.catch(() => undefined);
  return next;
}

export function resolveClaudeConfigDir(
  env: NodeJS.ProcessEnv,
  homeDir = os.homedir(),
): string {
  const configured = env.CLAUDE_CONFIG_DIR?.trim();
  if (!configured) return path.join(homeDir, ".claude");
  if (configured === "~") return homeDir;
  if (configured.startsWith("~/")) {
    return path.join(homeDir, configured.slice(2));
  }
  return path.resolve(configured);
}

function normalizeLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return trimmed.length > 0 ? trimmed.slice(0, 512) : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toArgumentsRecord(
  value: unknown,
): Record<string, unknown> | undefined {
  const record = asRecord(value);
  if (record !== null) return record;
  if (typeof value === "string" && value.trim().length > 0) {
    try {
      const parsed = JSON.parse(value);
      const parsedRecord = asRecord(parsed);
      if (parsedRecord !== null) return parsedRecord;
    } catch {
      return { raw: value };
    }
    return { raw: value };
  }
  return undefined;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part): part is Record<string, unknown> => {
        const record = asRecord(part);
        return (
          record !== null &&
          typeof record.type === "string" &&
          ["text", "input_text", "output_text"].includes(record.type)
        );
      })
      .map((part) => (typeof part.text === "string" ? part.text : ""))
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms >= 0) return Math.floor(ms);
  }
  return null;
}

function toIsoTimestamp(value: unknown): string | null {
  const ms = parseTimestampMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

export function projectClaudeSessionMessages(
  rows: readonly SessionMessage[],
): NativeSessionTurn[] {
  const turns: NativeSessionTurn[] = [];
  const toolCalls = new Map<
    string,
    Extract<NativeSessionItem, { type: "toolCall" }>
  >();
  let currentTurn: NativeSessionTurn | null = null;

  for (const row of rows) {
    if (row.parent_tool_use_id != null || row.parent_agent_id != null) {
      continue;
    }
    const rawRow = asRecord(row);
    const message = asRecord(row.message);
    if (message === null) continue;
    const id = typeof row.uuid === "string" ? row.uuid : null;
    if (id === null || id.length === 0) continue;

    const rawContent = message.content;
    const parts: Record<string, unknown>[] =
      typeof rawContent === "string"
        ? [{ type: "text", text: rawContent }]
        : Array.isArray(rawContent)
          ? rawContent
              .map(asRecord)
              .filter((part): part is Record<string, unknown> => part !== null)
          : [];

    const isUser = message.role === "user" || row.type === "user";
    const userContent: NativeSessionUserContent[] = [];
    for (const part of parts) {
      if (
        (part.type === "text" || part.type === "input_text") &&
        typeof part.text === "string"
      ) {
        userContent.push({ type: "text", text: part.text });
      } else if (part.type === "image") {
        const source = asRecord(part.source);
        if (
          source?.type === "base64" &&
          typeof source.media_type === "string" &&
          typeof source.data === "string" &&
          source.media_type.length > 0 &&
          source.data.length > 0
        ) {
          userContent.push({
            type: "image",
            url: `data:${source.media_type};base64,${source.data}`,
          });
        }
      }
    }

    const providerData = asRecord(rawRow?.providerData) ?? {};
    const skipUserTurn =
      Boolean(providerData.skipRun) ||
      Boolean(providerData.isCompactInternal) ||
      Boolean(providerData.isSummary) ||
      Boolean(providerData.isCompacted) ||
      Boolean(providerData.teammateMessage);

    if (isUser && userContent.length > 0 && !skipUserTurn) {
      const startedAtMs = parseTimestampMs(rawRow?.timestamp);
      currentTurn = {
        id,
        status: "completed",
        startedAtMs,
        completedAtMs: startedAtMs,
        items: [
          {
            type: "userMessage",
            id,
            content: userContent,
          },
        ],
      };
      turns.push(currentTurn);
    }

    if (currentTurn === null) continue;

    if (message.role === "assistant" || row.type === "assistant") {
      for (const [index, part] of parts.entries()) {
        if (
          (part.type === "text" || part.type === "output_text") &&
          typeof part.text === "string"
        ) {
          currentTurn.items.push({
            type: "agentMessage",
            id: `${id}:${index}`,
            text: part.text,
          });
        } else if (part.type === "thinking") {
          currentTurn.items.push({
            type: "reasoning",
            id: `${id}:${index}`,
            summary: [],
            content: [typeof part.thinking === "string" ? part.thinking : ""],
          });
        } else if (
          part.type === "tool_use" &&
          typeof part.id === "string" &&
          part.id.length > 0 &&
          typeof part.name === "string" &&
          part.name.length > 0
        ) {
          const toolArgs = toArgumentsRecord(part.input);
          const item: Extract<NativeSessionItem, { type: "toolCall" }> = {
            type: "toolCall",
            id: part.id,
            server: "claude-code",
            tool: part.name,
            ...(toolArgs !== undefined ? { arguments: toolArgs } : {}),
            status: "interrupted",
          };
          toolCalls.set(part.id, item);
          currentTurn.items.push(item);
        }
      }
    }

    for (const part of parts) {
      if (part.type === "tool_result" && typeof part.tool_use_id === "string") {
        const tool = toolCalls.get(part.tool_use_id);
        if (tool !== undefined) {
          const outputText = extractText(part.content);
          tool.status = part.is_error ? "failed" : "completed";
          if (part.is_error) {
            tool.error = outputText || "Tool call failed";
          } else {
            tool.result = {
              content: [{ type: "text", text: outputText }],
            };
          }
        }
      }
    }

    if (providerData.turnAborted) {
      currentTurn.status = "interrupted";
    }
  }

  return turns;
}

export async function listClaudeSessionSources(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{
  supported: true;
  sources: NativeSessionSource[];
  watchTargets?: NativeSessionWatchTarget[];
}> {
  const configDir = resolveClaudeConfigDir(args.env, args.homeDir);
  const exists = await stat(configDir)
    .then((info) => info.isDirectory())
    .catch(() => false);
  if (!exists) {
    return { supported: true, sources: [] };
  }
  const projectsDir = path.join(configDir, "projects");
  const hasProjectsDir = await stat(projectsDir)
    .then((info) => info.isDirectory())
    .catch(() => false);
  return {
    supported: true,
    sources: [
      {
        id: "default",
        path: configDir,
        configured: true,
        hasNames: true,
      },
    ],
    ...(hasProjectsDir ? { watchTargets: [{ rootPath: projectsDir }] } : {}),
  };
}

export async function listClaudeSessions(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  cursor?: string;
}): Promise<{
  available: boolean;
  sessions: NativeSessionSummary[];
  nextCursor: string | null;
}> {
  const offset = args.cursor === undefined ? 0 : Number(args.cursor);
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    String(offset) !== (args.cursor ?? "0")
  ) {
    throw new Error("Invalid Claude session cursor");
  }
  const configDir = resolveClaudeConfigDir(args.env, args.homeDir);
  const exists = await stat(configDir)
    .then((info) => info.isDirectory())
    .catch(() => false);
  if (!exists) {
    return {
      available: false,
      sessions: [],
      nextCursor: null,
    };
  }

  const rows = await withClaudeConfigDir(configDir, () =>
    listSessions({
      offset,
      limit: PAGE_SIZE + 1,
      includeWorktrees: false,
      includeProgrammatic: false,
    }),
  );

  const sessions: NativeSessionSummary[] = [];
  for (const row of rows.slice(0, PAGE_SIZE)) {
    if (typeof row.cwd !== "string" || !path.isAbsolute(row.cwd)) continue;
    sessions.push({
      sessionId: row.sessionId,
      cwd: row.cwd,
      title: normalizeLabel(row.customTitle ?? row.summary ?? row.firstPrompt),
      updatedAt: toIsoTimestamp(row.lastModified),
      createdAt: toIsoTimestamp(row.createdAt),
      nativeProject: null,
    });
  }

  return {
    available: true,
    sessions,
    nextCursor: rows.length > PAGE_SIZE ? String(offset + PAGE_SIZE) : null,
  };
}

export async function readClaudeSessionTranscript(args: {
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (!SESSION_ID_RE.test(args.sessionId)) {
    throw new Error("Invalid Claude session identity");
  }
  const configDir = resolveClaudeConfigDir(args.env, args.homeDir);

  return withClaudeConfigDir(configDir, async () => {
    const info = await getSessionInfo(args.sessionId);
    if (!info?.cwd || !path.isAbsolute(info.cwd)) {
      throw new Error("Native Claude session history not found");
    }
    if (args.cwd !== undefined && info.cwd !== args.cwd) {
      throw new Error("Native Claude session workspace changed");
    }
    const messagesWithDir = await getSessionMessages(args.sessionId, {
      dir: info.cwd,
    });
    const rows =
      messagesWithDir.length > 0
        ? messagesWithDir
        : await getSessionMessages(args.sessionId);
    if (rows.some((row) => row.session_id !== args.sessionId)) {
      throw new Error("Native Claude session identity mismatch");
    }
    const turns = projectClaudeSessionMessages(rows);
    return {
      sessionId: args.sessionId,
      cwd: info.cwd,
      title: normalizeLabel(
        info.customTitle ?? info.summary ?? info.firstPrompt,
      ),
      createdAt: toIsoTimestamp(info.createdAt),
      updatedAt: toIsoTimestamp(info.lastModified),
      turns,
    };
  });
}
