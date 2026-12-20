import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { matchPath } from "react-router-dom";
import { PluginSlotMount } from "@/components/plugin/PluginSlotMount";
import { LazySettingsSidebar } from "@/components/settings/LazySettingsSidebar";
import { SectionSidebar } from "@/components/sidebar/SectionSidebar";
import { ResourceSidebar } from "@/components/tools/ResourceSidebar";
import {
  localizePluginNavPanelTitle,
  usePluginLocalesMap,
} from "@/lib/plugin-locales";
import type { PluginNavPanelSlot } from "@/lib/plugin-slots";
import { isPluginsRoutePath, SETTINGS_ROUTE_PATH } from "@/lib/route-paths";

export interface RouteSidebarProps {
  backTo: string | null;
  isResizing: boolean;
  onResizeMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
}

export interface RouteSidebar {
  id: string;
  render: (props: RouteSidebarProps) => ReactNode;
}

export interface RouteSidebarPluginPanel {
  panel: PluginNavPanelSlot;
  subPath: string;
}

const SETTINGS_ROUTE_SIDEBAR: RouteSidebar = {
  id: "settings",
  render: (props) => <LazySettingsSidebar {...props} />,
};

const PLUGINS_ROUTE_SIDEBAR: RouteSidebar = {
  id: "plugins",
  render: (props) => <ResourceSidebar {...props} />,
};

function PluginPanelRouteSidebarView({
  panel,
  subPath,
  ...props
}: RouteSidebarProps & {
  panel: PluginNavPanelSlot;
  subPath: string;
}) {
  const pluginLocales = usePluginLocalesMap();
  const PanelSidebar = panel.experimental_sidebar;
  if (PanelSidebar === undefined) return null;
  const localizedTitle = localizePluginNavPanelTitle(
    panel.pluginId,
    panel.id,
    panel.title,
    pluginLocales,
  );
  return (
    <SectionSidebar title={localizedTitle} testIdPrefix="plugin" {...props}>
      <PluginSlotMount
        key={`${panel.pluginId}/${panel.id}/${panel.generation}`}
        pluginId={panel.pluginId}
        slotKind="navPanelSidebar"
        slotId={panel.id}
        crashResetKey={`${panel.generation}/${subPath}`}
      >
        <PanelSidebar subPath={subPath} />
      </PluginSlotMount>
    </SectionSidebar>
  );
}

function pluginPanelRouteSidebar({
  panel,
  subPath,
}: RouteSidebarPluginPanel): RouteSidebar | null {
  if (panel.experimental_sidebar === undefined) return null;
  return {
    id: `plugin/${panel.pluginId}/${panel.id}/${panel.generation}/${subPath}`,
    render: (props) => (
      <PluginPanelRouteSidebarView panel={panel} subPath={subPath} {...props} />
    ),
  };
}

export function resolveRouteSidebar(
  pathname: string,
  pluginPanel: RouteSidebarPluginPanel | null,
): RouteSidebar | null {
  if (matchPath(`${SETTINGS_ROUTE_PATH}/*`, pathname) !== null) {
    return SETTINGS_ROUTE_SIDEBAR;
  }
  if (isPluginsRoutePath(pathname)) return PLUGINS_ROUTE_SIDEBAR;
  return pluginPanel === null ? null : pluginPanelRouteSidebar(pluginPanel);
}
