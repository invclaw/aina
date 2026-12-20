import { localeCatalogs } from "./i18n-locales.js";
import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";

export const providerUsageI18n = experimental_createPluginI18n({
  en: {
    usage: "Usage",
    providerUsage: "Provider usage",
    usageProvider: "Usage provider",
    all: "All",
    allAccounts: "All accounts",
    quotaUsed: "Quota used",
    retry: "Retry",
    reloadUsage: "Reload provider usage",
    collapseUsage: "Collapse provider usage",
    usageMachine: "Usage machine",
    usageMachineNamed: "Usage machine: {name}",
    usageSource: "Usage source",
    machineUsageAll: "{machine} usage for all accounts",
    machineProviderUsage: "{machine} {provider} usage",
    usedPercent: "{percent}% used",
    providerToneTooltip:
      "{provider}: an account usage window is at least {threshold}% used.",
    resetTimeNotReported: "Reset time not reported",
    resetTimeNotReportedPeriod: "Reset time not reported.",
    resettingNow: "Resetting now",
    resetsInMin: "Resets in {minutes} min",
    resetsInHr: "Resets in {hours} hr",
    resetsInHrMin: "Resets in {hours} hr {minutes} min",
    resetsAt: "Resets {time}",
    now: "now",
    usageNotReported: "Usage not reported.",
    notInstalled: "Not installed on this machine.",
    loading: "Loading usage…",
    noSources: "No usage sources available.",
    loadFailed: "Couldn’t load usage.",
    refreshFailed: "Couldn’t refresh. Showing last update.",
    unavailable: "Usage unavailable.",
    resetSinceUpdate: "Limits have reset since the last update.",
    noLimits: "No usage limits reported for this plan.",
    refreshErrorShowingLast: "{error} Showing last update.",
    noAccountsReport:
      "No accounts report usage yet. Configure accounts in the source plugin’s settings.",
    noProvidersReport: "No providers report usage limits on this machine.",
    offlineShowingLast: "{machine} is offline. Showing last update.",
    offlineWillRefresh:
      "{machine} is offline. Usage will refresh when it reconnects.",
  },
  ...localeCatalogs,
});
