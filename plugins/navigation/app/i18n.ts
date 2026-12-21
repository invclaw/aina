import { localeCatalogs } from "./i18n-locales.js";
import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";

export const navigationPluginI18n = experimental_createPluginI18n({
  en: {
    home: "Home",
    more: "More",
    moreWithBadges: "More, {badges}",
    openInSplit: "Open in split",
    itemOpenInSplit: "{label}, open in split",
    viewDetails: "View details",
    hideFromRail: "Hide from rail",
    hideFromSidebar: "Hide from sidebar",
    customizeNavigation: "Customize navigation",
    disable: "Disable",
    hostItemOptions: "{label} options",
    pluginItemOptions: "{label} panel options",
  },
  ...localeCatalogs,
});
