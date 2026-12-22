import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import { text as readStreamText } from "node:stream/consumers";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { buildAgyExecutionEnv } from "../agy/cli";
import {
  type AgyChildProcess,
  buildAgyArgs,
  extraArgsFromEnv,
  preparePromptArg,
  spawnAgy,
} from "../agy/process";
import { POLL_INTERVAL_MS } from "../constants";
import type { ErrorDetails } from "../conversation/columns";
import { latestStepIdx } from "../conversation/database";
import { conversationSnapshot } from "../conversation/scan";
import { StreamPoller } from "../conversation/streaming";
import type { StepRow } from "../types";
import type { Session } from "../types/session";
import type { AcpClient } from "./client";
import {
  type SteerEntry,
  SteerIpc,
  SteerQueue,
  SubmittedSteerError,
} from "./steering";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const QUOTA_STOP_MS = 60_000;

export function resetDelayMs(text: string): number | null {
  const r = text.match(
    /Resets in (?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?\.?\s*$/,
  );
  if (!r?.slice(1).some(Boolean)) return null;
  const [d = 0, h = 0, m = 0, s = 0] = r.slice(1).map((n) => Number(n ?? 0));
  return (((d * 24 + h) * 60 + m) * 60 + s) * 1000;
}

export function formatQuotaError(e: ErrorDetails, now = Date.now()): string {
  const text = e.message || e.detail;
  let message = text.replace(/^.*\(code 429\):\s*/, "");
  const delay = resetDelayMs(text);
  let refresh = "";
  if (delay !== null) {
    const at = new Date(now + delay).toLocaleString("en-US");
    message = message.replace(/\s*Resets in .*$/, "");
    refresh = `Your plan's baseline quota will refresh on ${at}.`;
  }
  return [message, e.id && `Error ID: ${e.id}`, refresh]
    .filter(Boolean)
    .join("\n\n");
}

export interface PromptOutcome {
  stopReason: "end_turn" | "cancelled";
  conversationId: string | null;
  lastStepIdx: number;
  hadUpdates: boolean;
  error?: string;
  steered?: boolean;
  steerSubmitted?: boolean;
  queueRequired?: boolean;
}

export interface AdapterConfig {
  binary: string;
  appDataDir?: string;
  conversationsDir: string;
  workingDir: string;
  skipNarration: boolean;
  env?: NodeJS.ProcessEnv;
}

type AgyOutcome = PromptOutcome & {
  canContinue: boolean;
  spawnFailed?: boolean;
};

interface ActiveRun {
  sessionId: string;
  queue: SteerQueue;
  ipc: SteerIpc | null;
  accepting: boolean;
  closed: boolean;
  cancelled: boolean;
  conversationId: string | null;
  lastStepIdx: number;
}

export class Adapter {
  private readonly children = new Map<string, AgyChildProcess>();
  private readonly cancelled = new Set<string>();
  private readonly active = new Map<string, ActiveRun>();
  private steerAvailable = false;

  constructor(private readonly config: AdapterConfig) {}

  setSteerAvailable(available: boolean): void {
    this.steerAvailable = available;
  }

  hasActiveRun(sessionId: string): boolean {
    const run = this.active.get(sessionId);
    return run !== undefined && !run.closed;
  }

  cancel(sessionId: string): void {
    this.cancelled.add(sessionId);
    const run = this.active.get(sessionId);
    if (run) {
      run.cancelled = true;
      run.accepting = false;
      run.queue.failAll(new Error("agy steer cancelled"));
      run.ipc?.close();
      run.ipc = null;
    }
    const child = this.children.get(sessionId);
    if (child) {
      if (process.platform === "win32") {
        child.kill();
      } else {
        child.kill("SIGINT");
      }
    }
  }

  async runPrompt(
    sessionId: string,
    session: Session,
    promptText: string,
    client: Pick<AcpClient, "update">,
    bridgeQueuesLateInputs = false,
  ): Promise<PromptOutcome> {
    const current = this.active.get(sessionId);
    if (current) return this.steer(current, promptText, client);

    this.cancelled.delete(sessionId);
    const run: ActiveRun = {
      sessionId,
      queue: new SteerQueue(),
      ipc: null,
      accepting: true,
      closed: false,
      cancelled: false,
      conversationId: session.conversationId,
      lastStepIdx: session.lastStepIdx,
    };
    this.active.set(sessionId, run);

    let continuing: SteerEntry | undefined;
    let continuingSubmitted = false;
    try {
      let outcome = await this.runAgy(run, session, promptText, client);
      while (outcome.canContinue && !run.cancelled && outcome.conversationId) {
        continuing = run.queue.takeUnclaimed();
        if (!continuing) break;
        if (bridgeQueuesLateInputs) {
          continuing.resolve("queueRequired");
          continuing = undefined;
          continue;
        }
        continuingSubmitted = false;
        const next = await this.runAgy(
          run,
          {
            ...session,
            conversationId: outcome.conversationId,
            lastStepIdx: outcome.lastStepIdx,
          },
          continuing.text,
          continuing.client,
          () => {
            continuingSubmitted = true;
          },
        );
        if (next.canContinue && !run.cancelled) continuing.resolve("queued");
        else {
          const SteerError =
            continuingSubmitted && !next.spawnFailed
              ? SubmittedSteerError
              : Error;
          continuing.reject(
            new SteerError(
              next.error ??
                (run.cancelled
                  ? "agy steer cancelled"
                  : "agy steer follow-up failed"),
            ),
          );
        }
        continuing = undefined;
        outcome = {
          ...next,
          hadUpdates: outcome.hadUpdates || next.hadUpdates,
        };
      }
      return outcome;
    } finally {
      run.accepting = false;
      run.closed = true;
      const error = new Error(
        run.cancelled
          ? "agy steer cancelled"
          : "agy turn ended before steer insertion was confirmed",
      );
      continuing?.reject(
        continuingSubmitted ? new SubmittedSteerError(error.message) : error,
      );
      run.queue.failAll(error);
      this.active.delete(sessionId);
    }
  }

  private async runAgy(
    run: ActiveRun,
    session: Session,
    promptText: string,
    client: Pick<AcpClient, "update">,
    onSubmitted?: () => void,
  ): Promise<AgyOutcome> {
    const { sessionId } = run;

    const effectiveCwd = session.cwd || this.config.workingDir;

    const snapshot =
      session.conversationId === null
        ? conversationSnapshot(this.config.conversationsDir)
        : null;
    const baseStepIdx =
      session.conversationId !== null && session.lastStepIdx >= 0
        ? Math.max(
            session.lastStepIdx,
            latestStepIdx(
              this.config.conversationsDir,
              session.conversationId,
            ) ?? session.lastStepIdx,
          )
        : session.lastStepIdx;
    const { promptArg, tempFilePath } = preparePromptArg(promptText, sessionId);
    const args = buildAgyArgs({
      appDataDir: this.config.appDataDir,
      workingDir: effectiveCwd,
      additionalDirs: session.additionalDirs,
      conversationId: session.conversationId,
      modelId: session.modelId,
      permissionMode: session.permissionMode,
      sandbox: session.sandbox,
      prompt: promptArg,
      extraArgs: extraArgsFromEnv(this.config.env),
    });

    let poller: StreamPoller | null = null;
    const bindHookConversation = (id: string): boolean => {
      if (
        (run.conversationId !== null && run.conversationId !== id) ||
        (session.conversationId !== null && session.conversationId !== id)
      ) {
        return false;
      }
      if (poller && !poller.bindConversationId(id)) return false;
      run.conversationId = id;
      return true;
    };

    const owner = randomUUID();
    if (this.steerAvailable && !run.cancelled) {
      try {
        const createdIpc = await SteerIpc.create(
          owner,
          run.queue,
          bindHookConversation,
          () => {
            if (!poller) throw new Error("No active history reader");
            return poller.nextStepIndex();
          },
        );
        if (run.cancelled) {
          createdIpc.close();
        } else {
          run.ipc = createdIpc;
        }
      } catch (error) {
        run.accepting = false;
        console.error(
          `[agy-acp] steering IPC unavailable: ${(error as Error).message}`,
        );
      }
    }

    if (run.cancelled) {
      run.ipc?.close();
      run.ipc = null;
      if (tempFilePath) {
        try {
          if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        } catch {}
      }
      return {
        stopReason: "cancelled",
        conversationId: session.conversationId,
        lastStepIdx: session.lastStepIdx,
        hadUpdates: false,
        canContinue: false,
      };
    }

    const ipc = run.ipc;
    const spawnEnv = buildAgyExecutionEnv(
      this.config.env ?? process.env,
      this.config.binary,
      {
        BB_AGY_NODE: this.steerAvailable ? process.execPath : undefined,
        AGY_ACP_USE_BB_AUTOMATIONS: this.steerAvailable ? "1" : undefined,
        AGY_ACP_STEER_IPC: ipc?.socketPath,
        AGY_ACP_STEER_OWNER: ipc ? owner : undefined,
      },
    );
    let child: AgyChildProcess;
    try {
      child = spawnAgy(this.config.binary, args, effectiveCwd, spawnEnv);
    } catch (err) {
      run.accepting = false;
      run.ipc?.close();
      run.ipc = null;
      if (tempFilePath) {
        try {
          if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        } catch {}
      }
      return {
        stopReason: "end_turn",
        conversationId: session.conversationId,
        lastStepIdx: session.lastStepIdx,
        hadUpdates: false,
        canContinue: false,
        spawnFailed: true,
        error: `failed to run agy: ${(err as Error).message}`,
      };
    }
    this.children.set(sessionId, child);
    onSubmitted?.();

    try {
      const stderrPromise = child.stderr
        ? readStreamText(child.stderr).catch(() => "")
        : Promise.resolve("");

      const activePoller = new StreamPoller({
        dir: this.config.conversationsDir,
        conversationId: run.conversationId,
        baseStepIdx,
        skipNarration: this.config.skipNarration,
        cwd: effectiveCwd,
        snapshot: ipc ? null : snapshot,
      });
      poller = activePoller;

      const pollOnce = async () => {
        for (const update of activePoller.poll()) {
          await client.update(sessionId, update);
        }
        if (!ipc) {
          run.conversationId =
            activePoller.conversationId ?? run.conversationId;
        }
        run.lastStepIdx = activePoller.lastStepIdx;
        for (const row of activePoller.lastRows) {
          await this.confirmSteer(run, row);
        }
        run.lastStepIdx = activePoller.lastStepIdx;
      };

      let polling = true;
      let quotaError: ErrorDetails | null = null;
      const loop = (async () => {
        while (polling) {
          try {
            await pollOnce();
            const e = activePoller.quotaError;
            if (
              e &&
              (resetDelayMs(e.message || e.detail) ?? 0) > QUOTA_STOP_MS
            ) {
              quotaError = e;
              this.cancel(sessionId);
              break;
            }
          } catch (err) {
            console.error(`[agy-acp] poll error: ${(err as Error).message}`);
          }
          if (!polling) break;
          await sleep(POLL_INTERVAL_MS);
        }
      })();

      let exitCode: number;
      let spawnError: Error | null = null;
      try {
        exitCode = await child.exited;
      } catch (err) {
        spawnError = err instanceof Error ? err : new Error(String(err));
        exitCode = 1;
      }
      ipc?.close();
      run.ipc = null;
      if (spawnError || exitCode !== 0) run.accepting = false;
      polling = false;
      await loop;

      if (spawnError) {
        activePoller.close();
        await stderrPromise;
        return {
          stopReason: "end_turn",
          conversationId: session.conversationId,
          lastStepIdx: session.lastStepIdx,
          hadUpdates: false,
          canContinue: false,
          spawnFailed: true,
          error: `failed to run agy: ${spawnError.message}`,
        };
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await pollOnce();
        } catch (err) {
          console.error(
            `[agy-acp] final poll error: ${(err as Error).message}`,
          );
        }
        if (attempt < 2) await sleep(100);
      }
      activePoller.close();

      const stderr = (await stderrPromise).trim();
      if (stderr.length > 0) console.error(`[agy-acp] agy stderr: ${stderr}`);

      const wasCancelled = run.cancelled || this.cancelled.delete(sessionId);

      const outcome: AgyOutcome = {
        canContinue: exitCode === 0 && !wasCancelled && !quotaError,
        stopReason: wasCancelled ? "cancelled" : "end_turn",
        conversationId: poller.conversationId,
        lastStepIdx: poller.lastStepIdx,
        hadUpdates: poller.hadUpdates,
      };

      if (quotaError) {
        outcome.error = formatQuotaError(quotaError);
      } else if (!wasCancelled && exitCode !== 0) {
        console.error(`[agy-acp] WARN: agy exited with status ${exitCode}`);
        if (!poller.hadUpdates || this.steerAvailable) {
          outcome.error =
            stderr.length > 0
              ? `agy failed: ${stderr}`
              : `agy exited with status: ${exitCode}`;
        }
      }

      return outcome;
    } finally {
      run.ipc?.close();
      run.ipc = null;
      if (this.children.get(sessionId) === child) {
        this.children.delete(sessionId);
      }
      if (tempFilePath) {
        try {
          if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
        } catch {}
      }
    }
  }

  private async steer(
    run: ActiveRun,
    promptText: string,
    client: Pick<AcpClient, "update">,
  ): Promise<PromptOutcome> {
    const fail = (error: string): PromptOutcome => ({
      stopReason: "end_turn",
      conversationId: run.conversationId,
      lastStepIdx: run.lastStepIdx,
      hadUpdates: false,
      error,
      steered: true,
    });
    if (!this.steerAvailable || !run.accepting || run.closed) {
      return fail("agy turn is not accepting mid-turn steering");
    }
    if (promptText.trim().length === 0) {
      return fail("agy mid-turn steering requires non-empty text");
    }
    try {
      const delivery = await run.queue.enqueue(promptText, client);
      return {
        stopReason: "end_turn",
        conversationId: run.conversationId,
        lastStepIdx: run.lastStepIdx,
        hadUpdates: delivery !== "queueRequired",
        queueRequired: delivery === "queueRequired",
        steered: true,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return error instanceof SubmittedSteerError
        ? { ...fail(message), steerSubmitted: true }
        : fail(message);
    }
  }

  private async confirmSteer(run: ActiveRun, row: StepRow): Promise<void> {
    if (row.stepType !== 14) return;
    const match = run.queue.take(row);
    if (!match) return;
    const update: SessionUpdate = {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: match.text },
      messageId: String(row.idx),
    };
    try {
      await match.entry.client.update(run.sessionId, update);
      match.entry.resolve("confirmed");
    } catch (error) {
      match.entry.reject(
        new SubmittedSteerError(
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }
}
