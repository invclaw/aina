import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    choice: "That choice is not offered. Pick another one.",
    check: "Could not check which keys to re-enter.",
    save: "Could not save the keys.",
    machines: "Could not list the machines.",
    scan: "Could not scan this machine.",
    import: "Import failed.",
    access: "{name} needs more access",
    login: "Sign in to {name}",
    home: "Agents in {name}, and nowhere else.",
    every: "Every agent, in every project.",
    some: "Agents in these projects:",
    choose: "Pick them.",
    per: "Switch it on per project or thread.",
  },
  ...localeCatalogs,
});
