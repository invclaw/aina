import { useCallback, useEffect, useMemo } from "react";
import { atom, useAtomValue, useStore } from "jotai";
import { toast } from "sonner";
import {
  experimental_getLocale,
  useSdk,
  type PluginBrowserBbSdk,
} from "@get-bb/plugin-sdk/app";
import { threadListI18n } from "../i18n.js";

const POLL_INTERVAL_MS = 20_000;
const FOCUS_MIN_INTERVAL_MS = 4_000;
const SYNCED_EVENT_NAME = "bb:session-import-synced";

export const syncableThreadIdsAtom = atom<ReadonlySet<string>>(
  new Set<string>(),
);
const syncingThreadIdsAtom = atom<ReadonlySet<string>>(new Set<string>());

type Store = ReturnType<typeof useStore>;
const monitorSessions = new WeakMap<
  Store,
  {
    consumers: number;
    stop: () => void;
    checkSingle: (threadId: string) => void;
  }
>();

function sameStringSet(
  previous: ReadonlySet<string>,
  next: ReadonlySet<string>,
): boolean {
  if (previous.size !== next.size) return false;
  for (const value of previous) {
    if (!next.has(value)) return false;
  }
  return true;
}

function hasSessionImportSyncApi(sdk: PluginBrowserBbSdk): boolean {
  const area = sdk.experimental_sessionImport;
  return (
    area !== undefined &&
    typeof area.syncStatus === "function" &&
    typeof area.sync === "function"
  );
}

function startSessionSyncMonitor(sdk: PluginBrowserBbSdk, store: Store) {
  if (!hasSessionImportSyncApi(sdk)) {
    return {
      stop: () => undefined,
      checkSingle: () => undefined,
    };
  }

  const controller = new AbortController();
  let inFlight = false;
  let lastGlobalCheckAt = 0;
  let autoSyncEnabled = false;
  let pollInterval: number | undefined;

  const checkAll = async () => {
    if (
      !autoSyncEnabled ||
      inFlight ||
      controller.signal.aborted ||
      document.visibilityState === "hidden"
    ) {
      return;
    }
    inFlight = true;
    lastGlobalCheckAt = Date.now();
    try {
      const response = await sdk.experimental_sessionImport.syncStatus({
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const next = new Set(response.threads.map((entry) => entry.threadId));
      store.set(syncableThreadIdsAtom, (previous) =>
        sameStringSet(previous, next) ? previous : next,
      );
    } catch {
      return;
    } finally {
      inFlight = false;
    }
  };

  const checkSingle = async (threadId: string) => {
    if (
      controller.signal.aborted ||
      document.visibilityState === "hidden" ||
      threadId.length === 0
    ) {
      return;
    }
    try {
      const response = await sdk.experimental_sessionImport.syncStatus({
        threadIds: [threadId],
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const needsSync = response.threads.some(
        (entry) => entry.threadId === threadId,
      );
      store.set(syncableThreadIdsAtom, (previous) => {
        const had = previous.has(threadId);
        if (had === needsSync) return previous;
        const next = new Set(previous);
        if (needsSync) {
          next.add(threadId);
        } else {
          next.delete(threadId);
        }
        return next;
      });
    } catch {
      return;
    }
  };

  const onFocusOrVisible = () => {
    if (document.visibilityState === "hidden") return;
    if (Date.now() - lastGlobalCheckAt < FOCUS_MIN_INTERVAL_MS) return;
    void checkAll();
  };

  const onExternalSynced = (event: Event) => {
    const customEvent = event as CustomEvent<{ threadId?: string }>;
    const syncedId = customEvent.detail?.threadId;
    if (typeof syncedId !== "string" || syncedId.length === 0) return;
    store.set(syncableThreadIdsAtom, (previous) => {
      if (!previous.has(syncedId)) return previous;
      const next = new Set(previous);
      next.delete(syncedId);
      return next;
    });
  };

  const unsubscribeThreadChanges =
    typeof sdk.subscribe === "function"
      ? sdk.subscribe({
          event: "thread:changed",
          callback: ({ id, changes }) => {
            if (!id) return;
            if (
              changes.includes("thread-deleted") ||
              changes.includes("archived-changed") ||
              changes.includes("events-appended")
            ) {
              store.set(syncableThreadIdsAtom, (previous) => {
                if (!previous.has(id)) return previous;
                const next = new Set(previous);
                next.delete(id);
                return next;
              });
            }
          },
        })
      : () => undefined;

  const refreshAutoSync = async () => {
    try {
      const config = await sdk.system.config({ signal: controller.signal });
      autoSyncEnabled = config.experiments.sessionAutoSync;
    } catch {
      return;
    }
    if (controller.signal.aborted) return;
    if (!autoSyncEnabled) {
      if (pollInterval !== undefined) window.clearInterval(pollInterval);
      pollInterval = undefined;
      return;
    }
    if (pollInterval === undefined) {
      pollInterval = window.setInterval(() => {
        void checkAll();
      }, POLL_INTERVAL_MS);
      void checkAll();
    }
  };
  const unsubscribeConfigChanges =
    typeof sdk.subscribe === "function"
      ? sdk.subscribe({
          event: "system:config-changed",
          callback: () => {
            void refreshAutoSync();
          },
        })
      : () => undefined;
  void refreshAutoSync();

  window.addEventListener("focus", onFocusOrVisible);
  document.addEventListener("visibilitychange", onFocusOrVisible);
  window.addEventListener(SYNCED_EVENT_NAME, onExternalSynced);

  return {
    stop: () => {
      controller.abort();
      unsubscribeThreadChanges();
      unsubscribeConfigChanges();
      if (pollInterval !== undefined) window.clearInterval(pollInterval);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener(SYNCED_EVENT_NAME, onExternalSynced);
    },
    checkSingle: (threadId: string) => {
      void checkSingle(threadId);
    },
  };
}

export function SessionSyncMonitor({
  activeThreadId,
}: {
  activeThreadId: string | null;
}) {
  const sdk = useSdk();
  const store = useStore();

  useEffect(() => {
    let session = monitorSessions.get(store);
    if (!session) {
      const started = startSessionSyncMonitor(sdk, store);
      session = {
        consumers: 0,
        stop: started.stop,
        checkSingle: started.checkSingle,
      };
      monitorSessions.set(store, session);
    }
    session.consumers += 1;
    return () => {
      if (--session.consumers === 0) {
        monitorSessions.delete(store);
        session.stop();
      }
    };
  }, [sdk, store]);

  useEffect(() => {
    if (activeThreadId === null) return;
    const session = monitorSessions.get(store);
    session?.checkSingle(activeThreadId);
  }, [activeThreadId, store]);

  return null;
}

export function useThreadNeedsSync(threadId: string): boolean {
  const needsSyncAtom = useMemo(
    () => atom((get) => get(syncableThreadIdsAtom).has(threadId)),
    [threadId],
  );
  return useAtomValue(needsSyncAtom);
}

export function useThreadIsSyncing(threadId: string): boolean {
  const isSyncingAtom = useMemo(
    () => atom((get) => get(syncingThreadIdsAtom).has(threadId)),
    [threadId],
  );
  return useAtomValue(isSyncingAtom);
}

export function useSyncThreadAction(threadId: string): () => Promise<void> {
  const sdk = useSdk();
  const store = useStore();

  return useCallback(async () => {
    if (!hasSessionImportSyncApi(sdk)) return;
    if (store.get(syncingThreadIdsAtom).has(threadId)) return;

    store.set(syncingThreadIdsAtom, (previous) => {
      const next = new Set(previous);
      next.add(threadId);
      return next;
    });

    const locale = experimental_getLocale();
    let syncError: unknown = null;
    let result: Awaited<
      ReturnType<PluginBrowserBbSdk["experimental_sessionImport"]["sync"]>
    > | null = null;
    try {
      result = await sdk.experimental_sessionImport.sync({ threadId });
    } catch (error) {
      syncError = error;
    } finally {
      store.set(syncingThreadIdsAtom, (previous) => {
        if (!previous.has(threadId)) return previous;
        const next = new Set(previous);
        next.delete(threadId);
        return next;
      });
    }

    if (syncError !== null || result === null) {
      const message =
        syncError instanceof Error
          ? syncError.message
          : threadListI18n.tFor(locale, "syncFailed");
      toast.error(message);
      return;
    }

    store.set(syncableThreadIdsAtom, (previous) => {
      if (!previous.has(threadId)) return previous;
      const next = new Set(previous);
      next.delete(threadId);
      return next;
    });
    window.dispatchEvent(
      new CustomEvent(SYNCED_EVENT_NAME, { detail: { threadId } }),
    );

    if (result.addedTurns > 0) {
      const key =
        result.addedTurns === 1 ? "syncedOneNewTurn" : "syncedManyNewTurns";
      toast.success(
        threadListI18n.tFor(locale, key, { count: result.addedTurns }),
      );
    } else if (result.addedItems > 0) {
      toast.success(threadListI18n.tFor(locale, "syncedUpdates"));
    } else {
      toast.message(threadListI18n.tFor(locale, "syncAlreadyUpToDate"));
    }
  }, [sdk, store, threadId]);
}
