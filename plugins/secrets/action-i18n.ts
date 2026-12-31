import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    value:
      "Every secret must be a non-empty single-line value no larger than 16 KiB.",
    dotenv: "One value cannot be represented safely in a dotenv assignment.",
  },
  ...localeCatalogs,
});
