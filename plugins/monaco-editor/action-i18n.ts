import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    conflict: "Resolve the file conflict below",
    absolute: "Copy absolute path",
    relative: "Copy relative path",
    filename: "Copy filename",
  },
  ...localeCatalogs,
});
