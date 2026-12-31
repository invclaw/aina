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
): string {
  if (plugins.length !== 1)
    return panelActionsI18n.t("count", { count: plugins.length });
  const [plugin] = plugins;
  const name = plugin.name ?? plugin.id;
  const incompatible = plugin.status === "incompatible";
  const detail = plugin.statusDetail ?? "";
  return detail.length > 0 && detail.length <= 80
    ? panelActionsI18n.t(
        incompatible ? "incompatibleDetail" : "stoppedDetail",
        { name, detail },
      )
    : panelActionsI18n.t(incompatible ? "incompatible" : "stopped", { name });
}
