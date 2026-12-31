import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    approval: "MCP server · tool call approval",
    goal: "Failed to clear Goal.",
  },
  ...localeCatalogs,
});
