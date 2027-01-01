import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    test: "Test sent to connected {channel} clients with notification permission.",
  },
  ...localeCatalogs,
});
