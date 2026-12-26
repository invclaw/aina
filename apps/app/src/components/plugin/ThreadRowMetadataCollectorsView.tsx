import {
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
  type ComponentType,
} from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk";
import { PluginSlotMount } from "@/components/plugin/PluginSlotMount";
import { useSidebarThreads } from "@/lib/plugin-sidebar-hooks";
import {
  usePluginSlotKind,
  type PluginThreadRowMetadataSlot,
} from "@/lib/plugin-slots";
import {
  dropCollected,
  lineThreadsStore,
  normalizePlacement,
  publishCollected,
  slotKey,
  type MountedLineThreadsByPlacement,
} from "@/lib/thread-row-metadata-store";

type CollectorProps = { threads: readonly PluginSidebarThread[] };

const collectorHosts = new WeakMap<
  PluginThreadRowMetadataSlot,
  { Collector: ComponentType<CollectorProps> }
>();

type SlotWithUseData = PluginThreadRowMetadataSlot & {
  useData: NonNullable<PluginThreadRowMetadataSlot["useData"]>;
};

function hasUseData(
  slot: PluginThreadRowMetadataSlot,
): slot is SlotWithUseData {
  return slot.useData !== undefined;
}

function createDataCollector(slot: SlotWithUseData) {
  const key = slotKey(slot);
  return function DataCollector({ threads }: CollectorProps) {
    const data = slot.useData({ threads });
    useLayoutEffect(() => publishCollected(key, data), [data]);
    useLayoutEffect(() => () => dropCollected(key), []);
    return null;
  };
}

function createNoDataCollector(slot: PluginThreadRowMetadataSlot) {
  const key = slotKey(slot);
  return function NoDataCollector() {
    useLayoutEffect(() => publishCollected(key, undefined), []);
    useLayoutEffect(() => () => dropCollected(key), []);
    return null;
  };
}

function collectorHostFor(slot: PluginThreadRowMetadataSlot) {
  const existing = collectorHosts.get(slot);
  if (existing !== undefined) return existing;
  const host = {
    Collector: hasUseData(slot)
      ? createDataCollector(slot)
      : createNoDataCollector(slot),
  };
  collectorHosts.set(slot, host);
  return host;
}

function ThreadRowMetadataCollector({
  slot,
  threads,
}: {
  slot: PluginThreadRowMetadataSlot;
} & CollectorProps) {
  const host = collectorHostFor(slot);
  return <host.Collector threads={threads} />;
}

function ListableThreads({
  slots,
  mountedByPlacement,
}: {
  slots: readonly PluginThreadRowMetadataSlot[];
  mountedByPlacement: MountedLineThreadsByPlacement;
}) {
  const sidebar = useSidebarThreads({
    experimental_paginateActive: true,
  }).threads;
  const threadsByPlacement = useMemo(() => {
    const ids = new Set(sidebar.map((thread) => thread.id));
    return {
      metadata: [
        ...sidebar,
        ...mountedByPlacement.metadata.filter((thread) => !ids.has(thread.id)),
      ],
      "before-project": [
        ...sidebar,
        ...mountedByPlacement["before-project"].filter(
          (thread) => !ids.has(thread.id),
        ),
      ],
      "before-title": [
        ...sidebar,
        ...mountedByPlacement["before-title"].filter(
          (thread) => !ids.has(thread.id),
        ),
      ],
    };
  }, [sidebar, mountedByPlacement]);
  return slots.map((slot) => (
    <PluginSlotMount
      key={slotKey(slot)}
      pluginId={slot.pluginId}
      slotKind="threadRowMetadata"
      slotId={slot.id}
      instanceId="useData"
      crashFallback={null}
      wrapRoot={false}
    >
      <ThreadRowMetadataCollector
        slot={slot}
        threads={threadsByPlacement[normalizePlacement(slot.placement)]}
      />
    </PluginSlotMount>
  ));
}

export function ThreadRowMetadataCollectorsView() {
  const mountedByPlacement = useSyncExternalStore(
    lineThreadsStore.subscribe,
    lineThreadsStore.getSnapshot,
  );
  const slots = usePluginSlotKind("threadRowMetadata").filter(
    (slot) =>
      slot.useData !== undefined &&
      mountedByPlacement[normalizePlacement(slot.placement)].length > 0,
  );
  if (slots.length === 0) return null;
  return (
    <ListableThreads slots={slots} mountedByPlacement={mountedByPlacement} />
  );
}
