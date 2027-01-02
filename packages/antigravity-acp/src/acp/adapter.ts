import { randomUUID } from "node:crypto";
import {
  client as createAcpClient,
  methods,
  type ClientConnection,
  type InitializeResponse,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import {
  AGY_FULL_SUPPORT_BASELINE,
  buildAgyExecutionEnv,
  evaluateAgyForkInitializeResult,
} from "../agy/cli";
import type { AgyCheckpoint } from "../agy/fork";
import {
  type AgyAcpSubprocess,
  extraArgsFromEnv,
  spawnAgyAcp,
} from "../agy/process";
import type { Session } from "../types/session";
import type { AcpClient } from "./client";
import {
  type SteerEntry,
  SteerIpc,
  SteerQueue,
  SubmittedSteerError,
} from "./steering";

export interface QuotaErrorDetails {
  message: string;
  detail: string;
  stackTrace?: string;
  id?: string;
}

const MAX_STDERR_BYTES = 8192;
const UPSTREAM_INIT_TIMEOUT_MS = 15_000;

export function resetDelayMs(text: string): number | null {
  const r = text.match(
    /Resets in (?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?\.?\s*$/,
  );
  if (!r?.slice(1).some(Boolean)) return null;
  const [d = 0, h = 0, m = 0, s = 0] = r.slice(1).map((n) => Number(n ?? 0));
  return (((d * 24 + h) * 60 + m) * 60 + s) * 1000;
}

export function formatQuotaError(
  e: QuotaErrorDetails,
  now = Date.now(),
): string {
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
  usage?: Record<string, unknown>;
  error?: string;
  errorCode?: number;
  steered?: boolean;
  steerSubmitted?: boolean;
  queueRequired?: boolean;
}

export interface AdapterConfig {
  binary: string;
  conversationsDir: string;
  workingDir: string;
  skipNarration?: boolean;
  env?: NodeJS.ProcessEnv;
}

export interface SessionProxyParams {
  cwd: string;
  mcpServers?: readonly unknown[];
  additionalDirectories?: readonly string[];
  _meta?: Record<string, unknown>;
}

export interface ForkProxyParams extends SessionProxyParams {
  checkpoint?: AgyCheckpoint;
}

export type PromptInput =
  | string
  | {
      blocks: unknown[];
      steerText: string;
    };

export type ProxyClient = Pick<AcpClient, "update"> &
  Partial<Pick<AcpClient, "requestPermission" | "createElicitation">>;

interface SessionRoute {
  bbSessionId: string;
  agySessionId: string;
  client: ProxyClient;
  cwd: string;
  mcpServers: unknown[];
  additionalDirectories: string[];
  attached: boolean;
  syncedModelId: string | null;
  syncedThoughtLevel: string | null;
  syncedMode: string | null;
}

interface ActiveRun {
  bbSessionId: string;
  agySessionId: string;
  queue: SteerQueue;
  accepting: boolean;
  closed: boolean;
  cancelled: boolean;
  hadUpdates: boolean;
}

interface UpstreamConnection {
  readonly proc: AgyAcpSubprocess;
  readonly connection: ClientConnection;
  readonly ipc: SteerIpc | null;
  readonly initResult: InitializeResponse;
  getStderr(): string;
  closed: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractErrorDetails(error: unknown): {
  message: string;
  code?: number;
} {
  if (error instanceof Error) {
    const code =
      "code" in error && typeof (error as { code?: unknown }).code === "number"
        ? (error as { code: number }).code
        : undefined;
    return { message: error.message, ...(code !== undefined ? { code } : {}) };
  }
  if (isRecord(error)) {
    const message =
      typeof error.message === "string" ? error.message : String(error);
    const code = typeof error.code === "number" ? error.code : undefined;
    return { message, ...(code !== undefined ? { code } : {}) };
  }
  return { message: String(error) };
}

function normalizePromptBlocks(input: PromptInput): {
  blocks: unknown[];
  steerText: string;
} {
  if (typeof input === "string") {
    return {
      blocks: [{ type: "text", text: input }],
      steerText: input,
    };
  }
  return {
    blocks: input.blocks,
    steerText: input.steerText,
  };
}

function extractUserMessageChunkText(update: unknown): string | null {
  if (!isRecord(update) || update.sessionUpdate !== "user_message_chunk") {
    return null;
  }
  const content = update.content;
  if (
    isRecord(content) &&
    content.type === "text" &&
    typeof content.text === "string"
  ) {
    return content.text;
  }
  return null;
}

function extractStopReason(result: unknown): "end_turn" | "cancelled" {
  if (isRecord(result) && result.stopReason === "cancelled") {
    return "cancelled";
  }
  return "end_turn";
}

function extractUsage(result: unknown): Record<string, unknown> | undefined {
  if (isRecord(result) && isRecord(result.usage)) {
    return result.usage;
  }
  return undefined;
}

export class Adapter {
  private readonly routesByBbId = new Map<string, SessionRoute>();
  private readonly routesByAgyId = new Map<string, SessionRoute>();
  private readonly activeByBbId = new Map<string, ActiveRun>();
  private readonly activeByAgyId = new Map<string, ActiveRun>();
  private steerAvailable = false;
  private clientCapabilities: Record<string, unknown> = {};
  private upstream: UpstreamConnection | null = null;
  private upstreamConnecting: Promise<UpstreamConnection> | null = null;

  constructor(private readonly config: AdapterConfig) {}

  hasBinary(): boolean {
    return Boolean(this.config.binary);
  }

  setSteerAvailable(available: boolean): void {
    this.steerAvailable = available;
  }

  setClientCapabilities(
    capabilities: Record<string, unknown> | undefined,
  ): void {
    this.clientCapabilities = capabilities ? { ...capabilities } : {};
  }

  hasActiveRun(sessionId: string): boolean {
    const run = this.activeByBbId.get(sessionId);
    return run !== undefined && !run.closed;
  }

  registerRoute(
    bbSessionId: string,
    agySessionId: string,
    client: ProxyClient,
    params: SessionProxyParams,
    attached: boolean,
  ): void {
    const previous = this.routesByBbId.get(bbSessionId);
    if (previous && previous.agySessionId !== agySessionId) {
      this.routesByAgyId.delete(previous.agySessionId);
    }
    const route: SessionRoute = {
      bbSessionId,
      agySessionId,
      client,
      cwd: params.cwd,
      mcpServers: params.mcpServers ? [...params.mcpServers] : [],
      additionalDirectories: params.additionalDirectories
        ? [...params.additionalDirectories]
        : [],
      attached,
      syncedModelId: attached ? (previous?.syncedModelId ?? null) : null,
      syncedThoughtLevel: attached
        ? (previous?.syncedThoughtLevel ?? null)
        : null,
      syncedMode: attached ? (previous?.syncedMode ?? null) : null,
    };
    this.routesByBbId.set(bbSessionId, route);
    this.routesByAgyId.set(agySessionId, route);
  }

  private async ensureUpstream(cwd?: string): Promise<UpstreamConnection> {
    if (this.upstream && !this.upstream.closed) {
      return this.upstream;
    }
    if (this.upstreamConnecting) {
      return this.upstreamConnecting;
    }
    if (!this.config.binary) {
      throw new Error("Antigravity CLI binary is not configured.");
    }
    const connectPromise = this.connectUpstream(cwd || this.config.workingDir);
    this.upstreamConnecting = connectPromise;
    try {
      const connected = await connectPromise;
      this.upstream = connected;
      return connected;
    } finally {
      if (this.upstreamConnecting === connectPromise) {
        this.upstreamConnecting = null;
      }
    }
  }

  private async connectUpstream(cwd: string): Promise<UpstreamConnection> {
    const owner = randomUUID();
    let ipc: SteerIpc | null = null;
    if (this.steerAvailable) {
      try {
        ipc = await SteerIpc.createRouter(
          owner,
          (conversationId, initialNumSteps) => {
            const run = this.activeByAgyId.get(conversationId);
            if (!run || !run.accepting || run.closed) {
              return { ok: true, entries: [] };
            }
            return { ok: true, entries: run.queue.claim(initialNumSteps) };
          },
        );
      } catch (error) {
        console.error(
          `[agy-acp] steering IPC unavailable: ${(error as Error).message}`,
        );
      }
    }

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
    const extraArgs = [
      "--dangerously-skip-permissions",
      ...extraArgsFromEnv(this.config.env),
    ];

    let proc: AgyAcpSubprocess;
    try {
      proc = spawnAgyAcp(this.config.binary, cwd, spawnEnv, extraArgs);
    } catch (error) {
      ipc?.close();
      throw error;
    }

    let stderrBuf = "";
    proc.stderr?.on("data", (chunk: Buffer | string) => {
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      if (stderrBuf.length < MAX_STDERR_BYTES) {
        stderrBuf += text.slice(0, MAX_STDERR_BYTES - stderrBuf.length);
      }
    });

    const builder = createAcpClient({ name: "agy-acp" })
      .onNotification(methods.client.session.update, async (ctx) => {
        const agySessionId = ctx.params?.sessionId;
        const update = ctx.params?.update;
        if (typeof agySessionId !== "string" || !update) return;
        const route = this.routesByAgyId.get(agySessionId);
        if (!route) return;
        const run = this.activeByAgyId.get(agySessionId);
        if (run) {
          run.hadUpdates = true;
        }
        await route.client.update(route.bbSessionId, update);
        if (run && run.queue.hasClaimed()) {
          const chunkText = extractUserMessageChunkText(update);
          if (chunkText !== null) {
            const match = run.queue.confirmChunk(chunkText);
            if (match) {
              match.entry.resolve("confirmed");
            }
          }
        }
      })
      .onRequest(methods.client.session.requestPermission, async (ctx) => {
        const agySessionId = ctx.params?.sessionId;
        const route =
          typeof agySessionId === "string"
            ? this.routesByAgyId.get(agySessionId)
            : undefined;
        if (!route?.client.requestPermission) {
          return { outcome: { outcome: "cancelled" } } as never;
        }
        const rewritten = {
          ...(ctx.params as Record<string, unknown>),
          sessionId: route.bbSessionId,
        };
        return (await route.client.requestPermission(
          rewritten as never,
          ctx.signal,
        )) as never;
      })
      .onRequest(methods.client.elicitation.create, async (ctx) => {
        const rawParams = ctx.params as Record<string, unknown> | undefined;
        const agySessionId =
          typeof rawParams?.sessionId === "string"
            ? rawParams.sessionId
            : undefined;
        const route = agySessionId
          ? this.routesByAgyId.get(agySessionId)
          : undefined;
        if (!route?.client.createElicitation) {
          return { action: "cancel" } as never;
        }
        const rewritten = {
          ...rawParams,
          ...(agySessionId ? { sessionId: route.bbSessionId } : {}),
        };
        return (await route.client.createElicitation(
          rewritten as never,
          ctx.signal,
        )) as never;
      });

    const connection = builder.connect(proc.stream);
    let initTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const initResult = await Promise.race([
        proc.spawnFailed,
        new Promise<never>((_, reject) => {
          initTimer = setTimeout(
            () =>
              reject(
                new Error(
                  `Timed out initializing upstream agy acp (${this.config.binary}).`,
                ),
              ),
            UPSTREAM_INIT_TIMEOUT_MS,
          );
        }),
        connection.agent.request(methods.agent.initialize, {
          protocolVersion: 1,
          clientCapabilities: this.clientCapabilities,
        } as never),
      ]);

      const upstream: UpstreamConnection = {
        proc,
        connection,
        ipc,
        initResult: initResult as InitializeResponse,
        getStderr: () => stderrBuf.trim(),
        closed: false,
      };

      const onDisconnect = () => {
        if (upstream.closed) return;
        upstream.closed = true;
        upstream.ipc?.close();
        if (this.upstream === upstream) {
          this.upstream = null;
        }
        for (const route of this.routesByBbId.values()) {
          route.attached = false;
          route.syncedModelId = null;
          route.syncedThoughtLevel = null;
          route.syncedMode = null;
        }
        const error = new Error(
          upstream.getStderr()
            ? `agy acp exited: ${upstream.getStderr()}`
            : "agy acp connection closed unexpectedly",
        );
        for (const run of this.activeByBbId.values()) {
          run.accepting = false;
          run.queue.failAll(error);
        }
      };

      void connection.closed.finally(onDisconnect);
      void proc.exited.finally(onDisconnect);

      return upstream;
    } catch (error) {
      ipc?.close();
      try {
        connection.close();
      } catch {}
      proc.cleanup();
      const spawnError = proc.getSpawnError();
      throw spawnError ?? error;
    } finally {
      if (initTimer !== undefined) clearTimeout(initTimer);
    }
  }

  async newSession(
    params: SessionProxyParams,
    _client: ProxyClient,
  ): Promise<{ agySessionId: string; result: Record<string, unknown> }> {
    const upstream = await this.ensureUpstream(params.cwd);
    const requestParams: Record<string, unknown> = {
      cwd: params.cwd,
      mcpServers: params.mcpServers ? [...params.mcpServers] : [],
      ...(params.additionalDirectories &&
      params.additionalDirectories.length > 0
        ? { additionalDirectories: [...params.additionalDirectories] }
        : {}),
      ...(params._meta ? { _meta: params._meta } : {}),
    };
    const result = (await upstream.connection.agent.request(
      methods.agent.session.new,
      requestParams as never,
    )) as unknown as Record<string, unknown>;
    const agySessionId =
      typeof result?.sessionId === "string" ? result.sessionId : "";
    if (!agySessionId) {
      throw new Error(
        "Upstream agy acp session/new did not return a sessionId",
      );
    }
    return { agySessionId, result };
  }

  async resumeSession(
    bbSessionId: string,
    agySessionId: string,
    params: SessionProxyParams,
    client: ProxyClient,
  ): Promise<Record<string, unknown>> {
    const upstream = await this.ensureUpstream(params.cwd);
    this.registerRoute(bbSessionId, agySessionId, client, params, false);
    const requestParams: Record<string, unknown> = {
      sessionId: agySessionId,
      cwd: params.cwd,
      mcpServers: params.mcpServers ? [...params.mcpServers] : [],
      ...(params.additionalDirectories &&
      params.additionalDirectories.length > 0
        ? { additionalDirectories: [...params.additionalDirectories] }
        : {}),
    };
    const result = (await upstream.connection.agent.request(
      methods.agent.session.resume,
      requestParams as never,
    )) as unknown as Record<string, unknown>;
    const route = this.routesByBbId.get(bbSessionId);
    if (route) route.attached = true;
    return result ?? {};
  }

  async loadSession(
    bbSessionId: string,
    agySessionId: string,
    params: SessionProxyParams,
    client: ProxyClient,
  ): Promise<Record<string, unknown>> {
    const upstream = await this.ensureUpstream(params.cwd);
    this.registerRoute(bbSessionId, agySessionId, client, params, false);
    const requestParams: Record<string, unknown> = {
      sessionId: agySessionId,
      cwd: params.cwd,
      mcpServers: params.mcpServers ? [...params.mcpServers] : [],
      ...(params.additionalDirectories &&
      params.additionalDirectories.length > 0
        ? { additionalDirectories: [...params.additionalDirectories] }
        : {}),
    };
    const result = (await upstream.connection.agent.request(
      methods.agent.session.load,
      requestParams as never,
    )) as unknown as Record<string, unknown>;
    const route = this.routesByBbId.get(bbSessionId);
    if (route) route.attached = true;
    return result ?? {};
  }

  async forkSession(
    sourceAgySessionId: string,
    params: ForkProxyParams,
    _client: ProxyClient,
  ): Promise<{ agySessionId: string; result: Record<string, unknown> }> {
    const upstream = await this.ensureUpstream(params.cwd);
    const forkEval = evaluateAgyForkInitializeResult(upstream.initResult, {
      binary: this.config.binary,
    });
    if (!forkEval.supported) {
      throw new Error(
        forkEval.reason ??
          `AGY does not advertise ACP session/fork support. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
      );
    }
    if (params.checkpoint !== undefined && !forkEval.checkpointSupported) {
      throw new Error(
        forkEval.reason ??
          `AGY does not support historical checkpoint forks. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
      );
    }
    const requestParams: Record<string, unknown> = {
      sessionId: sourceAgySessionId,
      cwd: params.cwd,
      mcpServers: params.mcpServers ? [...params.mcpServers] : [],
      ...(params.additionalDirectories &&
      params.additionalDirectories.length > 0
        ? { additionalDirectories: [...params.additionalDirectories] }
        : {}),
      ...(params.checkpoint !== undefined
        ? {
            _meta: {
              jetbrains: {
                air: { fork: { messageId: params.checkpoint.id } },
              },
            },
          }
        : {}),
    };
    const result = (await upstream.connection.agent.request(
      methods.agent.session.fork,
      requestParams as never,
    )) as unknown as Record<string, unknown>;
    const agySessionId =
      typeof result?.sessionId === "string" ? result.sessionId : "";
    if (!agySessionId || agySessionId === sourceAgySessionId) {
      throw new Error("AGY did not create an independent conversation");
    }
    return { agySessionId, result };
  }

  async setConfigOption(
    bbSessionId: string,
    configId: "model" | "thought_level" | "mode",
    value: string,
  ): Promise<void> {
    const route = this.routesByBbId.get(bbSessionId);
    if (!route?.attached || !this.upstream || this.upstream.closed) {
      return;
    }
    await this.upstream.connection.agent.request(
      methods.agent.session.setConfigOption,
      {
        sessionId: route.agySessionId,
        configId,
        value,
      } as never,
    );
    if (configId === "model") {
      route.syncedModelId = value;
      route.syncedThoughtLevel = null;
    } else if (configId === "thought_level") {
      route.syncedThoughtLevel = value;
    } else if (configId === "mode") {
      route.syncedMode = value;
    }
  }

  async syncSessionConfig(
    bbSessionId: string,
    config: {
      modelId: string | null;
      thoughtLevel: string | null;
      mode: string | null;
    },
  ): Promise<void> {
    const route = this.routesByBbId.get(bbSessionId);
    if (!route?.attached || !this.upstream || this.upstream.closed) {
      return;
    }
    if (config.modelId && route.syncedModelId !== config.modelId) {
      await this.setConfigOption(bbSessionId, "model", config.modelId);
    }
    if (
      config.thoughtLevel &&
      route.syncedThoughtLevel !== config.thoughtLevel
    ) {
      await this.setConfigOption(
        bbSessionId,
        "thought_level",
        config.thoughtLevel,
      );
    }
    const desiredMode =
      config.mode === "plan" ||
      config.mode === "default" ||
      config.mode === "accept-edits"
        ? config.mode
        : null;
    if (desiredMode && route.syncedMode !== desiredMode) {
      await this.setConfigOption(bbSessionId, "mode", desiredMode);
    }
  }

  cancel(sessionId: string): void {
    const run = this.activeByBbId.get(sessionId);
    if (run) {
      run.cancelled = true;
      run.accepting = false;
      run.queue.failAll(new Error("agy steer cancelled"));
    }
    const route = this.routesByBbId.get(sessionId);
    if (route?.attached && this.upstream && !this.upstream.closed) {
      void this.upstream.connection.agent
        .notify(methods.agent.session.cancel, {
          sessionId: route.agySessionId,
        })
        .catch(() => {});
    }
  }

  closeSession(sessionId: string): void {
    this.cancel(sessionId);
    const route = this.routesByBbId.get(sessionId);
    if (route) {
      this.routesByBbId.delete(sessionId);
      this.routesByAgyId.delete(route.agySessionId);
      if (route.attached && this.upstream && !this.upstream.closed) {
        void this.upstream.connection.agent
          .request(methods.agent.session.close, {
            sessionId: route.agySessionId,
          })
          .catch(() => {});
      }
    }
  }

  dispose(): void {
    const upstream = this.upstream;
    this.upstream = null;
    if (upstream) {
      upstream.closed = true;
      upstream.ipc?.close();
      try {
        upstream.connection.close();
      } catch {}
      upstream.proc.cleanup();
    }
    for (const run of this.activeByBbId.values()) {
      run.accepting = false;
      run.closed = true;
      run.queue.failAll(new Error("agy acp adapter disposed"));
    }
    this.activeByBbId.clear();
    this.activeByAgyId.clear();
    this.routesByBbId.clear();
    this.routesByAgyId.clear();
  }

  async runPrompt(
    sessionId: string,
    session: Session,
    promptInput: PromptInput,
    client: ProxyClient,
    bridgeQueuesLateInputs = false,
    options?: {
      skipConfigSync?: boolean;
      requireResumeCapability?: boolean;
    },
  ): Promise<PromptOutcome> {
    const { blocks, steerText } = normalizePromptBlocks(promptInput);
    const current = this.activeByBbId.get(sessionId);
    if (current) {
      return this.steer(current, steerText, client);
    }

    const effectiveCwd = session.cwd || this.config.workingDir;
    let upstream: UpstreamConnection;
    try {
      upstream = await this.ensureUpstream(effectiveCwd);
    } catch (error) {
      const { message, code } = extractErrorDetails(error);
      return {
        stopReason: "end_turn",
        conversationId: session.conversationId,
        lastStepIdx: session.lastStepIdx,
        hadUpdates: false,
        error: `failed to run agy: ${message}`,
        ...(code !== undefined ? { errorCode: code } : {}),
      };
    }

    if (options?.requireResumeCapability) {
      const rawInit = upstream.initResult as unknown;
      const agentCaps =
        isRecord(rawInit) && isRecord(rawInit.agentCapabilities)
          ? rawInit.agentCapabilities
          : null;
      const sessionCaps =
        (isRecord(agentCaps?.sessionCapabilities)
          ? agentCaps.sessionCapabilities
          : null) ??
        (isRecord(agentCaps?.session_capabilities)
          ? agentCaps.session_capabilities
          : null);
      if (!sessionCaps?.resume) {
        return {
          stopReason: "end_turn",
          conversationId: session.conversationId,
          lastStepIdx: session.lastStepIdx,
          hadUpdates: false,
          error:
            "Manual compaction is unavailable because the resolved AGY CLI does not advertise ACP session/resume.",
        };
      }
    }

    let route = this.routesByBbId.get(sessionId);
    let agySessionId = route?.agySessionId ?? session.conversationId;

    try {
      if (!agySessionId) {
        const created = await this.newSession(
          {
            cwd: effectiveCwd,
            mcpServers: route?.mcpServers ?? [],
            additionalDirectories: session.additionalDirs,
          },
          client,
        );
        agySessionId = created.agySessionId;
        this.registerRoute(
          sessionId,
          agySessionId,
          client,
          {
            cwd: effectiveCwd,
            mcpServers: route?.mcpServers ?? [],
            additionalDirectories: session.additionalDirs,
          },
          true,
        );
        route = this.routesByBbId.get(sessionId)!;
      } else if (!route || !route.attached) {
        await this.resumeSession(
          sessionId,
          agySessionId,
          {
            cwd: effectiveCwd,
            mcpServers: route?.mcpServers ?? [],
            additionalDirectories: session.additionalDirs,
          },
          client,
        );
        route = this.routesByBbId.get(sessionId)!;
      } else {
        route.client = client;
      }

      if (!options?.skipConfigSync) {
        await this.syncSessionConfig(sessionId, {
          modelId: session.modelId,
          thoughtLevel: session.thoughtLevel ?? null,
          mode: session.permissionMode,
        });
      }
    } catch (error) {
      const { message, code } = extractErrorDetails(error);
      return {
        stopReason: "end_turn",
        conversationId: agySessionId ?? session.conversationId,
        lastStepIdx: session.lastStepIdx,
        hadUpdates: false,
        error: message,
        ...(code !== undefined ? { errorCode: code } : {}),
      };
    }

    const run: ActiveRun = {
      bbSessionId: sessionId,
      agySessionId,
      queue: new SteerQueue(),
      accepting: true,
      closed: false,
      cancelled: false,
      hadUpdates: false,
    };
    this.activeByBbId.set(sessionId, run);
    this.activeByAgyId.set(agySessionId, run);

    let continuing: SteerEntry | undefined;
    let continuingSubmitted = false;
    try {
      let outcome = await this.sendPrompt(upstream, run, blocks);
      while (
        !outcome.error &&
        outcome.stopReason === "end_turn" &&
        !run.cancelled
      ) {
        continuing = run.queue.takeUnclaimed();
        if (!continuing) break;
        if (bridgeQueuesLateInputs) {
          continuing.resolve("queueRequired");
          continuing = undefined;
          continue;
        }
        continuingSubmitted = false;
        const next = await this.sendPrompt(
          upstream,
          run,
          [{ type: "text", text: continuing.text }],
          () => {
            continuingSubmitted = true;
          },
        );
        if (!next.error && next.stopReason === "end_turn" && !run.cancelled) {
          continuing.resolve("queued");
        } else {
          const SteerError = continuingSubmitted ? SubmittedSteerError : Error;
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
      return {
        ...outcome,
        conversationId: agySessionId,
        lastStepIdx: session.lastStepIdx,
      };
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
      this.activeByBbId.delete(sessionId);
      if (this.activeByAgyId.get(agySessionId) === run) {
        this.activeByAgyId.delete(agySessionId);
      }
    }
  }

  private async sendPrompt(
    upstream: UpstreamConnection,
    run: ActiveRun,
    blocks: unknown[],
    onSubmitted?: () => void,
  ): Promise<Omit<PromptOutcome, "conversationId" | "lastStepIdx">> {
    if (run.cancelled) {
      return { stopReason: "cancelled", hadUpdates: run.hadUpdates };
    }
    try {
      onSubmitted?.();
      const result = await upstream.connection.agent.request(
        methods.agent.session.prompt,
        {
          sessionId: run.agySessionId,
          prompt: blocks,
        } as never,
      );
      const stopReason = run.cancelled
        ? "cancelled"
        : extractStopReason(result);
      const usage = extractUsage(result);
      return {
        stopReason,
        hadUpdates: run.hadUpdates,
        ...(usage ? { usage } : {}),
      };
    } catch (error) {
      if (run.cancelled) {
        return { stopReason: "cancelled", hadUpdates: run.hadUpdates };
      }
      const { message, code } = extractErrorDetails(error);
      return {
        stopReason: "end_turn",
        hadUpdates: run.hadUpdates,
        error: message,
        ...(code !== undefined ? { errorCode: code } : {}),
      };
    }
  }

  private async steer(
    run: ActiveRun,
    promptText: string,
    client: ProxyClient,
  ): Promise<PromptOutcome> {
    const fail = (error: string): PromptOutcome => ({
      stopReason: "end_turn",
      conversationId: run.agySessionId,
      lastStepIdx: -1,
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
        conversationId: run.agySessionId,
        lastStepIdx: -1,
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
}
