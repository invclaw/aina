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
        const update = ctx.params?.update;
        if (!isRecord(update) || typeof update.sessionUpdate !== "string") {
          return;
        }
        if (
          update.sessionUpdate === "usage_update" ||
          update.sessionUpdate === "compaction_update"
        ) {
          await options.onUpdate?.(update as SessionUpdate);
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
