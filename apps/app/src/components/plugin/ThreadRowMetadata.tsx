import { memo, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type {
  ExperimentalThreadRowMetadataLineProps,
  ExperimentalThreadRowMetadataPlacement,
  PluginSidebarThread,
} from "@get-bb/plugin-sdk";
import { PluginSlotMount } from "@/components/plugin/PluginSlotMount";
import { compareGroupedPlacement } from "@/lib/grouped-placement";
import {
  collectedStore,
  normalizePlacement,
  slotKey,
  useRegisterLineThread,
} from "@/lib/thread-row-metadata-store";
import {
  usePluginSlotKind,
  type PluginThreadRowMetadataSlot,
} from "@/lib/plugin-slots";

function sortThreadRowMetadata(
  slots: readonly PluginThreadRowMetadataSlot[],
): PluginThreadRowMetadataSlot[] {
  return slots
    .map((slot, index) => ({ slot, index }))
    .sort((left, right) =>
      compareGroupedPlacement(
        { group: "", order: left.slot.order },
        left.index,
        { group: "", order: right.slot.order },
        right.index,
      ),
    )
    .map(({ slot }) => slot);
}

function recordItemContent(container: HTMLElement): void {
  const roots = container.querySelectorAll(":scope > [data-bb-plugin-root]");
  container.toggleAttribute(
    "data-has-items",
    [...roots].some((root) => root.hasChildNodes()),
  );
}

function MountedInlineMetadata({
  placement,
  thread,
  slots,
}: {
  thread: PluginSidebarThread;
  slots: readonly PluginThreadRowMetadataSlot[];
  placement: Exclude<ExperimentalThreadRowMetadataPlacement, "metadata">;
}) {
  useRegisterLineThread(thread, placement);
  const collected = useSyncExternalStore(
    collectedStore.subscribe,
    collectedStore.getSnapshot,
  );
  return (
    <span
      data-thread-row-before-title={
        placement === "before-title" ? "" : undefined
      }
      data-thread-row-before-project={
        placement === "before-project" ? "" : undefined
      }
      className="pointer-events-auto relative z-[31] data-[thread-row-before-title]:mr-1.5 hidden shrink-0 items-center gap-1 has-[>_[data-bb-plugin-root]:not(:empty)]:inline-flex"
    >
      {slots.map((slot) => {
        const entry = collected.get(slotKey(slot));
        if (slot.useData !== undefined && entry === undefined) return null;
        const Component = slot.component;
        return (
          <PluginSlotMount
            key={slotKey(slot)}
            pluginId={slot.pluginId}
            slotKind="threadRowMetadata"
            slotId={slot.id}
            instanceId={thread.id}
            crashFallback={null}
          >
            <Component thread={thread} data={entry?.data} />
          </PluginSlotMount>
        );
      })}
    </span>
  );
}

function MountedThreadRowMetadata({
  thread,
  slots,
}: {
  thread: PluginSidebarThread;
  slots: readonly PluginThreadRowMetadataSlot[];
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  useRegisterLineThread(thread, "metadata");
  const collected = useSyncExternalStore(
    collectedStore.subscribe,
    collectedStore.getSnapshot,
  );
  useLayoutEffect(() => {
    if (anchor.current !== null) recordItemContent(anchor.current);
  });
  useLayoutEffect(() => {
    const container = anchor.current;
    if (container === null) return;
    const observer = new MutationObserver(() => recordItemContent(container));
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <span
      ref={anchor}
      data-thread-row-metadata=""
      className="pointer-events-auto relative z-[31] hidden min-w-0 flex-1 items-center gap-2 overflow-hidden data-[has-items]:flex"
    >
      {slots.map((slot) => {
        const entry = collected.get(slotKey(slot));
        if (slot.useData !== undefined && entry === undefined) return null;
        const Component = slot.component;
        return (
          <PluginSlotMount
            key={slotKey(slot)}
            pluginId={slot.pluginId}
            slotKind="threadRowMetadata"
            slotId={slot.id}
            instanceId={thread.id}
            crashFallback={null}
          >
            <Component thread={thread} data={entry?.data} />
          </PluginSlotMount>
        );
      })}
    </span>
  );
}

export const ThreadRowMetadata = memo(function ThreadRowMetadata({
  thread,
  placement,
}: ExperimentalThreadRowMetadataLineProps) {
  const resolvedPlacement = normalizePlacement(placement);
  const threadRowMetadata = usePluginSlotKind("threadRowMetadata").filter(
    (slot) => normalizePlacement(slot.placement) === resolvedPlacement,
  );
  if (threadRowMetadata.length === 0) return null;
  const sorted = sortThreadRowMetadata(threadRowMetadata);
  return resolvedPlacement !== "metadata" ? (
    <MountedInlineMetadata
      placement={resolvedPlacement}
      thread={thread}
      slots={sorted}
    />
  ) : (
    <MountedThreadRowMetadata thread={thread} slots={sorted} />
  );
});
