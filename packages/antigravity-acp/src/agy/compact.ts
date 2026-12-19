import { client, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import type { PromptResponse, SessionUpdate } from "@agentclientprotocol/sdk";
import { buildAgyExecutionEnv } from "./cli";

export interface CompactConversationOptions {
  binary: string;
  cwd: string;
  conversationId: string;
  promptText: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  onUpdate?: (update: SessionUpdate) => Promise<void>;
}

const DEFAULT_COMPACT_TIMEOUT_MS = 120_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseForwardableCompactionUpdate(raw: unknown): SessionUpdate | null {
  if (!isRecord(raw) || typeof raw.sessionUpdate !== "string") {
    return null;
  }
  if (raw.sessionUpdate === "usage_update") {
    if (typeof raw.used !== "number" || typeof raw.size !== "number") {
      return null;
    }
    return {
      sessionUpdate: "usage_update",
      used: raw.used,
      size: raw.size,
      ...(isRecord(raw._meta) ? { _meta: raw._meta } : {}),
    };
  }
  if (raw.sessionUpdate === "agent_message_chunk") {
    if (
      !isRecord(raw.content) ||
      raw.content.type !== "text" ||
      typeof raw.content.text !== "string"
    ) {
      return null;
    }
    return {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: raw.content.text },
    };
  }
  if (raw.sessionUpdate === "compaction_update") {
    if (
      typeof raw.compactionId !== "string" ||
      typeof raw.status !== "string"
    ) {
      return null;
    }
    const update: Record<string, unknown> = {
      sessionUpdate: "compaction_update",
      compactionId: raw.compactionId,
      status: raw.status,
      ...(typeof raw.error === "string" ? { error: raw.error } : {}),
    };
    return update as unknown as SessionUpdate;
  }
  return null;
}

export async function compactConversation(
  options: CompactConversationOptions,
): Promise<PromptResponse> {
  if (options.signal?.aborted) {
    return { stopReason: "cancelled" };
  }

  const child = Bun.spawn([options.binary, "acp"], {
    cwd: options.cwd,
    env: buildAgyExecutionEnv(options.env ?? process.env, options.binary),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });

  let aborted = false;
  const onAbort = () => {
    aborted = true;
    try {
      child.kill();
    } catch {}
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  const timeout = setTimeout(() => {
    try {
      child.kill();
    } catch {}
  }, options.timeoutMs ?? DEFAULT_COMPACT_TIMEOUT_MS);

  try {
    const stream = ndJsonStream(
      new WritableStream<Uint8Array>({
        async write(bytes) {
          await child.stdin.write(bytes);
          await child.stdin.flush();
        },
      }),
      child.stdout,
    );

    const builder = client({ name: "agy-acp" }).onNotification(
      methods.client.session.update,
      async (ctx) => {
        const parsed = parseForwardableCompactionUpdate(ctx.params?.update);
        if (parsed !== null) {
          await options.onUpdate?.(parsed);
        }
      },
    );

    return await builder.connectWith(stream, async (ctx) => {
      const info = await ctx.request("initialize", {
        protocolVersion: 1,
        clientCapabilities: {},
      });
      const sessionCaps = isRecord(info.agentCapabilities?.sessionCapabilities)
        ? info.agentCapabilities.sessionCapabilities
        : null;
      if (!sessionCaps?.resume) {
        throw new Error(
          "Manual compaction is unavailable because the resolved AGY CLI does not advertise ACP session/resume.",
        );
      }

      await ctx.request("session/resume", {
        sessionId: options.conversationId,
        cwd: options.cwd,
        mcpServers: [],
      });

      return await ctx.request("session/prompt", {
        sessionId: options.conversationId,
        prompt: [{ type: "text", text: options.promptText }],
      });
    });
  } catch (error) {
    if (aborted) {
      return { stopReason: "cancelled" };
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener("abort", onAbort);
    try {
      void child.stdin.end();
    } catch {}
    try {
      child.kill();
    } catch {}
  }
}
