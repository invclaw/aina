import { DEFAULT_LOCALE } from "@bb/domain";
import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import {
  getSettingsTargetPath,
  type SettingsNavSection,
} from "@/components/settings/settings-sections";
import type { PluginSettingsEntry } from "@/components/settings/plugin-settings-entries";
import type { PaletteAction } from "./palette-action";
import { commandPaletteI18n } from "./palette-i18n";

interface BuildSettingsPaletteActionsArgs {
  navigate: (path: string) => void;
  pluginEntries: readonly PluginSettingsEntry[];
  sections: readonly SettingsNavSection[];
  locale?: string;
}

export function buildSettingsPaletteActions(
  args: BuildSettingsPaletteActionsArgs,
): PaletteAction[] {
  const locale = args.locale ?? getAppI18nLocale();
  return [
    ...args.sections.map((section) => ({
      id: `settings:${section.id}`,
      bucket: "Settings" as const,
      group: commandPaletteI18n.translate(locale, "settingsGroup"),
      title: commandPaletteI18n.translate(locale, "settingsActionTitle", {
        label: section.label,
      }),
      ...(locale !== DEFAULT_LOCALE
        ? { aliases: [`${section.id} settings`, "Settings"] }
        : {}),
      shortcut: null,
      run: () => args.navigate(getSettingsTargetPath({ section: section.id })),
    })),
    ...args.pluginEntries.map((plugin) => ({
      id: `settings:plugin:${plugin.id}`,
      bucket: "Settings" as const,
      group: commandPaletteI18n.translate(locale, "pluginSettingsGroup"),
      title: commandPaletteI18n.translate(locale, "settingsActionTitle", {
        label: plugin.label,
      }),
      ...(locale !== DEFAULT_LOCALE
        ? { aliases: [`${plugin.label} settings`, "Plugin settings"] }
        : {}),
      shortcut: null,
      run: () => args.navigate(getSettingsTargetPath({ pluginId: plugin.id })),
    })),
  ];
}
