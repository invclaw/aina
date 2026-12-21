import { matchPath } from "react-router-dom";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import {
  getPluginsRoutePath,
  PLUGIN_DETAIL_ROUTE_PATH,
  SETTINGS_PLUGINS_ROUTE_PATH,
  isPluginsRoutePath,
} from "@/lib/route-paths";

const toolsNavI18n = createAppI18n("components-tools-tools-navigation", {
  en: {
    plugins: "Plugins",
    createAPlugin: "Create a plugin",
    installed: "Installed",
    browse: "Browse",
    pluginFallback: "Plugin",
    browsePlugins: "Browse plugins",
    installedPlugins: "Installed plugins",
  },
});

const PLUGINS_SECTION = { label: "Plugins", to: getPluginsRoutePath() };
const INSTALLED_VIEW = "installed";

export function getInstalledPluginsCollectionRoutePath(): string {
  return SETTINGS_PLUGINS_ROUTE_PATH;
}

interface ToolsBreadcrumbSegment {
  label: string;
  to?: string;
}

function resolvePluginCreateBreadcrumbs(
  pathname: string,
  search: string,
  locale: string = getAppI18nLocale(),
): ToolsBreadcrumbSegment[] | null {
  if (
    pathname !== PLUGINS_SECTION.to ||
    new URLSearchParams(search).get("view") !== "create"
  ) {
    return null;
  }
  return [
    {
      label: toolsNavI18n.translate(locale, "plugins"),
      to: getPluginsRoutePath(),
    },
    { label: toolsNavI18n.translate(locale, "createAPlugin") },
  ];
}

function routeResourceLabel(value: string | undefined, fallback: string) {
  if (!value) return fallback;
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {}
  const segments = decoded.split("/").filter(Boolean);
  return segments.at(-1) ?? fallback;
}

export function resolveToolsBreadcrumbs(
  pathname: string,
  search = "",
  resourceLabel?: string | null,
): ToolsBreadcrumbSegment[] | null {
  const locale = getAppI18nLocale();
  const view = new URLSearchParams(search).get("view");
  const pluginCreateBreadcrumbs = resolvePluginCreateBreadcrumbs(
    pathname,
    search,
    locale,
  );
  if (pluginCreateBreadcrumbs !== null) {
    return pluginCreateBreadcrumbs;
  }
  const localizedSectionCrumb: ToolsBreadcrumbSegment = {
    label: toolsNavI18n.translate(locale, "plugins"),
    to: PLUGINS_SECTION.to,
  };
  const installedLabel = toolsNavI18n.translate(locale, "installed");
  const browseLabel = toolsNavI18n.translate(locale, "browse");
  if (pathname === PLUGINS_SECTION.to) {
    return [
      localizedSectionCrumb,
      { label: view === INSTALLED_VIEW ? installedLabel : browseLabel },
    ];
  }
  const match = matchPath(PLUGIN_DETAIL_ROUTE_PATH, pathname);
  if (!match) return null;
  const collection =
    view === INSTALLED_VIEW
      ? {
          label: installedLabel,
          to: getInstalledPluginsCollectionRoutePath(),
        }
      : { label: browseLabel, to: getPluginsRoutePath() };
  return [
    localizedSectionCrumb,
    collection,
    {
      label:
        resourceLabel ??
        routeResourceLabel(
          match.params.pluginId,
          toolsNavI18n.translate(locale, "pluginFallback"),
        ),
    },
  ];
}

interface ResourcePageDefinition {
  id: "plugins-browse" | "plugins-installed";
  label: string;
  to: string;
}

export const PLUGIN_PAGES: readonly ResourcePageDefinition[] = [
  {
    id: "plugins-browse",
    label: "Browse plugins",
    to: PLUGINS_SECTION.to,
  },
  {
    id: "plugins-installed",
    label: "Installed plugins",
    to: `${PLUGINS_SECTION.to}?view=${INSTALLED_VIEW}`,
  },
];

export function getPluginPages(
  locale: string = getAppI18nLocale(),
): readonly ResourcePageDefinition[] {
  return [
    {
      id: "plugins-browse",
      label: toolsNavI18n.translate(locale, "browsePlugins"),
      to: PLUGINS_SECTION.to,
    },
    {
      id: "plugins-installed",
      label: toolsNavI18n.translate(locale, "installedPlugins"),
      to: `${PLUGINS_SECTION.to}?view=${INSTALLED_VIEW}`,
    },
  ];
}

export function resolveToolsActivePage(
  _pathname: string,
  search = "",
): ResourcePageDefinition["id"] {
  return new URLSearchParams(search).get("view") === INSTALLED_VIEW
    ? "plugins-installed"
    : "plugins-browse";
}

type ResourceWorkspaceHeaderMeta =
  | { kind: "section-title"; title: string }
  | { kind: "breadcrumbs"; breadcrumbs: ToolsBreadcrumbSegment[] };

export function resolvePluginsWorkspaceHeaderMeta(
  pathname: string,
  search = "",
): ResourceWorkspaceHeaderMeta | null {
  if (!isPluginsRoutePath(pathname)) return null;
  const locale = getAppI18nLocale();
  const pluginCreateBreadcrumbs = resolvePluginCreateBreadcrumbs(
    pathname,
    search,
    locale,
  );
  if (pluginCreateBreadcrumbs !== null) {
    return { kind: "breadcrumbs", breadcrumbs: pluginCreateBreadcrumbs };
  }
  return {
    kind: "section-title",
    title: toolsNavI18n.translate(locale, "plugins"),
  };
}
