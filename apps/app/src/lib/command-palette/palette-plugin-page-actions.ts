import { DEFAULT_LOCALE, type PluginLocaleCatalog } from "@bb/domain";
import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import type { PluginNavPanelSlot } from "@/lib/plugin-slots";
import {
  getPluginLocalesSnapshot,
  localizePluginNavPanelTitle,
} from "@/lib/plugin-locales";
import { getPluginPanelRoutePath } from "@/lib/route-paths";
import type { PaletteAction } from "./palette-action";
import { commandPaletteI18n } from "./palette-i18n";

interface BuildPluginPagePaletteActionsArgs {
  navigate: (path: string) => void;
  panels: readonly PluginNavPanelSlot[];
  locale?: string;
  pluginLocales?: Readonly<Record<string, PluginLocaleCatalog>>;
}

export function buildPluginPagePaletteActions(
  args: BuildPluginPagePaletteActionsArgs,
): PaletteAction[] {
  const locale = args.locale ?? getAppI18nLocale();
  const pluginLocales = args.pluginLocales ?? getPluginLocalesSnapshot();
  return args.panels
    .filter((panel) => panel.experimental_hideFromNavigation !== true)
    .map((panel) => {
      const title =
        locale === DEFAULT_LOCALE
          ? panel.title
          : localizePluginNavPanelTitle(
              panel.pluginId,
              panel.id,
              panel.title,
              pluginLocales,
            );
      return {
        id: `plugin-page:${panel.pluginId}/${panel.id}`,
        bucket: "Plugins" as const,
        group: commandPaletteI18n.translate(locale, "pluginPagesGroup"),
        title,
        ...(locale !== DEFAULT_LOCALE
          ? { aliases: [panel.title, "Plugin pages"] }
          : {}),
        shortcut: null,
        run: () =>
          args.navigate(
            getPluginPanelRoutePath({
              pluginId: panel.pluginId,
              path: panel.path,
            }),
          ),
      };
    });
}
