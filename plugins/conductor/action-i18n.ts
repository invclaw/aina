import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    chat: "New chat · {workspace}",
    fork: "Fork to new workspace",
  },
  ...localeCatalogs,
});
