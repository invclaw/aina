import {
  createEnvironment,
  createImportedThreadWithEvents,
  ensurePersonalProject,
  findImportedThreadsByProviderThreadIds,
  findOrCreateProjectByLocalPathSource,
  findProjectEnvironmentByHostPath,
  getPublicProjectByLocalPathSource,
  getThreadSyncCandidate,
  listPublicHosts,
  listSyncCandidateThreads,
  syncImportedThreadEvents,
  type ImportedTurnRecord,
  type SyncCandidateThread,
} from "@bb/db";
import {
  canonicalizeHostPath,
  isAbsoluteHostPath,
  type ThreadEventItem,
} from "@bb/domain";
import type { HostDaemonWatchSetNativeSessionTarget } from "@bb/host-daemon-contract";
import {
  nativeSessionImportListHostOutputSchema,
  nativeSessionImportReadHostOutputSchema,
  nativeSessionImportSourcesHostOutputSchema,
  type NativeSessionItem,
  type NativeSessionTranscript,
  type SessionImportCommitFailure,
  type SessionImportCommitRequest,
  type SessionImportCommitResponse,
  type SessionImportCommitSuccess,
  type SessionImportProviderSummary,
  type SessionImportProvidersRequest,
  type SessionImportProvidersResponse,
  type SessionImportSessionsRequest,
  type SessionImportSessionsResponse,
  type SessionImportSyncRequest,
  type SessionImportSyncResponse,
  type SessionImportSyncStatusEntry,
  type SessionImportSyncStatusRequest,
  type SessionImportSyncStatusResponse,
} from "@bb/server-contract";
import { experimental_sessionImportHostContract } from "@get-bb/plugin-sdk/host";
import { ApiError } from "../errors.js";
import type { AppDeps } from "../types.js";
import { DEFAULT_ENVIRONMENT_PROVIDER_ID } from "./environments/environment-provider-ids.js";
import { resolvePrimaryHostId } from "./hosts/primary-host.js";
import { requireNonDestroyedHostWithStatus } from "./lib/entity-lookup.js";
import { callPluginHostRpc } from "./plugins/plugin-host-rpc.js";
import type { ProviderRegistration } from "./providers/provider-registry.js";
import { resolveSystemProviderModels } from "./system/execution-options.js";

const SOURCES_TIMEOUT_MS = 10_000;
const LIST_TIMEOUT_MS = 20_000;
const READ_TIMEOUT_MS = 30_000;
const SYNC_DRIFT_TOLERANCE_MS = 5_000;
const MAX_SYNC_STATUS_PAGES = 5;
const MAX_NATIVE_SESSION_WATCH_TARGETS_PER_PROVIDER = 32;
const DEFAULT_NATIVE_SESSION_WATCH_IGNORES: readonly string[] = [
  "**/.git/**",
  "**/node_modules/**",
  "**/cache/**",
  "**/.cache/**",
  "**/logs/**",
  "**/log/**",
  "**/tmp/**",
  "**/temp/**",
];

interface OnlineTargetHost {
  id: string;
  name: string;
}

function resolveOptionalOnlineHost(
  deps: AppDeps,
  requestedHostId?: string,
): OnlineTargetHost | null {
  if (requestedHostId !== undefined) {
    const host = requireNonDestroyedHostWithStatus(deps, requestedHostId);
    if (!deps.hub.hasDaemonForHost(host.id)) {
      throw new ApiError(
        409,
        "host_offline",
        `Machine "${host.name}" is offline. Bring it online to scan or import conversations.`,
      );
    }
    return { id: host.id, name: host.name };
  }

  const hosts = listPublicHosts(deps.db);
  const primaryId = resolvePrimaryHostId(deps);
  if (primaryId !== null) {
    const primary = hosts.find(
      (host) => host.id === primaryId && deps.hub.hasDaemonForHost(host.id),
    );
    if (primary !== undefined) return { id: primary.id, name: primary.name };
  }
  const firstOnline = hosts.find((host) => deps.hub.hasDaemonForHost(host.id));
  return firstOnline === undefined
    ? null
    : { id: firstOnline.id, name: firstOnline.name };
}

function requireOnlineHost(deps: AppDeps, hostId: string): OnlineTargetHost {
  const host = requireNonDestroyedHostWithStatus(deps, hostId);
  if (!deps.hub.hasDaemonForHost(host.id)) {
    throw new ApiError(
      409,
      "host_offline",
      `Machine "${host.name}" is offline. Bring it online to scan or import conversations.`,
    );
  }
  return { id: host.id, name: host.name };
}

function providerOptionsForHost(
  registration: ProviderRegistration,
  hostId: string,
): Record<string, unknown> | undefined {
  const derived = registration.deriveHostOptions?.(hostId);
  const merged = {
    ...registration.bridgeOptions,
    ...(derived ?? {}),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function requireImportableProvider(deps: AppDeps, providerId: string) {
  const registration = deps.providerRegistry.get(providerId);
  if (registration === null) {
    throw new ApiError(
      404,
      "provider_not_found",
      `Provider "${providerId}" is not available.`,
    );
  }
  if (registration.info.capabilities.supportsSessionImport !== true) {
    throw new ApiError(
      409,
      "provider_session_import_unsupported",
      `Provider "${registration.info.displayName}" does not support conversation import.`,
    );
  }
  const artifact = deps.pluginHostArtifacts.get(registration.pluginId);
  if (artifact === undefined) {
    throw new ApiError(
      409,
      "provider_host_unavailable",
      `Provider "${registration.info.displayName}" does not have an active host worker.`,
    );
  }
  return { registration, artifact };
}

function toProviderSummary(
  registration: ProviderRegistration,
  result: {
    supported: boolean;
    sources: SessionImportProviderSummary["sources"];
  },
): SessionImportProviderSummary {
  const rawTint = registration.info.strings?.iconTint;
  const iconTint =
    rawTint !== undefined &&
    typeof rawTint === "object" &&
    "light" in rawTint &&
    "dark" in rawTint &&
    typeof rawTint.light === "string" &&
    typeof rawTint.dark === "string"
      ? { light: rawTint.light, dark: rawTint.dark }
      : null;

  return {
    providerId: registration.info.id,
    displayName: registration.info.displayName,
    icon: registration.info.icon?.glyph ?? null,
    logoUrl: registration.info.logoUrl ?? null,
    iconTint,
    pluginId: registration.pluginId,
    supported: result.supported,
    sources: result.sources,
  };
}

export async function listSessionImportProviders(
  deps: AppDeps,
  input: SessionImportProvidersRequest,
  signal?: AbortSignal,
): Promise<SessionImportProvidersResponse> {
  await deps.providerRegistry.whenRegistrationsSettled();
  const host = resolveOptionalOnlineHost(deps, input.hostId);
  if (host === null) {
    return {
      hostId: null,
      hostName: null,
      providers: [],
    };
  }

  const disabled = deps.providerRegistry.disabledProviderIds();
  const candidates = deps.providerRegistry
    .list()
    .filter(
      (registration) =>
        !disabled.has(registration.info.id) &&
        registration.info.capabilities.supportsSessionImport === true,
    );

  const results = await Promise.all(
    candidates.map(async (registration) => {
      const artifact = deps.pluginHostArtifacts.get(registration.pluginId);
      if (artifact === undefined) return null;
      const providerOptions = providerOptionsForHost(registration, host.id);
      try {
        const raw = await callPluginHostRpc(deps, {
          pluginId: registration.pluginId,
          contract: experimental_sessionImportHostContract,
          method: "nativeSessionImport.sources",
          input: {
            providerId: registration.info.id,
            ...(providerOptions !== undefined ? { providerOptions } : {}),
          },
          hostId: host.id,
          signal,
          timeoutMs: SOURCES_TIMEOUT_MS,
          artifact,
        });
        const parsed = nativeSessionImportSourcesHostOutputSchema.parse(raw);
        if (!parsed.supported) return null;
        return toProviderSummary(registration, parsed);
      } catch (error) {
        deps.logger.debug(
          {
            providerId: registration.info.id,
            pluginId: registration.pluginId,
            hostId: host.id,
            error: error instanceof Error ? error.message : String(error),
          },
          "Provider does not expose native session import sources",
        );
        return null;
      }
    }),
  );

  return {
    hostId: host.id,
    hostName: host.name,
    providers: results.filter(
      (entry): entry is SessionImportProviderSummary => entry !== null,
    ),
  };
}

export async function listSessionImportSessions(
  deps: AppDeps,
  input: SessionImportSessionsRequest,
  signal?: AbortSignal,
): Promise<SessionImportSessionsResponse> {
  await deps.providerRegistry.whenRegistrationsSettled();
  const host = requireOnlineHost(deps, input.hostId);
  const { registration, artifact } = requireImportableProvider(
    deps,
    input.providerId,
  );
  const providerOptions = providerOptionsForHost(registration, host.id);

  let raw: unknown;
  try {
    raw = await callPluginHostRpc(deps, {
      pluginId: registration.pluginId,
      contract: experimental_sessionImportHostContract,
      method: "nativeSessionImport.list",
      input: {
        providerId: registration.info.id,
        ...(providerOptions !== undefined ? { providerOptions } : {}),
        ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
        ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
      },
      hostId: host.id,
      signal,
      timeoutMs: LIST_TIMEOUT_MS,
      artifact,
    });
  } catch (error) {
    throw new ApiError(
      502,
      "session_import_list_failed",
      error instanceof Error
        ? error.message
        : "Could not list native agent conversations.",
    );
  }

  const parsed = nativeSessionImportListHostOutputSchema.parse(raw);
  const importedBySessionId = findImportedThreadsByProviderThreadIds(deps.db, {
    hostId: host.id,
    providerId: registration.info.id,
    providerThreadIds: parsed.sessions.map((session) => session.sessionId),
  });

  return {
    available: parsed.available,
    nextCursor: parsed.nextCursor,
    sessions: parsed.sessions.map((session) => {
      const existing = importedBySessionId.get(session.sessionId);
      return {
        ...session,
        imported: existing !== undefined,
        importedThreadId: existing?.threadId ?? null,
      };
    }),
  };
}

function projectNameFromCwd(cwd: string): string {
  const segments = cwd.split(/[\\/]+/u).filter((part) => part.length > 0);
  const leaf = segments.at(-1)?.trim();
  if (leaf && leaf.length > 0) {
    return leaf.slice(0, 120);
  }
  return "Imported Workspace";
}

function parseIsoMs(value: string | null | undefined): number | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
}

function toThreadEventItem(item: NativeSessionItem): ThreadEventItem {
  switch (item.type) {
    case "userMessage":
      return {
        type: "userMessage",
        id: item.id,
        content: item.content,
        initiator: "user",
      };
    case "agentMessage":
      return {
        type: "agentMessage",
        id: item.id,
        text: item.text,
      };
    case "reasoning":
      return {
        type: "reasoning",
        id: item.id,
        summary: item.summary,
        content: item.content,
      };
    case "commandExecution":
      return {
        type: "commandExecution",
        id: item.id,
        command: item.command,
        cwd: item.cwd,
        status: item.status,
        approvalStatus: null,
        ...(item.aggregatedOutput !== undefined
          ? { aggregatedOutput: item.aggregatedOutput }
          : {}),
        ...(item.exitCode !== undefined ? { exitCode: item.exitCode } : {}),
        ...(item.durationMs !== undefined
          ? { durationMs: item.durationMs }
          : {}),
      };
    case "toolCall":
      return {
        type: "toolCall",
        id: item.id,
        ...(item.server !== undefined ? { server: item.server } : {}),
        tool: item.tool,
        ...(item.arguments !== undefined ? { arguments: item.arguments } : {}),
        status: item.status,
        ...(item.result !== undefined ? { result: item.result } : {}),
        ...(item.error !== undefined ? { error: item.error } : {}),
        ...(item.durationMs !== undefined
          ? { durationMs: item.durationMs }
          : {}),
      };
    case "webSearch":
      return {
        type: "webSearch",
        id: item.id,
        queries: item.queries,
        resultText: item.resultText,
      };
    case "imageView":
      return {
        type: "imageView",
        id: item.id,
        path: item.path,
      };
  }
}

function deriveTitleFallback(
  transcript: NativeSessionTranscript,
  fallbackTitle: string | null,
): string | null {
  for (const turn of transcript.turns) {
    for (const item of turn.items) {
      if (item.type !== "userMessage") continue;
      const text = item.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join(" ")
        .replace(/\s+/gu, " ")
        .trim();
      if (text.length > 0) {
        return text.slice(0, 200);
      }
    }
  }
  return fallbackTitle;
}

function resolveOrCreateProjectAndEnvironment(
  deps: AppDeps,
  args: {
    hostId: string;
    cwd: string;
    createdProjectIds: Set<string>;
  },
): { projectId: string; environmentId: string; projectCreated: boolean } {
  if (!isAbsoluteHostPath(args.cwd)) {
    const personal = ensurePersonalProject(deps.db);
    const existingEnv = findProjectEnvironmentByHostPath(
      deps.db,
      personal.id,
      args.hostId,
      args.cwd,
    );
    const env =
      existingEnv !== null && existingEnv.status !== "destroyed"
        ? existingEnv
        : createEnvironment(deps.db, deps.hub, {
            projectId: personal.id,
            hostId: args.hostId,
            path: args.cwd,
            status: "ready",
            providerOwnsPath: false,
            environmentProvider: {
              environmentProviderId:
                DEFAULT_ENVIRONMENT_PROVIDER_ID.personalWorkspace,
              instanceKey: null,
              selection: {
                machine: { type: "existing", hostId: args.hostId },
                inputs: null,
              },
            },
          });
    return {
      projectId: personal.id,
      environmentId: env.id,
      projectCreated: false,
    };
  }

  const canonicalCwd = canonicalizeHostPath(args.cwd);
  const existingProject = getPublicProjectByLocalPathSource(deps.db, {
    type: "local_path",
    hostId: args.hostId,
    path: canonicalCwd,
  });

  const { project } =
    existingProject !== null
      ? { project: existingProject }
      : findOrCreateProjectByLocalPathSource(deps.db, deps.hub, {
          name: projectNameFromCwd(canonicalCwd),
          source: {
            type: "local_path",
            hostId: args.hostId,
            path: canonicalCwd,
          },
        });

  const projectCreated =
    existingProject === null && !args.createdProjectIds.has(project.id);
  if (projectCreated) {
    args.createdProjectIds.add(project.id);
  }

  const existingEnv = findProjectEnvironmentByHostPath(
    deps.db,
    project.id,
    args.hostId,
    canonicalCwd,
  );
  const environment =
    existingEnv !== null && existingEnv.status !== "destroyed"
      ? existingEnv
      : createEnvironment(deps.db, deps.hub, {
          projectId: project.id,
          hostId: args.hostId,
          path: canonicalCwd,
          status: "ready",
          providerOwnsPath: false,
          environmentProvider: {
            environmentProviderId:
              DEFAULT_ENVIRONMENT_PROVIDER_ID.projectCheckout,
            instanceKey: null,
            selection: {
              machine: { type: "existing", hostId: args.hostId },
              inputs: null,
            },
          },
        });

  return {
    projectId: project.id,
    environmentId: environment.id,
    projectCreated,
  };
}

async function resolveDefaultImportModel(
  deps: AppDeps,
  args: { hostId: string; providerId: string; cwd?: string },
): Promise<string | null> {
  try {
    const catalog = await resolveSystemProviderModels(deps, {
      hostId: args.hostId,
      providerId: args.providerId,
      ...(args.cwd !== undefined ? { cwd: args.cwd } : {}),
    });
    return (
      (catalog.models.find((model) => model.isDefault) ?? catalog.models[0])
        ?.model ?? null
    );
  } catch {
    return null;
  }
}

export async function commitSessionImport(
  deps: AppDeps,
  input: SessionImportCommitRequest,
  args: { createdByUserId: string; signal?: AbortSignal },
): Promise<SessionImportCommitResponse> {
  await deps.providerRegistry.whenRegistrationsSettled();
  const host = requireOnlineHost(deps, input.hostId);
  const { registration, artifact } = requireImportableProvider(
    deps,
    input.providerId,
  );
  const providerOptions = providerOptionsForHost(registration, host.id);

  const uniqueSelections = [
    ...new Map(
      input.sessions.map((selection) => [selection.sessionId, selection]),
    ).values(),
  ];

  const existingMap = findImportedThreadsByProviderThreadIds(deps.db, {
    hostId: host.id,
    providerId: registration.info.id,
    providerThreadIds: uniqueSelections.map((selection) => selection.sessionId),
  });

  const firstNewSelection = uniqueSelections.find(
    (selection) => !existingMap.has(selection.sessionId),
  );
  const defaultModel =
    firstNewSelection === undefined
      ? null
      : await resolveDefaultImportModel(deps, {
          hostId: host.id,
          providerId: registration.info.id,
          cwd: firstNewSelection.cwd,
        });

  const imported: SessionImportCommitSuccess[] = [];
  const failed: SessionImportCommitFailure[] = [];
  const createdProjectIds = new Set<string>();

  for (const selection of uniqueSelections) {
    if (args.signal?.aborted) {
      break;
    }
    const existing = existingMap.get(selection.sessionId);
    if (existing !== undefined) {
      imported.push({
        sessionId: selection.sessionId,
        threadId: existing.threadId,
        projectId: existing.projectId,
        projectCreated: false,
        alreadyImported: true,
      });
      continue;
    }

    try {
      const raw = await callPluginHostRpc(deps, {
        pluginId: registration.pluginId,
        contract: experimental_sessionImportHostContract,
        method: "nativeSessionImport.read",
        input: {
          providerId: registration.info.id,
          ...(providerOptions !== undefined ? { providerOptions } : {}),
          sessionId: selection.sessionId,
          ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
          cwd: selection.cwd,
        },
        hostId: host.id,
        signal: args.signal,
        timeoutMs: READ_TIMEOUT_MS,
        artifact,
      });
      const transcript = nativeSessionImportReadHostOutputSchema.parse(raw);

      const { projectId, environmentId, projectCreated } =
        resolveOrCreateProjectAndEnvironment(deps, {
          hostId: host.id,
          cwd: transcript.cwd || selection.cwd,
          createdProjectIds,
        });

      const now = Date.now();
      const firstTurnStart = transcript.turns.find(
        (turn) => turn.startedAtMs !== null,
      )?.startedAtMs;
      const lastTurnTime = [...transcript.turns]
        .reverse()
        .map((turn) => turn.completedAtMs ?? turn.startedAtMs)
        .find((ms): ms is number => ms !== null);

      const createdAt =
        parseIsoMs(transcript.createdAt) ??
        parseIsoMs(selection.createdAt) ??
        firstTurnStart ??
        now;
      const updatedAt = Math.max(
        createdAt,
        parseIsoMs(transcript.updatedAt) ??
          parseIsoMs(selection.updatedAt) ??
          lastTurnTime ??
          createdAt,
      );

      const title =
        transcript.title ??
        (typeof selection.title === "string" &&
        selection.title.trim().length > 0
          ? selection.title.trim()
          : null);
      const titleFallback = deriveTitleFallback(transcript, title);

      const turns: ImportedTurnRecord[] = transcript.turns.map((turn) => ({
        id: turn.id,
        status: turn.status,
        items: turn.items.map(toThreadEventItem),
      }));

      const persisted = createImportedThreadWithEvents(deps.db, deps.hub, {
        projectId,
        environmentId,
        hostId: host.id,
        providerId: registration.info.id,
        providerThreadId: transcript.sessionId,
        createdByUserId: args.createdByUserId,
        modelOverride: defaultModel,
        title,
        titleFallback,
        createdAt,
        updatedAt,
        turns,
      });

      imported.push({
        sessionId: selection.sessionId,
        threadId: persisted.threadId,
        projectId: persisted.projectId,
        projectCreated: !persisted.alreadyImported && projectCreated,
        alreadyImported: persisted.alreadyImported,
      });
    } catch (error) {
      if (args.signal?.aborted) {
        break;
      }
      failed.push({
        sessionId: selection.sessionId,
        error:
          error instanceof Error
            ? error.message
            : "Could not import native conversation.",
      });
    }
  }

  return { imported, failed };
}

export async function resolveNativeSessionWatchTargetsForProvider(
  deps: Pick<
    AppDeps,
    | "config"
    | "db"
    | "hub"
    | "lifecycleDedupers"
    | "logger"
    | "machineAuth"
    | "threadTokens"
    | "providerRegistry"
    | "pluginHostArtifacts"
    | "aiServices"
    | "skillTreeRegistry"
    | "telemetry"
  >,
  args: {
    hostId: string;
    providerId: string;
    signal?: AbortSignal;
  },
): Promise<HostDaemonWatchSetNativeSessionTarget[]> {
  if (!deps.hub.hasDaemonForHost(args.hostId)) {
    return [];
  }
  const disabled = deps.providerRegistry.disabledProviderIds();
  if (disabled.has(args.providerId)) {
    return [];
  }
  const registration = deps.providerRegistry.get(args.providerId);
  if (
    registration === null ||
    registration.info.capabilities.supportsSessionImport !== true
  ) {
    return [];
  }
  const artifact = deps.pluginHostArtifacts.get(registration.pluginId);
  if (artifact === undefined) {
    return [];
  }
  const providerOptions = providerOptionsForHost(registration, args.hostId);

  try {
    const raw = await callPluginHostRpc(deps, {
      pluginId: registration.pluginId,
      contract: experimental_sessionImportHostContract,
      method: "nativeSessionImport.sources",
      input: {
        providerId: registration.info.id,
        ...(providerOptions !== undefined ? { providerOptions } : {}),
      },
      hostId: args.hostId,
      signal: args.signal,
      timeoutMs: SOURCES_TIMEOUT_MS,
      artifact,
    });
    const parsed = nativeSessionImportSourcesHostOutputSchema.parse(raw);
    if (!parsed.supported) {
      return [];
    }

    const rawTargets =
      parsed.watchTargets !== undefined && parsed.watchTargets.length > 0
        ? parsed.watchTargets.map((target) => ({
            providerId: registration.info.id,
            rootPath: target.rootPath,
            ignoredPaths:
              target.ignoredPaths !== undefined
                ? [...target.ignoredPaths]
                : [...DEFAULT_NATIVE_SESSION_WATCH_IGNORES],
          }))
        : parsed.sources.map((source) => ({
            providerId: registration.info.id,
            rootPath: source.path,
            ignoredPaths: [...DEFAULT_NATIVE_SESSION_WATCH_IGNORES],
          }));

    const seen = new Set<string>();
    const targets: HostDaemonWatchSetNativeSessionTarget[] = [];
    for (const target of rawTargets) {
      if (seen.has(target.rootPath)) continue;
      seen.add(target.rootPath);
      targets.push(target);
      if (targets.length >= MAX_NATIVE_SESSION_WATCH_TARGETS_PER_PROVIDER) {
        break;
      }
    }
    return targets;
  } catch (error) {
    deps.logger.debug(
      {
        providerId: args.providerId,
        hostId: args.hostId,
        error: error instanceof Error ? error.message : String(error),
      },
      "Failed to resolve native session watch targets for provider",
    );
    return [];
  }
}

export async function scanProviderNativeSessionUpdatedTimes(
  deps: Pick<
    AppDeps,
    | "config"
    | "db"
    | "hub"
    | "lifecycleDedupers"
    | "logger"
    | "machineAuth"
    | "threadTokens"
    | "providerRegistry"
    | "pluginHostArtifacts"
    | "aiServices"
    | "skillTreeRegistry"
    | "telemetry"
  >,
  args: {
    hostId: string;
    providerId: string;
    sessionIds: ReadonlySet<string>;
    minUpdatedAtMs: number;
    driftToleranceMs?: number;
    signal?: AbortSignal;
  },
): Promise<Map<string, { updatedAtMs: number; title: string | null }>> {
  const matched = new Map<
    string,
    { updatedAtMs: number; title: string | null }
  >();
  if (args.sessionIds.size === 0 || !deps.hub.hasDaemonForHost(args.hostId)) {
    return matched;
  }
  const disabled = deps.providerRegistry.disabledProviderIds();
  if (disabled.has(args.providerId)) {
    return matched;
  }
  const registration = deps.providerRegistry.get(args.providerId);
  if (
    registration === null ||
    registration.info.capabilities.supportsSessionImport !== true
  ) {
    return matched;
  }
  const artifact = deps.pluginHostArtifacts.get(registration.pluginId);
  if (artifact === undefined) {
    return matched;
  }
  const providerOptions = providerOptionsForHost(registration, args.hostId);
  const driftToleranceMs = args.driftToleranceMs ?? SYNC_DRIFT_TOLERANCE_MS;
  const remaining = new Set(args.sessionIds);
  let cursor: string | undefined;

  try {
    for (
      let pageIndex = 0;
      pageIndex < MAX_SYNC_STATUS_PAGES && remaining.size > 0;
      pageIndex += 1
    ) {
      if (args.signal?.aborted) {
        break;
      }
      const raw = await callPluginHostRpc(deps, {
        pluginId: registration.pluginId,
        contract: experimental_sessionImportHostContract,
        method: "nativeSessionImport.list",
        input: {
          providerId: registration.info.id,
          ...(providerOptions !== undefined ? { providerOptions } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
        },
        hostId: args.hostId,
        signal: args.signal,
        timeoutMs: LIST_TIMEOUT_MS,
        artifact,
      });
      const parsed = nativeSessionImportListHostOutputSchema.parse(raw);
      if (!parsed.available || parsed.sessions.length === 0) {
        break;
      }

      let newestOnPageMs = -1;
      for (const session of parsed.sessions) {
        const nativeUpdatedMs = parseIsoMs(session.updatedAt);
        if (nativeUpdatedMs !== null && nativeUpdatedMs > newestOnPageMs) {
          newestOnPageMs = nativeUpdatedMs;
        }
        if (!remaining.has(session.sessionId)) {
          continue;
        }
        remaining.delete(session.sessionId);
        if (nativeUpdatedMs !== null) {
          matched.set(session.sessionId, {
            updatedAtMs: nativeUpdatedMs,
            title: session.title,
          });
        }
      }

      if (
        parsed.nextCursor === null ||
        (newestOnPageMs >= 0 &&
          newestOnPageMs <= args.minUpdatedAtMs + driftToleranceMs)
      ) {
        break;
      }
      cursor = parsed.nextCursor;
    }
  } catch (error) {
    deps.logger.debug(
      {
        providerId: args.providerId,
        hostId: args.hostId,
        error: error instanceof Error ? error.message : String(error),
      },
      "Failed to check native session sync status for provider",
    );
  }

  return matched;
}

export async function getSessionImportSyncStatus(
  deps: AppDeps,
  input: SessionImportSyncStatusRequest = {},
  signal?: AbortSignal,
): Promise<SessionImportSyncStatusResponse> {
  await deps.providerRegistry.whenRegistrationsSettled();

  const onlineHostIds = listPublicHosts(deps.db)
    .filter((host) => deps.hub.hasDaemonForHost(host.id))
    .map((host) => host.id);
  if (onlineHostIds.length === 0) {
    return { threads: [] };
  }

  const disabled = deps.providerRegistry.disabledProviderIds();
  const importableIds: string[] = [];
  for (const registration of deps.providerRegistry.list()) {
    if (
      !disabled.has(registration.info.id) &&
      registration.info.capabilities.supportsSessionImport === true &&
      deps.pluginHostArtifacts.get(registration.pluginId) !== undefined
    ) {
      importableIds.push(registration.info.id);
    }
  }
  if (importableIds.length === 0) {
    return { threads: [] };
  }

  const candidates = listSyncCandidateThreads(deps.db, {
    ...(input.threadIds !== undefined ? { threadIds: input.threadIds } : {}),
    providerIds: importableIds,
    hostIds: onlineHostIds,
  });
  if (candidates.length === 0) {
    return { threads: [] };
  }

  const grouped = new Map<
    string,
    { hostId: string; providerId: string; items: SyncCandidateThread[] }
  >();
  for (const candidate of candidates) {
    const key = `${candidate.hostId}\0${candidate.providerId}`;
    let bucket = grouped.get(key);
    if (bucket === undefined) {
      bucket = {
        hostId: candidate.hostId,
        providerId: candidate.providerId,
        items: [],
      };
      grouped.set(key, bucket);
    }
    bucket.items.push(candidate);
  }

  const groupResults = await Promise.all(
    [...grouped.values()].map(async (group) => {
      const candidatesBySession = new Map<string, SyncCandidateThread[]>();
      let minUpdatedAt = Number.POSITIVE_INFINITY;
      for (const candidate of group.items) {
        if (candidate.updatedAt < minUpdatedAt) {
          minUpdatedAt = candidate.updatedAt;
        }
        let list = candidatesBySession.get(candidate.providerThreadId);
        if (list === undefined) {
          list = [];
          candidatesBySession.set(candidate.providerThreadId, list);
        }
        list.push(candidate);
      }

      const matched = await scanProviderNativeSessionUpdatedTimes(deps, {
        hostId: group.hostId,
        providerId: group.providerId,
        sessionIds: new Set(candidatesBySession.keys()),
        minUpdatedAtMs: minUpdatedAt,
        driftToleranceMs: SYNC_DRIFT_TOLERANCE_MS,
        signal,
      });

      const outdated: SessionImportSyncStatusEntry[] = [];
      for (const [sessionId, info] of matched) {
        const matching = candidatesBySession.get(sessionId);
        if (matching === undefined) continue;
        for (const candidate of matching) {
          if (
            info.updatedAtMs >
            candidate.updatedAt + SYNC_DRIFT_TOLERANCE_MS
          ) {
            outdated.push({
              threadId: candidate.threadId,
              providerId: candidate.providerId,
              hostId: candidate.hostId,
              sessionId: candidate.providerThreadId,
              nativeUpdatedAt: new Date(info.updatedAtMs).toISOString(),
              localUpdatedAt: new Date(candidate.updatedAt).toISOString(),
              title: info.title,
            });
          }
        }
      }
      return outdated;
    }),
  );

  const threads = groupResults
    .flat()
    .sort((left, right) =>
      right.nativeUpdatedAt.localeCompare(left.nativeUpdatedAt),
    );
  return { threads };
}

export async function syncImportedThread(
  deps: AppDeps,
  input: SessionImportSyncRequest,
  signal?: AbortSignal,
): Promise<SessionImportSyncResponse> {
  await deps.providerRegistry.whenRegistrationsSettled();

  const candidate = getThreadSyncCandidate(deps.db, input.threadId);
  if (candidate === null) {
    throw new ApiError(
      404,
      "thread_not_found",
      "Thread not found or has no native agent conversation to sync.",
    );
  }
  if (candidate.status !== "idle" && candidate.status !== "error") {
    throw new ApiError(
      409,
      "thread_active",
      "Wait for the active turn to finish before syncing.",
    );
  }

  const host = requireOnlineHost(deps, candidate.hostId);
  const { registration, artifact } = requireImportableProvider(
    deps,
    candidate.providerId,
  );
  const providerOptions = providerOptionsForHost(registration, host.id);

  let raw: unknown;
  try {
    raw = await callPluginHostRpc(deps, {
      pluginId: registration.pluginId,
      contract: experimental_sessionImportHostContract,
      method: "nativeSessionImport.read",
      input: {
        providerId: registration.info.id,
        ...(providerOptions !== undefined ? { providerOptions } : {}),
        sessionId: candidate.providerThreadId,
        ...(candidate.cwd !== null ? { cwd: candidate.cwd } : {}),
      },
      hostId: host.id,
      signal,
      timeoutMs: READ_TIMEOUT_MS,
      artifact,
    });
  } catch (error) {
    throw new ApiError(
      502,
      "session_import_sync_failed",
      error instanceof Error
        ? error.message
        : `Failed to read native conversation for "${registration.info.displayName}".`,
    );
  }

  const transcript = nativeSessionImportReadHostOutputSchema.parse(raw);
  const lastTurnTime = [...transcript.turns]
    .reverse()
    .map((turn) => turn.completedAtMs ?? turn.startedAtMs)
    .find((ms): ms is number => ms !== null);
  const updatedAt = Math.max(
    candidate.updatedAt,
    parseIsoMs(transcript.updatedAt) ?? lastTurnTime ?? candidate.updatedAt,
  );
  const title = transcript.title;
  const titleFallback = deriveTitleFallback(transcript, title);
  const turns: ImportedTurnRecord[] = transcript.turns.map((turn) => ({
    id: turn.id,
    status: turn.status,
    items: turn.items.map(toThreadEventItem),
  }));

  const persisted = syncImportedThreadEvents(deps.db, deps.hub, {
    threadId: candidate.threadId,
    projectId: candidate.projectId,
    environmentId: candidate.environmentId,
    providerThreadId: candidate.providerThreadId,
    title,
    titleFallback,
    updatedAt,
    turns,
  });

  return {
    threadId: persisted.threadId,
    addedTurns: persisted.addedTurns,
    addedItems: persisted.addedItems,
    updatedTitle: persisted.updatedTitle,
    updatedAt: new Date(persisted.updatedAt).toISOString(),
    upToDate: persisted.upToDate,
  };
}
