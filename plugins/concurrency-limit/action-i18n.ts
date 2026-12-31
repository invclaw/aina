import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    limit: "Use a whole number from 0 to {max}, or leave blank.",
  },
  ...localeCatalogs,
});
