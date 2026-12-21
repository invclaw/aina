import { matchPath } from "react-router-dom";
import type { ExperimentalPageTitle } from "@get-bb/plugin-sdk/app";
import { splitPluginDisplayName } from "@bb/domain/plugin-display-name";
import {
  localizePluginDisplayName,
  usePluginLocalesMap,
} from "@/lib/plugin-locales";
import { useHosts } from "@/hooks/queries/host-queries";
import { usePluginShellSummary } from "@/hooks/queries/plugin-shell-summary-queries";
import { useSidebarNavigation } from "@/hooks/queries/sidebar-navigation-query";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import { settingsI18n } from "@/lib/i18n/settings-messages";
import {
  SETTINGS_MACHINE_ROUTE_PATH,
  SETTINGS_PLUGIN_ROUTE_PATH,
  SETTINGS_PROJECT_ROUTE_PATH,
  SETTINGS_ROUTE_PATH,
} from "@/lib/route-paths";
import { resolveSettingsRoute } from "./settings-nav";
import {
  getSettingsSectionLabel,
  getSettingsTargetPath,
  type SettingsSectionId,
} from "./settings-sections";

interface SettingsCrumb {
  label: string;
  to?: string;
}

export interface SettingsPageTitleNames {
  machineName: (hostId: string) => string | undefined;
  pluginName: (pluginId: string) => string | undefined;
  projectName: (projectId: string) => string | undefined;
  rootLabel?: string;
  sectionLabel?: (id: SettingsSectionId) => string;
}

function isSettingsPath(pathname: string): boolean {
  return (
    matchPath(SETTINGS_ROUTE_PATH, pathname) !== null ||
    matchPath(`${SETTINGS_ROUTE_PATH}/*`, pathname) !== null
  );
}

function settingsTitle(
  trail: readonly SettingsCrumb[],
  rootLabel = "Settings",
): ExperimentalPageTitle {
  const leaf = trail.at(-1)?.label;
  return {
    breadcrumbs: [{ label: rootLabel, to: SETTINGS_ROUTE_PATH }, ...trail],
    windowTitle: leaf === undefined ? rootLabel : `${leaf} · ${rootLabel}`,
  };
}

function withLeaf(
  parent: SettingsCrumb,
  leaf: string | undefined,
): SettingsCrumb[] {
  return leaf === undefined ? [parent] : [parent, { label: leaf }];
}

export function resolveSettingsPageTitle(
  pathname: string,
  search: string,
  names: SettingsPageTitleNames,
): ExperimentalPageTitle | null {
  if (!isSettingsPath(pathname)) return null;
  const rootLabel = names.rootLabel ?? "Settings";
  const labelForSection = names.sectionLabel ?? getSettingsSectionLabel;
  const projectId = matchPath(SETTINGS_PROJECT_ROUTE_PATH, pathname)?.params
    .projectId;
  if (projectId !== undefined) {
    return settingsTitle(
      withLeaf(
        {
          label: labelForSection("projects"),
          to: getSettingsTargetPath({ section: "projects" }),
        },
        names.projectName(projectId),
      ),
      rootLabel,
    );
  }
  const hostId = matchPath(SETTINGS_MACHINE_ROUTE_PATH, pathname)?.params
    .hostId;
  if (hostId !== undefined) {
    return settingsTitle(
      withLeaf(
        {
          label: labelForSection("machines"),
          to: getSettingsTargetPath({ section: "machines" }),
        },
        names.machineName(hostId),
      ),
      rootLabel,
    );
  }
  const { activePluginId, activeSection } = resolveSettingsRoute({
    pathname,
    search,
  });
  if (activePluginId !== null) {
    return settingsTitle(
      [{ label: names.pluginName(activePluginId) ?? activePluginId }],
      rootLabel,
    );
  }
  const installedPluginId =
    activeSection === "plugins"
      ? matchPath(SETTINGS_PLUGIN_ROUTE_PATH, pathname)?.params.pluginId
      : undefined;
  if (installedPluginId !== undefined) {
    return settingsTitle(
      withLeaf(
        {
          label: labelForSection("plugins"),
          to: getSettingsTargetPath({ section: "plugins" }),
        },
        names.pluginName(installedPluginId) ?? installedPluginId,
      ),
      rootLabel,
    );
  }
  return settingsTitle(
    activeSection === null ? [] : [{ label: labelForSection(activeSection) }],
    rootLabel,
  );
}

export function useSettingsPageTitle(
  pathname: string,
  search: string,
): ExperimentalPageTitle | null {
  const onSettings = isSettingsPath(pathname);
  const { t } = useNamespaceI18n(settingsI18n);
  const pluginLocales = usePluginLocalesMap();
  const onMachine =
    onSettings && matchPath(SETTINGS_MACHINE_ROUTE_PATH, pathname) !== null;
  const projects = useSidebarNavigation({ enabled: onSettings }).data?.projects;
  const hosts = useHosts({ enabled: onMachine }).data;
  const plugins = usePluginShellSummary({ enabled: onSettings }).data;
  return resolveSettingsPageTitle(pathname, search, {
    rootLabel: t("header.title"),
    sectionLabel: (id) => t(`nav.${id}`),
    machineName: (hostId) => hosts?.find((host) => host.id === hostId)?.name,
    pluginName: (pluginId) => {
      const plugin = plugins?.find((entry) => entry.id === pluginId);
      if (plugin === undefined) return undefined;
      const rawName = plugin.name ?? plugin.id;
      return splitPluginDisplayName(
        localizePluginDisplayName(plugin.id, rawName, pluginLocales),
      ).name;
    },
    projectName: (projectId) =>
      projects?.find((project) => project.id === projectId)?.name,
  });
}
