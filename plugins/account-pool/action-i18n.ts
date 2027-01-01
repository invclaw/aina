import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    usage: "Usage limit",
    secondary: "Secondary limit",
    weekly: "Weekly",
    days: "{count} day",
    hours: "{count} hour",
    minutes: "{count} minute",
    resetDate: "resets {date}",
    sequential:
      "Keep using the current account until it nears a limit or fails, then move down the list. Earlier accounts aren't used again when they recover.",
    priority:
      "Always start on the highest account in the list that has room, so the pool returns to it as soon as it recovers.",
    balance:
      "Start on the account with the fewest active conversations, then the one with the most weekly quota to spare.",
    expiry:
      "Start on the account whose weekly quota resets soonest, so it gets used before it's lost. Accounts with no known reset go last.",
    threshold: "Must be above 0% and at most 100%.",
    selection: "Account selection",
    resetHours: "resets in {hours}h {minutes}m",
    resetMinutes: "resets in {minutes}m",
  },
  ...localeCatalogs,
});
