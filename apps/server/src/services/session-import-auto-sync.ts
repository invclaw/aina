import {
  getExperiments,
  listPublicHosts,
  listSyncCandidateThreads,
  type SyncCandidateThread,
} from "@bb/db";
import type { HostDaemonWatchSetNativeSessionTarget } from "@bb/host-daemon-contract";
import { ApiError } from "../errors.js";
import type { AppDeps } from "../types.js";
import { isServerMoveSnapshotFenced } from "./server-move/freeze-state.js";
import {
  resolveNativeSessionWatchTargetsForProvider,
  scanProviderNativeSessionUpdatedTimes,
  syncImportedThread,
} from "./session-import.js";

const DEFAULT_RECONCILE_DEBOUNCE_MS = 300;
const DEFAULT_SYNC_COOLDOWN_MS = 2_000;
const DEFAULT_INITIAL_DRIFT_TOLERANCE_MS = 2_000;
const MAX_THREADS_SYNCED_PER_PASS = 8;

export interface NativeSessionAutoSyncCoordinator {
  reconcileHost(hostId: string): void;
  reconcileAllOnlineHosts(options?: { invalidateCache?: boolean }): void;
  handleNativeSessionChange(args: {
    hostId: string;
    providerId: string;
    rootPath: string;
  }): void;
  forgetHost(hostId: string): void;
  dispose(): void;
}

export interface NativeSessionAutoSyncCoordinatorOptions {
  reconcileDebounceMs?: number;
  syncCooldownMs?: number;
  initialDriftToleranceMs?: number;
}

interface SyncPassState {
  running: boolean;
  pendingRerun: boolean;
  lastFinishedAt: number;
  cooldownTimer: ReturnType<typeof setTimeout> | null;
}

interface HostReconcileState {
  running: boolean;
  pendingRerun: boolean;
}

function pairKey(hostId: string, providerId: string): string {
  return `${hostId}\0${providerId}`;
}

export function createNativeSessionAutoSyncCoordinator(
  deps: AppDeps,
  options: NativeSessionAutoSyncCoordinatorOptions = {},
): NativeSessionAutoSyncCoordinator {
  const reconcileDebounceMs =
    options.reconcileDebounceMs ?? DEFAULT_RECONCILE_DEBOUNCE_MS;
  const syncCooldownMs = options.syncCooldownMs ?? DEFAULT_SYNC_COOLDOWN_MS;
  const initialDriftToleranceMs =
    options.initialDriftToleranceMs ?? DEFAULT_INITIAL_DRIFT_TOLERANCE_MS;

  let disposed = false;
  const controller = new AbortController();
  const cachedTargetsByPair = new Map<
    string,
    HostDaemonWatchSetNativeSessionTarget[]
  >();
  const hostReconcileState = new Map<string, HostReconcileState>();
  const syncPassByPair = new Map<string, SyncPassState>();
  const lastProcessedNativeMsByThread = new Map<string, number>();
  let reconcileAllTimer: ReturnType<typeof setTimeout> | null = null;

  const isEnabled = (): boolean => getExperiments(deps.db).sessionAutoSync;
  let wasEnabled = isEnabled();

  const listImportableProviderIds = (): string[] => {
    const disabled = deps.providerRegistry.disabledProviderIds();
    const ids: string[] = [];
    for (const registration of deps.providerRegistry.list()) {
      if (
        !disabled.has(registration.info.id) &&
        registration.info.capabilities.supportsSessionImport === true &&
        deps.pluginHostArtifacts.get(registration.pluginId) !== undefined
      ) {
        ids.push(registration.info.id);
      }
    }
    return ids;
  };

  const clearPairStateForHost = (hostId: string): void => {
    const prefix = `${hostId}\0`;
    for (const key of [...cachedTargetsByPair.keys()]) {
      if (key.startsWith(prefix)) {
        cachedTargetsByPair.delete(key);
      }
    }
    for (const [key, state] of [...syncPassByPair.entries()]) {
      if (!key.startsWith(prefix)) continue;
      if (state.cooldownTimer !== null) {
        clearTimeout(state.cooldownTimer);
        state.cooldownTimer = null;
      }
      state.pendingRerun = false;
      syncPassByPair.delete(key);
    }
  };

  const runHostReconcile = async (hostId: string): Promise<void> => {
    if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
      return;
    }
    if (!isEnabled()) {
      deps.watchInterests.setNativeSessionTargetsForHost(hostId, []);
      return;
    }
    await deps.providerRegistry.whenRegistrationsSettled();
    if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
      return;
    }
    if (!isEnabled()) {
      deps.watchInterests.setNativeSessionTargetsForHost(hostId, []);
      return;
    }

    const importableProviderIds = listImportableProviderIds();
    if (importableProviderIds.length === 0) {
      deps.watchInterests.setNativeSessionTargetsForHost(hostId, []);
      return;
    }

    const candidates = listSyncCandidateThreads(deps.db, {
      hostIds: [hostId],
      providerIds: importableProviderIds,
      includeActive: true,
    });
    const activeProviderIds = new Set(
      candidates.map((candidate) => candidate.providerId),
    );
    if (activeProviderIds.size === 0) {
      deps.watchInterests.setNativeSessionTargetsForHost(hostId, []);
      return;
    }

    const targets: HostDaemonWatchSetNativeSessionTarget[] = [];
    for (const providerId of [...activeProviderIds].sort()) {
      if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
        return;
      }
      const key = pairKey(hostId, providerId);
      let resolved = cachedTargetsByPair.get(key);
      if (resolved === undefined) {
        resolved = await resolveNativeSessionWatchTargetsForProvider(deps, {
          hostId,
          providerId,
          signal: controller.signal,
        });
        if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
          return;
        }
        if (resolved.length > 0) {
          cachedTargetsByPair.set(key, resolved);
        }
      }
      targets.push(...resolved);
    }

    if (!disposed && deps.hub.hasDaemonForHost(hostId)) {
      deps.watchInterests.setNativeSessionTargetsForHost(hostId, targets);
    }
  };

  const reconcileHost = (hostId: string): void => {
    if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
      return;
    }
    let state = hostReconcileState.get(hostId);
    if (state === undefined) {
      state = { running: false, pendingRerun: false };
      hostReconcileState.set(hostId, state);
    }
    if (state.running) {
      state.pendingRerun = true;
      return;
    }
    state.running = true;
    const drain = async () => {
      try {
        while (!disposed) {
          state.pendingRerun = false;
          await runHostReconcile(hostId);
          if (!state.pendingRerun || disposed) {
            break;
          }
        }
      } catch (error) {
        deps.logger.debug(
          {
            hostId,
            error: error instanceof Error ? error.message : String(error),
          },
          "Native session watch target reconciliation failed",
        );
      } finally {
        state.running = false;
        if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
          hostReconcileState.delete(hostId);
        }
      }
    };
    void drain();
  };

  const reconcileAllOnlineHosts = (
    reconcileOptions: { invalidateCache?: boolean } = {},
  ): void => {
    if (disposed) {
      return;
    }
    if (reconcileOptions.invalidateCache === true) {
      cachedTargetsByPair.clear();
    }
    for (const host of listPublicHosts(deps.db)) {
      if (deps.hub.hasDaemonForHost(host.id)) {
        reconcileHost(host.id);
      }
    }
  };

  const scheduleReconcileAll = (invalidateCache = false): void => {
    if (disposed) return;
    if (invalidateCache) {
      cachedTargetsByPair.clear();
    }
    if (reconcileAllTimer !== null) {
      clearTimeout(reconcileAllTimer);
    }
    reconcileAllTimer = setTimeout(() => {
      reconcileAllTimer = null;
      reconcileAllOnlineHosts();
    }, reconcileDebounceMs);
    reconcileAllTimer.unref?.();
  };

  const runSyncPass = async (
    hostId: string,
    providerId: string,
  ): Promise<void> => {
    if (
      disposed ||
      !isEnabled() ||
      !deps.hub.hasDaemonForHost(hostId) ||
      isServerMoveSnapshotFenced(deps.db)
    ) {
      return;
    }

    await deps.providerRegistry.whenRegistrationsSettled();
    if (disposed || !isEnabled() || !deps.hub.hasDaemonForHost(hostId)) {
      return;
    }

    const candidates = listSyncCandidateThreads(deps.db, {
      hostIds: [hostId],
      providerIds: [providerId],
    });
    if (candidates.length === 0) {
      return;
    }

    const candidatesBySession = new Map<string, SyncCandidateThread[]>();
    let minUpdatedAt = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const prevProcessed = lastProcessedNativeMsByThread.get(
        candidate.threadId,
      );
      const effectiveFloor =
        prevProcessed !== undefined
          ? Math.min(candidate.updatedAt, prevProcessed)
          : candidate.updatedAt;
      if (effectiveFloor < minUpdatedAt) {
        minUpdatedAt = effectiveFloor;
      }
      let list = candidatesBySession.get(candidate.providerThreadId);
      if (list === undefined) {
        list = [];
        candidatesBySession.set(candidate.providerThreadId, list);
      }
      list.push(candidate);
    }

    const matched = await scanProviderNativeSessionUpdatedTimes(deps, {
      hostId,
      providerId,
      sessionIds: new Set(candidatesBySession.keys()),
      minUpdatedAtMs: minUpdatedAt,
      driftToleranceMs: 0,
      signal: controller.signal,
    });
    if (disposed || matched.size === 0) {
      return;
    }

    const outdated: {
      candidate: SyncCandidateThread;
      nativeUpdatedMs: number;
    }[] = [];
    for (const [sessionId, info] of matched) {
      const list = candidatesBySession.get(sessionId);
      if (list === undefined) continue;
      for (const candidate of list) {
        const prevProcessed = lastProcessedNativeMsByThread.get(
          candidate.threadId,
        );
        const shouldSync =
          prevProcessed !== undefined
            ? info.updatedAtMs > prevProcessed
            : info.updatedAtMs > candidate.updatedAt + initialDriftToleranceMs;
        if (shouldSync) {
          outdated.push({
            candidate,
            nativeUpdatedMs: info.updatedAtMs,
          });
        }
      }
    }

    outdated.sort(
      (left, right) => right.nativeUpdatedMs - left.nativeUpdatedMs,
    );

    for (const entry of outdated.slice(0, MAX_THREADS_SYNCED_PER_PASS)) {
      if (
        disposed ||
        !isEnabled() ||
        !deps.hub.hasDaemonForHost(hostId) ||
        isServerMoveSnapshotFenced(deps.db)
      ) {
        break;
      }
      try {
        await syncImportedThread(
          deps,
          { threadId: entry.candidate.threadId },
          controller.signal,
        );
        lastProcessedNativeMsByThread.set(
          entry.candidate.threadId,
          entry.nativeUpdatedMs,
        );
      } catch (error) {
        if (
          error instanceof ApiError &&
          (error.body.code === "thread_active" ||
            error.body.code === "thread_not_found" ||
            error.body.code === "host_offline")
        ) {
          continue;
        }
        deps.logger.debug(
          {
            hostId,
            providerId,
            threadId: entry.candidate.threadId,
            error: error instanceof Error ? error.message : String(error),
          },
          "Automatic native session sync failed for thread",
        );
      }
    }
  };

  const triggerSyncPass = (hostId: string, providerId: string): void => {
    if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
      return;
    }
    const key = pairKey(hostId, providerId);
    let state = syncPassByPair.get(key);
    if (state === undefined) {
      state = {
        running: false,
        pendingRerun: false,
        lastFinishedAt: 0,
        cooldownTimer: null,
      };
      syncPassByPair.set(key, state);
    }
    if (state.running) {
      state.pendingRerun = true;
      return;
    }
    const elapsed = Date.now() - state.lastFinishedAt;
    if (state.lastFinishedAt > 0 && elapsed < syncCooldownMs) {
      state.pendingRerun = true;
      if (state.cooldownTimer === null) {
        state.cooldownTimer = setTimeout(() => {
          state.cooldownTimer = null;
          if (!disposed && state.pendingRerun) {
            state.pendingRerun = false;
            triggerSyncPass(hostId, providerId);
          }
        }, syncCooldownMs - elapsed);
        state.cooldownTimer.unref?.();
      }
      return;
    }

    state.running = true;
    state.pendingRerun = false;
    void runSyncPass(hostId, providerId)
      .catch((error) => {
        deps.logger.debug(
          {
            hostId,
            providerId,
            error: error instanceof Error ? error.message : String(error),
          },
          "Automatic native session sync pass failed",
        );
      })
      .finally(() => {
        state.running = false;
        state.lastFinishedAt = Date.now();
        if (disposed || !deps.hub.hasDaemonForHost(hostId)) {
          return;
        }
        if (state.pendingRerun && state.cooldownTimer === null) {
          state.cooldownTimer = setTimeout(() => {
            state.cooldownTimer = null;
            if (!disposed && state.pendingRerun) {
              state.pendingRerun = false;
              triggerSyncPass(hostId, providerId);
            }
          }, syncCooldownMs);
          state.cooldownTimer.unref?.();
        }
      });
  };

  const forgetHost = (hostId: string): void => {
    clearPairStateForHost(hostId);
    hostReconcileState.delete(hostId);
    deps.watchInterests.setNativeSessionTargetsForHost(hostId, []);
  };

  const unsubscribeHub = deps.hub.onChangedMessage((message) => {
    if (disposed) return;
    if (message.entity === "thread") {
      if (
        message.changes.includes("thread-created") ||
        message.changes.includes("thread-deleted") ||
        message.changes.includes("archived-changed")
      ) {
        if (message.changes.includes("thread-deleted")) {
          lastProcessedNativeMsByThread.delete(message.id);
        }
        scheduleReconcileAll();
      }
      if (message.changes.includes("status-changed")) {
        lastProcessedNativeMsByThread.delete(message.id);
      }
      return;
    }
    if (message.entity === "host") {
      if (!deps.hub.hasDaemonForHost(message.id)) {
        forgetHost(message.id);
      }
      return;
    }
    if (
      message.entity === "system" &&
      message.changes.includes("config-changed")
    ) {
      const enabled = isEnabled();
      if (enabled !== wasEnabled) {
        wasEnabled = enabled;
        scheduleReconcileAll();
      }
    }
  });

  return {
    reconcileHost,
    reconcileAllOnlineHosts,
    handleNativeSessionChange: ({ hostId, providerId }) => {
      triggerSyncPass(hostId, providerId);
    },
    forgetHost,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      controller.abort();
      unsubscribeHub();
      if (reconcileAllTimer !== null) {
        clearTimeout(reconcileAllTimer);
        reconcileAllTimer = null;
      }
      for (const state of syncPassByPair.values()) {
        if (state.cooldownTimer !== null) {
          clearTimeout(state.cooldownTimer);
          state.cooldownTimer = null;
        }
      }
      syncPassByPair.clear();
      hostReconcileState.clear();
      cachedTargetsByPair.clear();
      lastProcessedNativeMsByThread.clear();
    },
  };
}
