import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AuthenticateResponse,
  ForkSessionRequest,
  CloseSessionResponse,
  DeleteSessionResponse,
  InitializeResponse,
  ListSessionsResponse,
  LoadSessionResponse,
  LogoutResponse,
  NewSessionResponse,
  PromptResponse,
  ResumeSessionResponse,
  SessionConfigOption,
  SetSessionConfigOptionResponse,
} from "@agentclientprotocol/sdk";
import { RequestError } from "@agentclientprotocol/sdk";
import { BinaryReader } from "@bufbuild/protobuf/wire";
import { formatAgyLoginCommand, probeAgyCapabilities } from "../agy/cli";
import { compactConversation } from "../agy/compact";
import {
  type AgyModelCatalog,
  type AgyModelLoadResult,
  buildAgyModelCatalog,
  computeAgyAccountFingerprint,
  isAgyAuthError,
  loadScopedAgyModels,
  readBinaryStatKey,
  resolveAgyModelContext,
  resolveModelSelection,
} from "../agy/models";
import { type DiscoveredModel, runNonInteractivePrompt } from "../agy/process";
import {
  assertForkCheckpointBoundary,
  checkpointKey,
  forkConversation,
  forkLastStep,
  parseAgyCheckpoint,
  turnCheckpoint,
} from "../agy/fork";
import { formatUsageOutput } from "../agy/usage-format";
import {
  AUTH_METHOD_ID,
  AVAILABLE_COMMANDS,
  DEFAULT_MODE_ID,
  MODE_CONFIG_ID,
  MODEL_CONFIG_ID,
  MODELS_CACHE_FILE,
  PLAN_MODE_ID,
  SANDBOX_CONFIG_ID,
  STATE_DIR,
  THOUGHT_LEVEL_CONFIG_ID,
} from "../constants";
import {
  conversationDbPath,
  READ_ONLY_DB_OPTIONS,
} from "../conversation/database";
import { ReplayCache } from "../conversation/replay";
import { SessionStore } from "../store/sessionStore";
import { newSession, type Session } from "../types/session";
import { Adapter, type PromptOutcome } from "./adapter";
import type { AcpClient } from "./client";
import { SessionManager } from "./sessions";

export interface AgentConfig {
  binary: string;
  appDataDir?: string;
  conversationsDir: string;
  workingDir: string;
  skipNarration: boolean;
  version: string;
  stateDir?: string;
  hookBundleDir?: string;
  env?: NodeJS.ProcessEnv;
}

type Json = Record<string, unknown>;

interface ConfigResult {
  configOptions: SessionConfigOption[];
  models?: {
    currentModelId: string;
    availableModels: Array<{
      modelId: string;
      name: string;
      _meta?: Record<string, unknown>;
    }>;
  };
}

export class AgyAcpAgent {
  private readonly sessions: SessionManager;
  private readonly adapter: Adapter;
  private readonly queueOnly = new WeakSet<Session>();
  private readonly replayCache = new ReplayCache();
  private readonly stateDir: string;
  private readonly modelsCacheFile: string;
  private availableModels: DiscoveredModel[] = [];
  private modelCatalog: AgyModelCatalog = buildAgyModelCatalog([]);
  private lastModelLoad: AgyModelLoadResult | null = null;
  private lastBinaryStatKey: string | null = null;
  private modelRefreshInFlight: Promise<AgyModelLoadResult> | null = null;
  private readonly activeClients = new Map<string, AcpClient>();
  private checkpointForkSupported: boolean | null = null;
  private readonly activeCompactions = new Map<string, AbortController>();

  constructor(private readonly config: AgentConfig) {
    this.stateDir = config.stateDir ?? STATE_DIR;
    this.modelsCacheFile =
      config.stateDir !== undefined
        ? path.join(this.stateDir, "models.json")
        : MODELS_CACHE_FILE;
    this.sessions = new SessionManager(
      new SessionStore(
        path.join(this.stateDir, "sessions.json"),
        this.stateDir,
      ),
    );
    this.adapter = new Adapter({
      binary: config.binary,
      appDataDir: config.appDataDir,
      conversationsDir: config.conversationsDir,
      workingDir: config.workingDir,
      skipNarration: config.skipNarration,
      env: config.env,
    });

    if (config.binary) {
      this.modelRefreshInFlight = this.refreshModels();
    }
  }

  private loginCommand(): string {
    return this.config.binary
      ? formatAgyLoginCommand(this.config.binary)
      : "agy login";
  }

  private authRequiredError(): RequestError {
    return new RequestError(
      -32000,
      `Authentication required. Run \`${this.loginCommand()}\` on the machine to sign in.`,
    );
  }

  private refreshModels(): Promise<AgyModelLoadResult> {
    const binaryStatKey = readBinaryStatKey(this.config.binary);
    const task = loadScopedAgyModels({
      binary: this.config.binary,
      stateDir: this.stateDir,
      cacheFile: this.modelsCacheFile,
      env: this.config.env,
    }).then((result) => {
      const previousJson = JSON.stringify(this.availableModels);
      this.lastModelLoad = result;
      this.lastBinaryStatKey = binaryStatKey;
      this.availableModels = result.ok ? result.models : [];
      this.modelCatalog = result.catalog;
      if (JSON.stringify(this.availableModels) !== previousJson) {
        this.pushConfigOptionUpdates();
      }
      return result;
    });
    const tracked = task.finally(() => {
      if (this.modelRefreshInFlight === tracked) {
        this.modelRefreshInFlight = null;
      }
    });
    this.modelRefreshInFlight = tracked;
    return tracked;
  }

  private async ensureModels(options?: {
    forceRefresh?: boolean;
  }): Promise<AgyModelLoadResult> {
    if (this.modelRefreshInFlight) {
      const inFlight = await this.modelRefreshInFlight;
      if (!options?.forceRefresh && inFlight.ok && inFlight.source === "live") {
        return inFlight;
      }
    }
    if (!this.config.binary) {
      if (this.lastModelLoad) return this.lastModelLoad;
      const fallback = await loadScopedAgyModels({
        binary: "",
        stateDir: this.stateDir,
        cacheFile: this.modelsCacheFile,
        env: this.config.env,
      });
      this.lastModelLoad = fallback;
      return fallback;
    }
    if (
      !options?.forceRefresh &&
      this.lastModelLoad?.ok &&
      this.lastModelLoad.source === "live"
    ) {
      const currentBinaryStatKey = readBinaryStatKey(this.config.binary);
      const currentAccountFingerprint = computeAgyAccountFingerprint(
        this.lastModelLoad.context.accountHome,
        this.config.env ?? process.env,
      );
      if (
        currentBinaryStatKey !== null &&
        currentBinaryStatKey === this.lastBinaryStatKey &&
        currentAccountFingerprint ===
          this.lastModelLoad.context.accountFingerprint
      ) {
        return this.lastModelLoad;
      }
      const currentContext = await resolveAgyModelContext(
        this.config.binary,
        this.config.env,
      );
      if (currentContext.contextKey === this.lastModelLoad.context.contextKey) {
        this.lastBinaryStatKey = currentBinaryStatKey;
        return this.lastModelLoad;
      }
    }
    return this.refreshModels();
  }

  private async ensureAuthenticatedModels(options?: {
    forceRefresh?: boolean;
  }): Promise<AgyModelLoadResult> {
    const loaded = await this.ensureModels(options);
    if (!loaded.ok && loaded.kind === "unauthenticated") {
      throw this.authRequiredError();
    }
    return loaded;
  }

  async listModels() {
    await this.ensureAuthenticatedModels();
    const families = this.modelCatalog.families;
    return {
      models: families.map((family) => ({
        id: family.id,
        name: family.name,
        description: `Google Antigravity ${family.name}`,
      })),
      currentModelId: families[0]?.id,
    };
  }

  async initialize(): Promise<InitializeResponse> {
    const [probed] = await Promise.all([
      this.config.binary
        ? probeAgyCapabilities(this.config.binary, {
            env: this.config.env,
            cwd: this.config.workingDir,
            hookBundleDir: this.config.hookBundleDir,
          })
        : Promise.resolve(null),
      this.config.binary
        ? this.ensureModels().catch(() => null)
        : Promise.resolve(null),
    ]);
    const steerAvailable = probed?.steerAvailable ?? false;
    this.adapter.setSteerAvailable(steerAvailable);
    this.checkpointForkSupported = probed
      ? probed.forkProbe.checkpointSupported
      : null;
    const loginCommand = this.loginCommand();
    const response: InitializeResponse = {
      protocolVersion: 1,
      agentInfo: { name: "Antigravity", version: this.config.version },
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, embeddedContext: true },
        sessionCapabilities: {
          fork: probed?.forkCapability,
          list: {},
          delete: {},
          resume: {},
          close: {},
          additionalDirectories: {},
        },
        auth: { logout: {} },
      },
      authMethods: [
        {
          id: AUTH_METHOD_ID,
          name: "Google Sign In",
          description:
            "Antigravity uses Google OAuth2 credentials managed by the agy CLI. " +
            `Run \`${loginCommand}\` to configure authentication if needed.`,
        },
      ],
    };
    return steerAvailable
      ? {
          ...response,
          _meta: { midTurnSteering: true, "bb/steerReceipts": true },
        }
      : response;
  }

  authenticate(params: { methodId?: string }): AuthenticateResponse {
    if (params.methodId && params.methodId !== AUTH_METHOD_ID) {
      throw RequestError.invalidParams(
        undefined,
        `unknown auth method: ${params.methodId}`,
      );
    }
    return {};
  }

  logout(): LogoutResponse {
    return {};
  }

  async newSession(
    params: { cwd?: string; additionalDirectories?: string[] },
    client: AcpClient,
  ): Promise<NewSessionResponse> {
    await this.ensureAuthenticatedModels();
    const cwd = params.cwd || this.config.workingDir;
    const additionalDirs = params.additionalDirectories ?? [];
    const { sessionId, session } = this.sessions.create(cwd, additionalDirs);
    const defaultFamily = this.modelCatalog.families[0] ?? null;
    session.modelId = defaultFamily?.id ?? null;
    session.thoughtLevel = defaultFamily?.defaultEffort ?? null;
    this.activeClients.set(sessionId, client);
    this.announceSession(client, sessionId, session);
    return { sessionId, ...this.configResult(session) };
  }

  private async restoreVerifiedSession(
    sessionId: string,
    cwd: string,
  ): Promise<Session> {
    if (sessionId.startsWith("native:")) {
      return this.sessions.restoreHistory(
        sessionId,
        this.config.conversationsDir,
        cwd,
      );
    }
    const session = await this.sessions.ensure(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);
    if (!session.conversationId && !session.modelId)
      throw new Error("Missing AGY session history mapping");
    return session;
  }

  async forkSession(params: ForkSessionRequest, client: AcpClient) {
    await this.ensureAuthenticatedModels();
    const source = await this.restoreVerifiedSession(
      params.sessionId,
      this.config.workingDir,
    );
    if (!source?.conversationId)
      throw RequestError.resourceNotFound(params.sessionId);
    const cwd = params.cwd || source.cwd;
    const checkpoint = parseAgyCheckpoint(params._meta?.[checkpointKey]);
    const conversationId = await forkConversation(
      this.config.binary,
      cwd,
      source.conversationId,
      checkpoint,
      this.config.env,
      this.config.appDataDir,
    );
    if (checkpoint !== undefined) {
      assertForkCheckpointBoundary(
        this.config.conversationsDir,
        source.conversationId,
        conversationId,
        checkpoint,
      );
    }
    const lastStepIdx = forkLastStep(
      this.config.conversationsDir,
      conversationId,
    );
    const { sessionId, session } = this.sessions.create(
      cwd,
      params.additionalDirectories ?? source.additionalDirs,
    );
    session.conversationId = conversationId;
    session.lastStepIdx = lastStepIdx;
    session.modelId = source.modelId;
    session.thoughtLevel = source.thoughtLevel ?? null;
    session.permissionMode = source.permissionMode;
    session.sandbox = source.sandbox;
    await this.sessions.persist(sessionId, session);
    this.activeClients.set(sessionId, client);
    this.announceSession(client, sessionId, session);
    return { sessionId, ...this.configResult(session) };
  }

  async loadSession(
    params: {
      sessionId?: string;
      cwd?: string;
      additionalDirectories?: string[];
    },
    client: AcpClient,
  ): Promise<LoadSessionResponse> {
    const sessionId = this.requireSessionId(params.sessionId);
    const session = await this.restoreVerifiedSession(
      sessionId,
      params.cwd ?? this.config.workingDir,
    );

    await this.ensureAuthenticatedModels();

    if (params.cwd && params.cwd !== session.cwd) {
      session.cwd = params.cwd;
    }
    if (params.additionalDirectories) {
      session.additionalDirs = params.additionalDirectories;
    }
    if (!session.modelId && this.modelCatalog.families.length > 0) {
      const defaultFamily = this.modelCatalog.families[0]!;
      session.modelId = defaultFamily.id;
      session.thoughtLevel = defaultFamily.defaultEffort;
    }

    if (session.conversationId) {
      const replay = this.replayCache.get(
        this.config.conversationsDir,
        session.conversationId,
        { skipNarration: this.config.skipNarration, cwd: session.cwd },
      );
      if (replay && replay.updates.length > 0) {
        for (const update of replay.updates) {
          await client.update(sessionId, update);
        }
        session.lastStepIdx = replay.maxIdx;
        await this.sessions.persist(sessionId, session);
      }
    }

    this.activeClients.set(sessionId, client);
    this.announceSession(client, sessionId, session);
    return this.configResult(session);
  }

  async resumeSession(
    params: {
      sessionId?: string;
      cwd?: string;
      additionalDirectories?: string[];
    },
    client: AcpClient,
  ): Promise<ResumeSessionResponse> {
    const sessionId = this.requireSessionId(params.sessionId);
    const session = await this.restoreVerifiedSession(
      sessionId,
      params.cwd ?? this.config.workingDir,
    );

    await this.ensureAuthenticatedModels();

    let dirty = false;
    if (params.cwd && params.cwd !== session.cwd) {
      session.cwd = params.cwd;
      dirty = true;
    }
    if (params.additionalDirectories) {
      session.additionalDirs = params.additionalDirectories;
      dirty = true;
    }
    if (!session.modelId && this.modelCatalog.families.length > 0) {
      const defaultFamily = this.modelCatalog.families[0]!;
      session.modelId = defaultFamily.id;
      session.thoughtLevel = defaultFamily.defaultEffort;
      dirty = true;
    }
    if (dirty) await this.sessions.persist(sessionId, session);

    this.activeClients.set(sessionId, client);
    this.announceSession(client, sessionId, session);
    return this.configResult(session);
  }

  async listSessions(params: { cwd?: string }): Promise<ListSessionsResponse> {
    const all = await this.sessions.list();
    const sessions = all
      .filter((entry) => !params.cwd || entry.session.cwd === params.cwd)
      .map((entry) => ({
        sessionId: entry.sessionId,
        cwd: entry.session.cwd || this.config.workingDir,
        title: entry.session.title ?? null,
        updatedAt: entry.session.updatedAt ?? null,
      }));
    return { sessions };
  }

  async deleteSession(params: {
    sessionId?: string;
  }): Promise<DeleteSessionResponse> {
    const sessionId = this.requireSessionId(params.sessionId);
    this.adapter.cancel(sessionId);
    const deleted = await this.sessions.delete(sessionId);
    if (!deleted) throw RequestError.resourceNotFound(sessionId);
    this.activeClients.delete(sessionId);
    return {};
  }

  closeSession(params: { sessionId?: string }): CloseSessionResponse {
    const sessionId = params.sessionId;
    if (sessionId) {
      this.adapter.cancel(sessionId);
      this.sessions.evict(sessionId);
      this.activeClients.delete(sessionId);
    }
    return {};
  }

  async prompt(
    params: {
      sessionId?: string;
      prompt?: unknown;
      _meta?: Record<string, unknown> | null;
    },
    client: AcpClient,
  ): Promise<PromptResponse> {
    const sessionId = this.requireSessionId(params.sessionId);

    const session = await this.sessions.ensure(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);

    const active = this.adapter.hasActiveRun(sessionId);
    const receipt = params._meta?.["bb/steerReceipts"];
    const userText = rawPromptText(params.prompt).trim();
    if (receipt === "primary") this.queueOnly.delete(session);
    if (
      receipt === "steer" &&
      (!active ||
        this.queueOnly.has(session) ||
        !isSteerablePrompt(params.prompt) ||
        userText.startsWith("/"))
    ) {
      this.queueOnly.add(session);
      return {
        stopReason: "end_turn",
        _meta: { "bb/steerReceipt": "queueRequired" },
      };
    }
    if (active) {
      if (!isSteerablePrompt(params.prompt)) {
        throw RequestError.invalidParams(
          undefined,
          "Prompt already in flight. This content requires a separate prompt.",
        );
      }
      if (userText.startsWith("/")) {
        throw RequestError.invalidParams(
          undefined,
          "Prompt already in flight. Slash commands require a separate prompt.",
        );
      }
    }
    if (!active && (userText === "/usage" || userText.startsWith("/usage "))) {
      const output = await runNonInteractivePrompt(
        this.config.binary,
        "/usage",
        session.cwd,
        this.config.env,
      );
      await client.update(sessionId, {
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text: output ? formatUsageOutput(output) : "No usage data available.",
        },
      });
      return { stopReason: "end_turn" };
    }
    if (
      !active &&
      (userText === "/compact" || userText.startsWith("/compact "))
    ) {
      if (!session.conversationId) {
        throw RequestError.invalidParams(
          undefined,
          "Cannot compact before a conversation has started.",
        );
      }
      if (!this.config.binary) {
        throw RequestError.internalError(
          undefined,
          "Manual compaction requires an executable AGY CLI.",
        );
      }
      const controller = new AbortController();
      this.activeCompactions.set(sessionId, controller);
      try {
        const result = await compactConversation({
          binary: this.config.binary,
          cwd: session.cwd || this.config.workingDir,
          conversationId: session.conversationId,
          promptText: userText,
          appDataDir: this.config.appDataDir,
          env: this.config.env,
          signal: controller.signal,
          onUpdate: async (update) => {
            await client.update(sessionId, update);
          },
        });
        try {
          session.lastStepIdx = forkLastStep(
            this.config.conversationsDir,
            session.conversationId,
          );
          session.updatedAt = new Date().toISOString();
          await this.sessions.persist(sessionId, session);
        } catch {}
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code =
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          typeof error.code === "number"
            ? error.code
            : null;
        if (code === -32000 || isAgyAuthError(message)) {
          throw this.authRequiredError();
        }
        throw RequestError.internalError(undefined, message);
      } finally {
        if (this.activeCompactions.get(sessionId) === controller) {
          this.activeCompactions.delete(sessionId);
        }
      }
    }

    const previousStep = session.lastStepIdx;
    let executionSession = session;
    let requestedConcreteModelId: string | null = session.modelId;
    if (!active) {
      const loaded = await this.ensureAuthenticatedModels();
      const selectedModel =
        this.resolveEffectiveModel(session) ??
        this.modelCatalog.families[0]?.id ??
        null;
      if (selectedModel === null) {
        throw RequestError.internalError(
          undefined,
          "No Antigravity model is selected and model discovery returned no models; refusing to run agy with an implicit default.",
        );
      }
      if (this.modelCatalog.families.length > 0) {
        const resolved = resolveModelSelection(
          this.modelCatalog,
          selectedModel,
          session.thoughtLevel,
        );
        if (!resolved.ok) {
          throw RequestError.invalidParams(
            undefined,
            `${resolved.message} Choose an available model and retry.`,
          );
        }
        session.modelId = resolved.displayModelId;
        session.thoughtLevel = resolved.effort;
        requestedConcreteModelId = resolved.concreteModelId;
        executionSession = {
          ...session,
          modelId: resolved.concreteModelId,
        };
      } else if (this.config.binary) {
        const detail = loaded.ok ? "empty catalog" : loaded.reason;
        throw RequestError.internalError(
          undefined,
          `Could not verify model "${selectedModel}" because Antigravity model discovery failed (${detail}); refusing to run agy with an unverified model.`,
        );
      } else {
        session.modelId = selectedModel;
        requestedConcreteModelId = selectedModel;
      }
    }

    const imagePaths: string[] = [];
    let outcome: PromptOutcome | undefined;
    try {
      const rawText =
        active && isPlainTextPrompt(params.prompt)
          ? userText
          : promptText(params.prompt, imagePaths);
      outcome = await this.adapter.runPrompt(
        sessionId,
        executionSession,
        rawText,
        client,
        receipt === "primary",
      );
    } finally {
      if (
        outcome === undefined ||
        (active &&
          (outcome.error || outcome.queueRequired) &&
          !outcome.steerSubmitted)
      ) {
        for (const imagePath of imagePaths) {
          try {
            fs.rmSync(imagePath, { force: true });
          } catch (error) {
            console.warn(
              "[agy-acp] Could not remove an unused image attachment",
              error,
            );
          }
        }
      }
    }

    if (outcome.steered) {
      if (receipt === "steer") {
        const status = outcome.error
          ? outcome.steerSubmitted
            ? "unknown"
            : "notSent"
          : outcome.queueRequired
            ? "queueRequired"
            : "confirmed";
        return { stopReason: "end_turn", _meta: { "bb/steerReceipt": status } };
      }
      if (outcome.error) {
        throw RequestError.internalError(undefined, outcome.error);
      }
      return { stopReason: "end_turn" };
    }

    if (session.conversationId === null) {
      session.conversationId = outcome.conversationId;
    }
    if (outcome.conversationId !== null) {
      session.lastStepIdx = outcome.lastStepIdx;
      session.updatedAt = new Date().toISOString();
      const observedModel = readObservedTurnModel(
        this.config.conversationsDir,
        outcome.conversationId,
        this.availableModels,
      );
      if (
        observedModel !== null &&
        requestedConcreteModelId !== null &&
        observedModel !== requestedConcreteModelId
      ) {
        console.warn(
          `[agy-acp] WARN: requested model "${requestedConcreteModelId}" but agy executed "${observedModel}"`,
        );
        const observedSelection =
          this.modelCatalog.families.length > 0
            ? resolveModelSelection(this.modelCatalog, observedModel, null)
            : null;
        if (observedSelection?.ok) {
          session.modelId = observedSelection.displayModelId;
          session.thoughtLevel = observedSelection.effort;
        } else {
          session.modelId = observedModel;
          session.thoughtLevel = null;
        }
        const opts = this.configOptions(session);
        if (opts.length > 0) {
          await client
            .update(sessionId, {
              sessionUpdate: "config_option_update",
              configOptions: opts,
            } as never)
            .catch(() => {});
        }
      }
      await this.sessions.persist(sessionId, session);
    }

    if (outcome.error)
      throw RequestError.internalError(undefined, outcome.error);

    const point =
      this.checkpointForkSupported !== false &&
      outcome.stopReason === "end_turn" &&
      outcome.conversationId &&
      this.config.conversationsDir
        ? turnCheckpoint(
            this.config.conversationsDir,
            outcome.conversationId,
            previousStep,
            outcome.lastStepIdx,
          )
        : undefined;
    return point
      ? { stopReason: outcome.stopReason, _meta: { [checkpointKey]: point } }
      : { stopReason: outcome.stopReason };
  }

  cancel(params: { sessionId?: string }): void {
    if (params.sessionId) {
      this.activeCompactions.get(params.sessionId)?.abort();
      this.adapter.cancel(params.sessionId);
    }
  }

  async setConfigOption(params: {
    sessionId?: string;
    configId?: string;
    value?: unknown;
  }): Promise<SetSessionConfigOptionResponse> {
    const sessionId = this.requireSessionId(params.sessionId);
    if (
      params.configId !== MODEL_CONFIG_ID &&
      params.configId !== THOUGHT_LEVEL_CONFIG_ID &&
      params.configId !== MODE_CONFIG_ID &&
      params.configId !== SANDBOX_CONFIG_ID
    ) {
      throw RequestError.invalidParams(
        undefined,
        `unknown configId: ${params.configId}`,
      );
    }
    const session = await this.requireSession(sessionId);
    if (params.configId === SANDBOX_CONFIG_ID) {
      if (typeof params.value !== "boolean") {
        throw RequestError.invalidParams(
          undefined,
          "sandbox value must be a boolean",
        );
      }
      session.sandbox = params.value;
    } else {
      const value = typeof params.value === "string" ? params.value : "";
      if (!value) throw RequestError.invalidParams(undefined, "missing value");
      if (params.configId === MODEL_CONFIG_ID) {
        await this.ensureAuthenticatedModels();
        if (this.modelCatalog.families.length === 0) {
          throw RequestError.invalidParams(
            undefined,
            `Model "${value}" is unavailable because no Antigravity models could be discovered.`,
          );
        }
        const resolved = resolveModelSelection(this.modelCatalog, value, null);
        if (!resolved.ok) {
          throw RequestError.invalidParams(undefined, resolved.message);
        }
        session.modelId = resolved.displayModelId;
        session.thoughtLevel = resolved.effort;
      } else if (params.configId === THOUGHT_LEVEL_CONFIG_ID) {
        await this.ensureAuthenticatedModels();
        const activeModel =
          this.resolveEffectiveModel(session) ??
          this.modelCatalog.families[0]?.id ??
          null;
        if (!activeModel || this.modelCatalog.families.length === 0) {
          throw RequestError.invalidParams(
            undefined,
            "No Antigravity model is selected.",
          );
        }
        const resolved = resolveModelSelection(
          this.modelCatalog,
          activeModel,
          value,
        );
        if (!resolved.ok) {
          throw RequestError.invalidParams(undefined, resolved.message);
        }
        session.modelId = resolved.displayModelId;
        session.thoughtLevel = resolved.effort;
      } else if (params.configId === MODE_CONFIG_ID) {
        session.permissionMode = value;
      }
    }
    await this.sessions.persist(sessionId, session);
    return { configOptions: this.configOptions(session) };
  }

  listResources(): Json {
    return { resources: [] };
  }
  listPrompts(): Json {
    return { prompts: [] };
  }
  listTools(): Json {
    return { tools: [] };
  }

  private requireSessionId(sessionId: string | undefined): string {
    if (!sessionId) {
      throw RequestError.invalidParams(undefined, "missing sessionId");
    }
    return sessionId;
  }

  private async requireSession(sessionId: string): Promise<Session> {
    const session = await this.sessions.ensure(sessionId);
    if (!session) throw RequestError.resourceNotFound(sessionId);
    return session;
  }

  private pushConfigOptionUpdates(): void {
    for (const [sessionId, client] of this.activeClients) {
      void this.sessions.ensure(sessionId).then((session) => {
        if (!session) return;
        const opts = this.configOptions(session);
        if (opts.length === 0) return;
        void client
          .update(sessionId, {
            sessionUpdate: "config_option_update",
            configOptions: opts,
          } as never)
          .catch(() => {});
      });
    }
  }

  private announceSession(
    client: AcpClient,
    sessionId: string,
    session: Session,
  ): void {
    setTimeout(() => {
      void (async () => {
        await client
          .update(sessionId, {
            sessionUpdate: "available_commands_update",
            availableCommands: AVAILABLE_COMMANDS,
          } as never)
          .catch(() => {});

        const opts = this.configOptions(session);
        if (opts.length > 0) {
          await client
            .update(sessionId, {
              sessionUpdate: "config_option_update",
              configOptions: opts,
            } as never)
            .catch(() => {});
        }
      })();
    }, 50);
  }

  private configResult(session: Session): ConfigResult {
    const families = this.modelCatalog.families;
    const configOptions = this.configOptions(session);
    if (families.length === 0) {
      return { configOptions };
    }
    const modelOpt = configOptions.find((opt) => opt.id === MODEL_CONFIG_ID);
    const currentModelId =
      modelOpt &&
      "currentValue" in modelOpt &&
      typeof modelOpt.currentValue === "string"
        ? modelOpt.currentValue
        : families[0]!.id;
    return {
      configOptions,
      models: {
        currentModelId,
        availableModels: families.map((family) => ({
          modelId: family.id,
          name: family.name,
          _meta: {
            antigravity: {
              supportsReasoningEffort: family.efforts.length > 0,
              reasoningEfforts: family.efforts.map((effort) => ({
                value: effort.value,
                label: effort.name,
                default: effort.value === family.defaultEffort,
              })),
              ...(family.defaultEffort !== null
                ? { reasoningEffort: family.defaultEffort }
                : {}),
            },
          },
        })),
      },
    };
  }

  private resolveEffectiveModel(session: Session): string | null {
    if (
      typeof session.modelId === "string" &&
      session.modelId.trim().length > 0
    ) {
      return session.modelId;
    }
    return this.modelCatalog.families[0]?.id ?? null;
  }

  private configOptions(session: Session): SessionConfigOption[] {
    const options: SessionConfigOption[] = [];
    const families = this.modelCatalog.families;

    if (families.length > 0) {
      const explicitSessionModel =
        typeof session.modelId === "string" && session.modelId.trim().length > 0
          ? session.modelId.trim()
          : null;
      const requestedModel = explicitSessionModel ?? families[0]!.id;
      const resolved = resolveModelSelection(
        this.modelCatalog,
        requestedModel,
        session.thoughtLevel,
      );
      const currentModel = resolved.ok
        ? resolved.displayModelId
        : (explicitSessionModel ?? families[0]!.id);
      const optionItems = families.map((family) => ({
        value: family.id,
        name: family.name,
      }));
      if (
        resolved.ok &&
        !optionItems.some((item) => item.value === resolved.displayModelId)
      ) {
        optionItems.push({
          value: resolved.displayModelId,
          name: resolved.displayModelId,
        });
      }
      options.push({
        id: MODEL_CONFIG_ID,
        name: "Model",
        category: "model",
        type: "select",
        currentValue: currentModel,
        options: optionItems,
      });

      const activeFamily = resolved.ok ? resolved.family : null;
      if (activeFamily && activeFamily.efforts.length > 0) {
        options.push({
          id: THOUGHT_LEVEL_CONFIG_ID,
          name: "Thinking Level",
          category: "thought_level",
          type: "select",
          currentValue:
            (resolved.ok ? resolved.effort : null) ??
            activeFamily.defaultEffort!,
          options: activeFamily.efforts.map((effort) => ({
            value: effort.value,
            name: effort.name,
          })),
        });
      }
    }

    const currentMode =
      session.permissionMode === PLAN_MODE_ID ? PLAN_MODE_ID : DEFAULT_MODE_ID;

    options.push({
      id: MODE_CONFIG_ID,
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: currentMode,
      options: [
        {
          value: DEFAULT_MODE_ID,
          name: "Standard",
          description: "Antigravity's standard mode (agy --mode accept-edits)",
        },
        {
          value: PLAN_MODE_ID,
          name: "Plan Mode",
          description:
            "Read-only exploration: agent may only read and search, then returns " +
            "a step-by-step plan without making any changes (agy --mode plan)",
        },
      ],
    });

    options.push({
      id: SANDBOX_CONFIG_ID,
      name: "Sandbox",
      category: "security",
      type: "boolean",
      currentValue: session.sandbox ?? false,
      description: "Run in a sandbox with terminal restrictions enabled",
    });

    return options;
  }
}

function writeImage(
  data: string,
  mimeType: unknown,
  imagePaths: string[],
): string {
  const subtype = typeof mimeType === "string" ? mimeType.split("/")[1] : "";
  const ext = subtype && /^[a-z0-9]{1,10}$/i.test(subtype) ? subtype : "png";
  const tmpPath = path.join(
    os.tmpdir(),
    `agy_acp_img_${crypto.randomUUID()}.${ext}`,
  );
  const fd = fs.openSync(tmpPath, "wx", 0o600);
  imagePaths.push(tmpPath);
  try {
    fs.writeFileSync(fd, Buffer.from(data, "base64"));
  } finally {
    fs.closeSync(fd);
  }
  return tmpPath;
}

function escapeAttr(str: string): string {
  return str.replace(/"/g, "&quot;");
}

function isPlainTextPrompt(prompt: unknown): boolean {
  return (
    Array.isArray(prompt) && prompt.every((block) => block?.type === "text")
  );
}

function isSteerablePrompt(prompt: unknown): boolean {
  return (
    Array.isArray(prompt) &&
    prompt.length > 0 &&
    prompt.every((block: unknown) => {
      if (!block || typeof block !== "object" || !("type" in block))
        return false;
      switch (block.type) {
        case "text":
          return "text" in block && typeof block.text === "string";
        case "image":
          return (
            "data" in block &&
            typeof block.data === "string" &&
            block.data.length > 0
          );
        case "resource_link":
          return (
            "uri" in block &&
            typeof block.uri === "string" &&
            block.uri.length > 0
          );
        case "resource": {
          if (
            !("resource" in block) ||
            !block.resource ||
            typeof block.resource !== "object"
          )
            return false;
          const resource = block.resource as Json;
          return stringField(resource, "text", "content").length > 0;
        }
        default:
          return false;
      }
    })
  );
}

function promptText(prompt: unknown, imagePaths: string[]): string {
  const blocks = Array.isArray(prompt) ? prompt : [];
  const parts: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const obj = block as Record<string, unknown>;
    const type = obj.type;

    if (type === "text" && typeof obj.text === "string") {
      parts.push(`<user_text>\n${obj.text}\n</user_text>`);
    } else if (type === "resource_link") {
      const uri = typeof obj.uri === "string" ? obj.uri : "unknown";
      const label =
        typeof obj.title === "string"
          ? obj.title
          : typeof obj.name === "string"
            ? obj.name
            : uri;
      parts.push(
        `<resource_link uri="${escapeAttr(uri)}" title="${escapeAttr(label)}"/>`,
      );
    } else if (
      type === "resource" &&
      obj.resource &&
      typeof obj.resource === "object"
    ) {
      const r = obj.resource as Record<string, unknown>;
      const uri = typeof r.uri === "string" ? r.uri : "unknown";
      const text = stringField(r, "text", "content");
      if (text)
        parts.push(
          `<embedded_resource uri="${escapeAttr(uri)}">\n${text}\n</embedded_resource>`,
        );
    } else if (type === "image" && typeof obj.data === "string") {
      parts.push(
        `\n[User attached an image file. Absolute path: ${writeImage(obj.data, obj.mimeType, imagePaths)}. You must use your view_file tool on this path to see it.]\n`,
      );
    } else if (typeof obj.text === "string") {
      parts.push(`<user_text>\n${obj.text}\n</user_text>`);
    }
  }
  return parts.join("\n\n").trim();
}

function stringField(obj: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    if (typeof obj[key] === "string") return obj[key] as string;
  }
  return "";
}

function rawPromptText(prompt: unknown): string {
  const blocks = Array.isArray(prompt) ? prompt : [];
  const parts: string[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const obj = block as Record<string, unknown>;
    if (typeof obj.text === "string") {
      parts.push(obj.text);
    }
  }
  return parts.join("\n").trim();
}

const KNOWN_MODEL_ENUM_IDS: Record<number, string> = {
  1318: "gemini-3.8-flash-high",
  1319: "gemini-3.8-flash-medium",
  1320: "gemini-3.8-flash-low",
  1401: "claude-opus-5-5-medium",
  1437: "gemini-4-carbon-medium",
  1526: "gemini-4-hydrogen-medium",
  1532: "gemini-4-neon-high",
  1533: "gemini-4-neon-medium",
  1535: "gemini-4-neon-xhigh",
};

function decodeObservedModelEnum(metadata: Uint8Array): number | null {
  try {
    const reader = new BinaryReader(metadata);
    while (reader.pos < reader.len) {
      const tag = reader.uint32();
      const field = tag >>> 3;
      const wire = tag & 7;
      if (field === 9 && wire === 2) {
        const sub = new BinaryReader(reader.bytes());
        while (sub.pos < sub.len) {
          const subTag = sub.uint32();
          const subField = subTag >>> 3;
          const subWire = subTag & 7;
          if (subField === 1 && subWire === 0) {
            return Number(sub.int64());
          }
          sub.skip(subWire);
        }
        return null;
      }
      reader.skip(wire);
    }
    return null;
  } catch {
    return null;
  }
}

function readObservedModelFromConversationDb(
  conversationsDir: string,
  conversationId: string,
): string | null {
  const dbPath = conversationDbPath(conversationsDir, conversationId);
  if (!fs.existsSync(dbPath)) return null;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(dbPath, READ_ONLY_DB_OPTIONS);
    const row = db
      .prepare(
        "SELECT metadata FROM steps WHERE step_type = 15 AND metadata IS NOT NULL ORDER BY idx DESC LIMIT 1",
      )
      .get();
    if (!row || !(row.metadata instanceof Uint8Array)) return null;
    const modelEnum = decodeObservedModelEnum(row.metadata);
    return modelEnum !== null
      ? (KNOWN_MODEL_ENUM_IDS[modelEnum] ?? null)
      : null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function resolveModelSelectionName(
  displayName: string,
  availableModels: readonly DiscoveredModel[] = [],
): string | null {
  const trimmed = displayName.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  for (const model of availableModels) {
    if (
      model.name.toLowerCase() === lower ||
      model.value.toLowerCase() === lower
    ) {
      return model.value;
    }
  }
  const slug = lower
    .replace(/[()]/g, " ")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return slug || null;
}

export function readObservedTurnModel(
  conversationsDir: string | undefined,
  conversationId: string,
  availableModels: readonly DiscoveredModel[] = [],
): string | null {
  if (!conversationsDir || !conversationId) return null;
  const transcriptPath = path.join(
    path.dirname(conversationsDir),
    "brain",
    conversationId,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );
  let selectionFallback: string | null = null;
  try {
    if (fs.existsSync(transcriptPath)) {
      const lines = fs.readFileSync(transcriptPath, "utf-8").split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim();
        if (!line) continue;
        try {
          const entry = JSON.parse(line) as Record<string, unknown>;
          if (
            entry.type === "PLANNER_RESPONSE" &&
            typeof entry.model === "string" &&
            entry.model.trim().length > 0
          ) {
            return entry.model.trim();
          }
          if (selectionFallback === null && typeof entry.content === "string") {
            const match =
              /Model Selection` from .*? to ([^\n]+?)\.(?:\s|$)/.exec(
                entry.content,
              );
            if (match?.[1]) {
              selectionFallback = resolveModelSelectionName(
                match[1],
                availableModels,
              );
            }
          }
        } catch {}
      }
    }
  } catch {}

  const dbModel = readObservedModelFromConversationDb(
    conversationsDir,
    conversationId,
  );
  if (dbModel !== null) return dbModel;
  return selectionFallback;
}
