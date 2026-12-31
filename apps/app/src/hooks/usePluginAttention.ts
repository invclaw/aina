import { panelActionsI18n } from "@/lib/i18n/panel-actions";
import type { PluginShellSummary } from "@bb/server-contract";

type PluginAttentionSubject = Pick<
  PluginShellSummary,
  "id" | "name" | "enabled" | "status" | "statusDetail"
>;

export function pluginNeedsAttention(
  plugin: Pick<PluginAttentionSubject, "enabled" | "status">,
): boolean {
  return (
    plugin.enabled &&
    (plugin.status === "incompatible" ||
      plugin.status === "error" ||
      plugin.status === "missing")
  );
}

export function pluginsNeedingAttention<T extends PluginAttentionSubject>(
  plugins: readonly T[],
): T[] {
  return plugins.filter(pluginNeedsAttention);
}

export function pluginAttentionLabel(
  plugins: readonly PluginAttentionSubject[],
  translatePanelActions = panelActionsI18n.t,
): string {
  if (plugins.length !== 1)
    return translatePanelActions("count", { count: plugins.length });
  const [plugin] = plugins;
  const name = plugin.name ?? plugin.id;
  const incompatible = plugin.status === "incompatible";
  const detail = plugin.statusDetail ?? "";
  return detail.length > 0 && detail.length <= 80
    ? translatePanelActions(
        incompatible ? "incompatibleDetail" : "stoppedDetail",
        { name, detail },
      )
    : translatePanelActions(incompatible ? "incompatible" : "stopped", {
        name,
      });
}
