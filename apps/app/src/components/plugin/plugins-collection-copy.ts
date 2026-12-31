import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { pluginsI18n } from "./plugins-i18n";

export const PLUGINS_BROWSE_DESCRIPTION =
  "Discover plugins for aina. Install one, or describe your own and build it from a prompt.";

export const PLUGINS_INSTALLED_DESCRIPTION =
  "The plugins installed on this aina host. Turn one on or off, apply updates, or open it for settings and details.";

export function getPluginsBrowseDescription(
  locale: string = getAppI18nLocale(),
): string {
  return pluginsI18n.translate(locale, "browseDescription");
}

export function getPluginsInstalledDescription(
  locale: string = getAppI18nLocale(),
): string {
  return pluginsI18n.translate(locale, "installedDescription");
}
