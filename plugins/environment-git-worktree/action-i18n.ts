import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    off: "Off",
    gone: "No longer a git project folder on this machine; untick it to stop making a worktree of it",
    project: "Project ({size})",
  },
  ...localeCatalogs,
});
