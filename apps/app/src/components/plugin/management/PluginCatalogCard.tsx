import {
  RESOURCE_GRID_PAGE_SIZE,
  ResourceInfiniteScrollSentinel,
  useResourceInfiniteItems,
} from "@bb/shared-ui/resource-pagination";
import { Switch } from "@bb/shared-ui/switch";
import { usePluginEnabledMutation } from "@/components/plugin/usePluginEnabledMutation";
import { PluginCatalogInstallControl } from "./PluginCatalogInstallControl";
import type { PluginCatalogSearchEntry } from "@/hooks/queries/plugin-catalog-queries";
import {
  usePluginList,
  type PluginListItem,
} from "@/hooks/queries/plugin-settings-queries";
import {
  useCancelPluginInstallJob,
  useCatalogEntryInstallJob,
} from "@/hooks/queries/plugin-install-job-queries";
import type { AddPluginInitial } from "./AddPluginDialog";
import { PluginCard, PluginCardGrid, PluginCardAuthor } from "./PluginCard";
import { PluginMarketplaceBadges } from "./PluginMarketplaceListing";
import {
  catalogEntryDetailKey,
  catalogEntryInstallBlocker,
} from "./installed-plugin-catalog";
import {
  CatalogEntryIconChip,
  pluginInstallCountPresentation,
} from "./plugin-ui";
import { pluginsI18n } from "../plugins-i18n";
import {
  localizePluginDescription,
  localizePluginDisplayName,
  usePluginLocalesMap,
} from "@/lib/plugin-locales";

export function PluginCatalogGrid({
  entries,
  resetKey,
  onInstall,
  onUninstall,
  onOpenPlugin,
}: {
  entries: readonly PluginCatalogSearchEntry[];
  resetKey: string;
  onInstall: (initial: AddPluginInitial) => void;
  onUninstall?: (entry: PluginCatalogSearchEntry) => void;
  onOpenPlugin: (pluginId: string, trigger: HTMLButtonElement) => void;
}) {
  const list = useResourceInfiniteItems(entries, {
    pageSize: RESOURCE_GRID_PAGE_SIZE,
    resetKey,
  });
  return (
    <>
      <PluginCardGrid>
        {list.items.map((entry) => (
          <PluginCatalogCard
            key={`${entry.marketplace}/${entry.entryId}`}
            entry={entry}
            onInstall={onInstall}
            onUninstall={onUninstall}
            onOpenPlugin={onOpenPlugin}
          />
        ))}
      </PluginCardGrid>
      <ResourceInfiniteScrollSentinel
        itemCount={list.items.length}
        hasMore={list.hasMore}
        onLoadMore={list.loadMore}
      />
    </>
  );
}

function PluginCatalogEnabledSwitch({
  plugin,
  displayName,
}: {
  plugin: PluginListItem;
  displayName: string;
}) {
  const { t } = pluginsI18n.useTranslate();
  const { toggle, enabled } = usePluginEnabledMutation(plugin);
  return (
    <Switch
      checked={enabled}
      disabled={toggle.isPending}
      onCheckedChange={(next) => toggle.mutate(next)}
      aria-label={
        enabled
          ? t("disablePluginAria", { name: displayName })
          : t("enablePluginAria", { name: displayName })
      }
    />
  );
}

export function PluginCatalogCard({
  entry,
  onInstall,
  onUninstall,
  onOpenPlugin,
}: {
  entry: PluginCatalogSearchEntry;
  onInstall: (initial: AddPluginInitial) => void;
  onUninstall?: (entry: PluginCatalogSearchEntry) => void;
  onOpenPlugin: (pluginId: string, trigger: HTMLButtonElement) => void;
}) {
  const { t } = pluginsI18n.useTranslate();
  const pluginLocales = usePluginLocalesMap();
  const displayTitle = localizePluginDisplayName(
    entry.pluginId,
    entry.displayName,
    pluginLocales,
  );
  const displayDescription =
    localizePluginDescription(
      entry.pluginId,
      entry.description,
      pluginLocales,
    ) || undefined;
  const count = pluginInstallCountPresentation(entry);
  const installBlocker = catalogEntryInstallBlocker(entry);
  const installJob = useCatalogEntryInstallJob(entry);
  const { mutate: cancelInstall } = useCancelPluginInstallJob();
  const installedPlugin = usePluginList({
    enabled: entry.installed,
  }).data?.plugins.find((plugin) => plugin.id === entry.pluginId);
  return (
    <PluginCard
      leading={<CatalogEntryIconChip entry={entry} compact />}
      title={displayTitle}
      titleDetail={
        entry.listings.length > 1 ? (
          <PluginMarketplaceBadges entry={entry} />
        ) : undefined
      }
      description={displayDescription}
      byline={<PluginCardAuthor entry={entry} />}
      footerAction={
        entry.installed ? (
          <span className="flex items-center gap-2">
            <PluginCatalogInstallControl
              displayName={displayTitle}
              installed
              subtle
              included={entry.source.startsWith("builtin:")}
              count={count}
              onUninstall={
                onUninstall === undefined ? undefined : () => onUninstall(entry)
              }
            />
            {installedPlugin === undefined ? null : (
              <PluginCatalogEnabledSwitch
                plugin={installedPlugin}
                displayName={displayTitle}
              />
            )}
          </span>
        ) : (
          <PluginCatalogInstallControl
            displayName={displayTitle}
            installed={false}
            subtle
            disabled={installBlocker !== null}
            unavailableReason={installBlocker}
            count={count}
            onInstall={() => onInstall(entry)}
            installJob={installJob}
            onCancelInstall={cancelInstall}
          />
        )
      }
      openLabel={t("openCatalogDetailsAria", { name: entry.displayName })}
      onOpen={(trigger) => onOpenPlugin(catalogEntryDetailKey(entry), trigger)}
    />
  );
}
