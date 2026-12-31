import { CORE_PLUGIN_ID } from "@bb/domain";
import { hasThreadId } from "@/lib/thread-id";
import { useFixedPanelTabsStateSnapshot } from "@/lib/fixed-panel-tabs";
import { useThreadTabs } from "@/hooks/queries/thread-tabs-query";
import type { SecondaryPanelFixedTab } from "@/components/secondary-panel/ThreadSecondaryPanel";
import { PluginItemIcon } from "./PluginIcon";
import { useMemo } from "react";
import {
  createPluginFixedPanelTab,
  type FixedPanelViewTab,
} from "@/lib/fixed-panel-tabs-state";
import {
  FixedTabTargetScope,
  getThreadFixedTabOwnerId,
} from "@/lib/app-fixed-tab-navigation";
import type { AppFixedTabReference } from "@/lib/app-navigation-host";
import { isThreadTab, type PluginThreadFixedTabSlot } from "@/lib/plugin-slots";
import { PluginTabScope, usePluginTabs } from "./PluginTabs";
import type { ExperimentalThreadEnvironment } from "@get-bb/plugin-sdk";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

const fixedTabsI18n = createAppI18n(
  "components-plugin-plugin-thread-fixed-tabs",
  {
    en: {
      info: "Info",
      threadInfo: "Thread info",
      diff: "Diff",
      changes: "Changes",
      showPanel: "Show {panel} panel",
    },
  },
);

function localizeFixedTabText(text: string, locale: string): string {
  if (locale === "en") return text;
  if (text === "Info") return fixedTabsI18n.translate(locale, "info");
  if (text === "Diff") return fixedTabsI18n.translate(locale, "diff");
  if (text === "Changes") return fixedTabsI18n.translate(locale, "changes");
  return text;
}

export interface ThreadFixedTabEntry {
  slot: PluginThreadFixedTabSlot;
  tab: FixedPanelViewTab;
  reference: AppFixedTabReference;
}

export function getThreadFixedTabTargetKey(
  threadId: string,
  reference: AppFixedTabReference,
): string {
  return `${threadId}\0${reference.ownerId}\0${reference.tabId}`;
}

export function createThreadFixedTabDescriptor(
  entry: ThreadFixedTabEntry,
  threadId: string,
  environment: ExperimentalThreadEnvironment | null,
  open: (reference: AppFixedTabReference) => void,
  locale: string = getAppI18nLocale(),
) {
  const rawTooltip = entry.slot.tooltip ?? entry.slot.title;
  const label = localizeFixedTabText(entry.slot.title, locale);
  const tooltip =
    entry.slot.pluginId === CORE_PLUGIN_ID && entry.slot.id === "info"
      ? fixedTabsI18n.translate(locale, "threadInfo")
      : localizeFixedTabText(rawTooltip, locale);
  const ariaLabel =
    locale === "en"
      ? `Show ${rawTooltip.toLowerCase()} panel`
      : fixedTabsI18n.translate(locale, "showPanel", { panel: tooltip });
  const Component = entry.slot.component;
  return {
    ariaLabel,
    label,
    leadingVisual: (
      <PluginItemIcon pluginId={entry.slot.pluginId} icon={entry.slot.icon} />
    ),
    onSelect: () => open(entry.reference),
    tab: entry.tab,
    title: tooltip,
    contentFillsRegion: entry.slot.layout === "flush",
    renderContent: () => (
      <PluginTabScope slot={entry.slot} instanceId={threadId}>
        <FixedTabTargetScope
          ownerId={entry.reference.ownerId}
          tabId={entry.reference.tabId}
          targetKey={getThreadFixedTabTargetKey(threadId, entry.reference)}
        >
          <Component threadId={threadId} environment={environment} />
        </FixedTabTargetScope>
      </PluginTabScope>
    ),
  } satisfies SecondaryPanelFixedTab;
}

export function useThreadFixedTabs({
  threadId,
  environmentId,
}: {
  threadId: string | null;
  environmentId: string | null;
}) {
  const context = useMemo(
    () =>
      hasThreadId(threadId)
        ? {
            kind: "thread" as const,
            threadId,
            environment: environmentId === null ? null : { id: environmentId },
          }
        : null,
    [threadId, environmentId],
  );
  const localTabs = useFixedPanelTabsStateSnapshot(threadId).secondary.tabs;
  const serverTabsQuery = useThreadTabs(threadId ?? "", {
    enabled: hasThreadId(threadId),
  });
  const serverTabsPending = serverTabsQuery.isPending;
  const serverTabs = serverTabsQuery.data?.tabs;
  const tabOwnerPluginIds = useMemo(
    () =>
      serverTabsPending
        ? null
        : [
            ...new Set(
              [...localTabs, ...(serverTabs ?? [])].flatMap((tab) =>
                tab.kind === "plugin-fixed" ? [tab.pluginId] : [],
              ),
            ),
          ],
    [localTabs, serverTabs, serverTabsPending],
  );
  const { slots, observers, isReady } = usePluginTabs(
    context,
    tabOwnerPluginIds,
  );
  const entries = useMemo<readonly ThreadFixedTabEntry[]>(
    () =>
      slots
        .filter(isThreadTab)
        .filter(
          (slot): slot is PluginThreadFixedTabSlot =>
            slot.availability === "fixed",
        )
        .map((slot) => ({
          slot,
          tab: createPluginFixedPanelTab({
            pluginId: slot.pluginId,
            tabId: slot.id,
          }),
          reference: {
            ownerId: getThreadFixedTabOwnerId(slot.pluginId),
            tabId: slot.id,
          },
        })),
    [slots],
  );
  const actions = useMemo(
    () =>
      slots
        .filter(isThreadTab)
        .filter(
          (slot): slot is Extract<typeof slot, { availability: "action" }> =>
            slot.availability === "action",
        ),
    [slots],
  );
  return { entries, actions, observers, isReady };
}
