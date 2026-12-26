import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PluginMarketplace } from "@bb/server-contract";
import { Badge } from "@bb/shared-ui/badge";
import { Button } from "@bb/shared-ui/button";
import { Input } from "@bb/shared-ui/input";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { Switch } from "@bb/shared-ui/switch";
import { SettingsSection } from "@bb/shared-ui/settings-section";
import { appToast } from "@/components/ui/app-toast";
import { SettingsInfoNote } from "./SettingsInfoNote";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "@bb/shared-ui/confirm-delete-dialog";
import { pluginAdminErrorMessage } from "@/lib/plugin-admin-error";
import { invalidatePluginMarketplaces } from "@/hooks/cache-owners/plugin-cache-owner";
import {
  addPluginMarketplace,
  refreshPluginMarketplaces,
  removePluginMarketplace,
  setPluginMarketplaceEnabled,
  usePluginMarketplaces,
} from "@/hooks/queries/plugin-management-queries";

const SOURCE_PLACEHOLDER = "https://example.com/marketplace.json";

const marketplacesI18n = createAppI18n(
  "components-settings-marketplaces-settings-section",
  {
    en: {
      subdirectoryPlaceholder: "Subdirectory (optional)",
      disabledStatus: "Disabled. Not refreshed, and its plugins are hidden",
      refreshFailedStatus: "Last refresh failed: {error}",
      neverRefreshed: "Never refreshed",
      refreshedAt: "Refreshed {time}",
      addedToast: "Added {name}",
      addedToastDesc:
        "{count} plugins listed. Adding a marketplace installs nothing.",
      addFailedToast: "Adding the marketplace failed",
      refreshedToast: "Marketplace refreshed",
      refreshFailedToast: "Refreshing the marketplace failed",
      unknownError: "Unknown error",
      lastCatalogKeptDesc:
        "{error}. The last catalog aina validated is still in use.",
      enableFailedToast: "Enabling the marketplace failed",
      disableFailedToast: "Disabling the marketplace failed",
      removedToast: "Marketplace removed",
      keptDirectDesc: "Kept as direct installs: {ids}",
      removeFailedToast: "Removing the marketplace failed",
      aboutAria: "About plugin marketplaces",
      howWorkTitle: "How marketplaces work",
      howWorkBody:
        "aina reads plugin catalogs from these marketplaces. Adding one validates and caches its catalog; it never installs, updates, or runs plugin code.",
      sourceAria: "Marketplace source",
      subdirectoryAria: "Marketplace subdirectory",
      adding: "Adding…",
      add: "Add",
      sourceHintPrefix: "An https manifest URL,",
      sourceHintOr: ", or",
      sourceHintSuffix: "on the aina server’s machine.",
      gitSubdirHint:
        " Set a subdirectory when the repository keeps marketplace.json outside its root.",
      officialBadge: "Official",
      subdirectoryMeta: " · subdirectory {dir}",
      pluginsCount: "{count} plugins",
      enableAria: "Enable {name}",
      refreshAria: "Refresh {name}",
      refresh: "Refresh",
      removeAria: "Remove {name}",
      remove: "Remove",
      removing: "Removing…",
      removeTitle: "Remove {name}?",
      marketplaceNoun: "marketplace",
      removeDesc:
        "Its catalog and cached icons are deleted. Plugins installed from it keep running as direct installs and keep checking for updates from their recorded source.",
    },
  },
);

function formatRefreshedAt(
  marketplace: PluginMarketplace,
  locale: string,
): string {
  if (!marketplace.enabled) {
    return marketplacesI18n.translate(locale, "disabledStatus");
  }
  if (marketplace.lastError !== null) {
    return marketplacesI18n.translate(locale, "refreshFailedStatus", {
      error: marketplace.lastError,
    });
  }
  if (marketplace.lastRefreshAt === null) {
    return marketplacesI18n.translate(locale, "neverRefreshed");
  }
  return marketplacesI18n.translate(locale, "refreshedAt", {
    time: new Date(marketplace.lastRefreshAt).toLocaleString(
      locale === "en" ? undefined : locale,
    ),
  });
}

export function MarketplacesSettingsSection() {
  const { locale, t } = marketplacesI18n.useTranslate();
  const queryClient = useQueryClient();
  const [source, setSource] = useState("");
  const [subdirectory, setSubdirectory] = useState("");
  const isGitSource = source.trimStart().startsWith("git:");
  const [removing, setRemoving] = useState<PluginMarketplace | null>(null);
  const marketplacesQuery = usePluginMarketplaces({ enabled: true });
  const marketplaces = marketplacesQuery.data ?? [];

  const invalidate = () => invalidatePluginMarketplaces({ queryClient });

  const add = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (value: { source: string; subdirectory: string | null }) =>
      addPluginMarketplace(fetch, value),
    onSuccess: (marketplace) => {
      setSource("");
      setSubdirectory("");
      invalidate();
      appToast.success(t("addedToast", { name: marketplace.displayName }), {
        description: t("addedToastDesc", { count: marketplace.entryCount }),
      });
    },
    onError: (error) => {
      appToast.error(t("addFailedToast"), {
        description: pluginAdminErrorMessage(error),
      });
    },
  });

  const refresh = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (name: string) => refreshPluginMarketplaces(fetch, name),
    onSuccess: (results) => {
      invalidate();
      const failed = results.filter((result) => !result.ok);
      if (failed.length === 0) {
        appToast.success(t("refreshedToast"));
        return;
      }
      appToast.error(t("refreshFailedToast"), {
        description: t("lastCatalogKeptDesc", {
          error: failed[0]?.error ?? t("unknownError"),
        }),
      });
    },
    onError: (error) => {
      appToast.error(t("refreshFailedToast"), {
        description: pluginAdminErrorMessage(error),
      });
    },
  });

  const setEnabled = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (value: { name: string; enabled: boolean }) =>
      setPluginMarketplaceEnabled(fetch, value),
    onSuccess: () => invalidate(),
    onError: (error, value) => {
      appToast.error(
        value.enabled ? t("enableFailedToast") : t("disableFailedToast"),
        { description: pluginAdminErrorMessage(error) },
      );
    },
  });

  const remove = useMutation({
    meta: { showErrorToast: false },
    mutationFn: (name: string) => removePluginMarketplace(fetch, name),
    onSuccess: (result) => {
      setRemoving(null);
      invalidate();
      appToast.success(t("removedToast"), {
        description:
          result.convertedPluginIds.length === 0
            ? undefined
            : t("keptDirectDesc", {
                ids: result.convertedPluginIds.join(", "),
              }),
      });
    },
    onError: (error) => {
      appToast.error(t("removeFailedToast"), {
        description: pluginAdminErrorMessage(error),
      });
    },
  });

  return (
    <SettingsSection
      banner={
        <SettingsInfoNote ariaLabel={t("aboutAria")} title={t("howWorkTitle")}>
          <p>{t("howWorkBody")}</p>
        </SettingsInfoNote>
      }
      bodyClassName="border-0 bg-transparent p-0"
    >
      <div className="space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Input
              value={source}
              aria-label={t("sourceAria")}
              placeholder={SOURCE_PLACEHOLDER}
              className="h-8 font-mono text-xs"
              onChange={(event) => setSource(event.target.value)}
            />
            {isGitSource ? (
              <Input
                value={subdirectory}
                aria-label={t("subdirectoryAria")}
                placeholder={t("subdirectoryPlaceholder")}
                className="h-8 font-mono text-xs"
                onChange={(event) => setSubdirectory(event.target.value)}
              />
            ) : null}
          </div>
          <Button
            type="button"
            size="sm"
            disabled={source.trim().length === 0 || add.isPending}
            onClick={() =>
              add.mutate({
                source: source.trim(),
                subdirectory:
                  isGitSource && subdirectory.trim().length > 0
                    ? subdirectory.trim()
                    : null,
              })
            }
          >
            {add.isPending ? t("adding") : t("add")}
          </Button>
        </div>
        <p className="text-2xs text-subtle-foreground">
          {t("sourceHintPrefix")} <code>git:&lt;url&gt;[@&lt;ref&gt;]</code>
          {t("sourceHintOr")} <code>path:&lt;directory&gt;</code>{" "}
          {t("sourceHintSuffix")}
          {isGitSource ? t("gitSubdirHint") : null}
        </p>
      </div>

      <ul className="space-y-2 pt-3">
        {marketplaces.map((marketplace) => (
          <li
            key={marketplace.name}
            className="flex items-start gap-3 rounded-md border border-border p-3"
          >
            <div
              className={
                marketplace.enabled
                  ? "min-w-0 flex-1 space-y-1"
                  : "min-w-0 flex-1 space-y-1 opacity-60"
              }
            >
              <div className="flex items-center gap-2 text-sm text-foreground">
                {marketplace.displayName}
                <span className="font-mono text-2xs text-subtle-foreground">
                  {marketplace.name}
                </span>
                {marketplace.official ? (
                  <Badge variant="outline" className="text-2xs font-normal">
                    {t("officialBadge")}
                  </Badge>
                ) : null}
              </div>
              <p className="truncate font-mono text-2xs text-subtle-foreground">
                {marketplace.source}
                {marketplace.subdirectory === null
                  ? null
                  : t("subdirectoryMeta", { dir: marketplace.subdirectory })}
              </p>
              <p className="text-2xs text-subtle-foreground">
                {t("pluginsCount", { count: marketplace.entryCount })} ·{" "}
                {formatRefreshedAt(marketplace, locale)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {marketplace.canDisable ? (
                <Switch
                  checked={marketplace.enabled}
                  disabled={setEnabled.isPending}
                  aria-label={t("enableAria", {
                    name: marketplace.displayName,
                  })}
                  onCheckedChange={(enabled) =>
                    setEnabled.mutate({ name: marketplace.name, enabled })
                  }
                />
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={refresh.isPending || !marketplace.enabled}
                aria-label={t("refreshAria", {
                  name: marketplace.displayName,
                })}
                onClick={() => refresh.mutate(marketplace.name)}
              >
                {t("refresh")}
              </Button>
              {marketplace.official ? null : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t("removeAria", {
                    name: marketplace.displayName,
                  })}
                  onClick={() => setRemoving(marketplace)}
                >
                  {t("remove")}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDeleteDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open && !remove.isPending) setRemoving(null);
        }}
      >
        <ConfirmDeleteDialogContent
          title={t("removeTitle", {
            name: removing?.displayName ?? t("marketplaceNoun"),
          })}
          description={t("removeDesc")}
          confirmLabel={remove.isPending ? t("removing") : t("remove")}
          pending={remove.isPending}
          onConfirm={() => {
            if (removing !== null) remove.mutate(removing.name);
          }}
          onCancel={() => setRemoving(null)}
        />
      </ConfirmDeleteDialog>
    </SettingsSection>
  );
}
