import { useLayoutEffect } from "react";
import type {
  ExperimentalThreadRowMetadataPlacement,
  PluginSidebarThread,
} from "@get-bb/plugin-sdk";
import type { PluginThreadRowMetadataSlot } from "@/lib/plugin-slots";

export function slotKey(slot: PluginThreadRowMetadataSlot): string {
  return `${slot.pluginId}/${slot.id}/${slot.generation}`;
}

export function normalizePlacement(
  placement: ExperimentalThreadRowMetadataPlacement | undefined,
): ExperimentalThreadRowMetadataPlacement {
  return placement ?? "metadata";
}

function createStore<Snapshot>(read: () => Snapshot) {
  const listeners = new Set<() => void>();
  let snapshot = read();
  let queued = false;
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    changed(): void {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        snapshot = read();
        for (const listener of listeners) listener();
      });
    },
  };
}

type LineThreadMap = Map<
  string,
  { thread: PluginSidebarThread; lines: number }
>;

const lineThreadsByPlacement: Record<
  ExperimentalThreadRowMetadataPlacement,
  LineThreadMap
> = {
  metadata: new Map(),
  "before-title": new Map(),
  "before-project": new Map(),
};

export type MountedLineThreadsByPlacement = Record<
  ExperimentalThreadRowMetadataPlacement,
  readonly PluginSidebarThread[]
>;

export const lineThreadsStore = createStore<MountedLineThreadsByPlacement>(
  () => ({
    metadata: [...lineThreadsByPlacement.metadata.values()].map(
      (entry) => entry.thread,
    ),
    "before-project": [
      ...lineThreadsByPlacement["before-project"].values(),
    ].map((entry) => entry.thread),
    "before-title": [...lineThreadsByPlacement["before-title"].values()].map(
      (entry) => entry.thread,
    ),
  }),
);

export function useRegisterLineThread(
  thread: PluginSidebarThread,
  placement: ExperimentalThreadRowMetadataPlacement = "metadata",
): void {
  useLayoutEffect(() => {
    const map = lineThreadsByPlacement[placement];
    const entry = map.get(thread.id);
    map.set(thread.id, { thread, lines: (entry?.lines ?? 0) + 1 });
    if (entry?.thread !== thread) lineThreadsStore.changed();
    return () => {
      const current = map.get(thread.id);
      if (current === undefined) return;
      if (current.lines > 1)
        map.set(thread.id, { ...current, lines: current.lines - 1 });
      else {
        map.delete(thread.id);
        lineThreadsStore.changed();
      }
    };
  }, [placement, thread]);
}

const collectedData = new Map<string, { data: unknown }>();
export const collectedStore = createStore(() => new Map(collectedData));

export function publishCollected(key: string, data: unknown): void {
  collectedData.set(key, { data });
  collectedStore.changed();
}

export function dropCollected(key: string): void {
  collectedData.delete(key);
  collectedStore.changed();
}
