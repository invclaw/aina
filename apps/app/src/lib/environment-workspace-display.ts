import { machineRemovalLabels } from "./machine-removal-display";
import { DEFAULT_LOCALE, type Host } from "@bb/domain";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import type {
  EnvironmentDisplayInfo,
  EnvironmentDisplayProviderLookup,
} from "@bb/core-ui";
import { resolveEnvironmentDisplayProvider } from "@bb/core-ui";
import type { SystemEnvironmentProvider } from "@bb/server-contract";
import type { IconName } from "@bb/shared-ui/icon";
import { pluginIconName } from "@/components/plugin/PluginIcon";
import { persistentHostIconName } from "@/lib/host-display";
import type { MachineIconInput } from "@bb/domain/machine-icon";
import type { MachineLabelHost } from "@/components/machines/MachineLabel";
import type { MachineProviderPresentation } from "@/components/plugin/MachineProviderIcon";

export type EnvironmentWorkspaceDisplayProviderLookup =
  | { status: "loading" }
  | {
      status: "loaded";
      provider: SystemEnvironmentProvider | null;
      environmentProviderId: string | null;
    };

export type EnvironmentSummaryChromeHost = MachineLabelHost;

export const UNNAMED_ENVIRONMENT_LABEL = "Environment";
export const REUSE_ENVIRONMENT_ICON_NAME: IconName = "Folder02";

export function isHostAmbiguous(
  hasMultipleMachines: boolean,
  hostType: Host["type"] | null,
): boolean {
  return hasMultipleMachines || hostType !== "persistent";
}

interface EnvironmentWorkspaceLabelArgs {
  display: EnvironmentDisplayInfo;
  providerLookup: EnvironmentWorkspaceDisplayProviderLookup;
}

interface EnvironmentWorkspaceSummaryDisplayArgs extends EnvironmentWorkspaceLabelArgs {
  machine: MachineIconInput | null;
  hostType: Host["type"] | null;
  hasMultipleMachines: boolean;
  hostName: string | null;
}

interface EnvironmentWorkspaceSummaryDisplay {
  label: string;
  compactLabel: string;
  icon: IconName;
  providerName: string | null;
}

interface EnvironmentWorkspaceLabelWithLocalityArgs extends EnvironmentWorkspaceLabelArgs {
  locality: "local" | "remote";
}

interface EnvironmentWorkspaceInfoDisplayArgs extends EnvironmentWorkspaceLabelWithLocalityArgs {
  hostName: string | null;
  machine: MachineIconInput | null;
}

interface EnvironmentWorkspaceInfoDisplay {
  label: string;
  icon: IconName;
  machineName: string | null;
}

export function findEnvironmentDisplayProvider(
  providers: readonly SystemEnvironmentProvider[] | undefined,
  environmentProviderId: string | null,
): EnvironmentWorkspaceDisplayProviderLookup {
  if (environmentProviderId === null) {
    return { status: "loaded", provider: null, environmentProviderId: null };
  }
  if (providers === undefined) {
    return { status: "loading" };
  }
  return {
    status: "loaded",
    environmentProviderId,
    provider:
      providers.find((candidate) => candidate.id === environmentProviderId) ??
      null,
  };
}

const envDisplayI18n = createAppI18n("lib-environment-workspace-display", {
  en: {
    projectCheckoutName: "Project checkout",
    projectCheckoutDesc: "Work in a project checkout on this machine.",
    gitWorktreeName: "Worktree",
    gitWorktreeDesc: "Create an isolated Git worktree for your changes.",
    personalWorkspaceName: "Personal folder",
    personalWorkspaceDesc: "Create a personal directory without a project.",
    notInstalled: "{id} (not installed)",
    provisioning: "Provisioning",
    machineRemoved: "Unavailable — machine removed",
    envUnavailable: "Environment unavailable",
    remote: "Remote",
    local: "Local",
  },
});

export function localizeSystemEnvironmentProviderName(
  provider: Pick<SystemEnvironmentProvider, "id" | "displayName">,
  locale: string = getAppI18nLocale(),
): string {
  if (locale === DEFAULT_LOCALE) return provider.displayName;
  if (provider.id === "project-checkout") {
    return envDisplayI18n.translate(locale, "projectCheckoutName");
  }
  if (provider.id === "git-worktree") {
    return envDisplayI18n.translate(locale, "gitWorktreeName");
  }
  if (provider.id === "personal-workspace") {
    return envDisplayI18n.translate(locale, "personalWorkspaceName");
  }
  return provider.displayName;
}

export function localizeSystemEnvironmentProviderDescription(
  provider: Pick<SystemEnvironmentProvider, "id" | "description">,
  locale: string = getAppI18nLocale(),
): string | undefined {
  if (locale === DEFAULT_LOCALE) return provider.description ?? undefined;
  if (provider.id === "project-checkout") {
    return envDisplayI18n.translate(locale, "projectCheckoutDesc");
  }
  if (provider.id === "git-worktree") {
    return envDisplayI18n.translate(locale, "gitWorktreeDesc");
  }
  if (provider.id === "personal-workspace") {
    return envDisplayI18n.translate(locale, "personalWorkspaceDesc");
  }
  return provider.description ?? undefined;
}

export function formatLocalizedEnvironmentDisplayLabel(
  environment: {
    label: string;
    environmentProviderId?: string | null;
  },
  locale: string = getAppI18nLocale(),
): string {
  if (locale === DEFAULT_LOCALE) return environment.label;
  if (
    environment.label === "Project checkout" ||
    (environment.environmentProviderId === "project-checkout" &&
      environment.label === "Project checkout")
  ) {
    return envDisplayI18n.translate(locale, "projectCheckoutName");
  }
  if (environment.label === "Worktree") {
    return envDisplayI18n.translate(locale, "gitWorktreeName");
  }
  if (environment.label === "Personal folder") {
    return envDisplayI18n.translate(locale, "personalWorkspaceName");
  }
  if (environment.label === "Provisioning") {
    return envDisplayI18n.translate(locale, "provisioning");
  }
  if (environment.label === "Environment unavailable") {
    return envDisplayI18n.translate(locale, "envUnavailable");
  }
  return environment.label;
}

export function getEnvironmentProviderDisplayName(
  providerLookup: EnvironmentWorkspaceDisplayProviderLookup,
  locale: string = getAppI18nLocale(),
): string | null {
  if (providerLookup.status === "loading") return null;
  if (providerLookup.provider !== null) {
    return localizeSystemEnvironmentProviderName(
      providerLookup.provider,
      locale,
    );
  }
  return providerLookup.environmentProviderId === null
    ? null
    : envDisplayI18n.translate(locale, "notInstalled", {
        id: providerLookup.environmentProviderId,
      });
}

function getEnvironmentWorkspaceLabel({
  display,
  providerLookup,
  locality,
}: EnvironmentWorkspaceLabelWithLocalityArgs): string {
  const locale = getAppI18nLocale();
  if (display.lifecycle === "provisioning") {
    return envDisplayI18n.translate(locale, "provisioning");
  }
  if (display.lifecycle === "removed") {
    return envDisplayI18n.translate(locale, "machineRemoved");
  }
  if (
    display.lifecycle === "removing" ||
    display.lifecycle === "cleanup-failed"
  )
    return machineRemovalLabels[display.lifecycle];
  if (display.lifecycle === "destroyed") {
    return envDisplayI18n.translate(locale, "envUnavailable");
  }
  return (
    getEnvironmentProviderDisplayName(providerLookup, locale) ??
    (locality === "remote"
      ? envDisplayI18n.translate(locale, "remote")
      : envDisplayI18n.translate(locale, "local"))
  );
}

export function getEnvironmentWorkspaceSummaryDisplay({
  display,
  providerLookup,
  machine,
  hasMultipleMachines,
  hostType,
  hostName,
}: EnvironmentWorkspaceSummaryDisplayArgs): EnvironmentWorkspaceSummaryDisplay | null {
  if (display.lifecycle === "provisioning") {
    const label = envDisplayI18n.translate(getAppI18nLocale(), "provisioning");
    return {
      label,
      compactLabel: label,
      icon: "Loading",
      providerName: null,
    };
  }
  if (
    display.lifecycle === "destroyed" ||
    display.lifecycle === "removed" ||
    display.lifecycle === "removing" ||
    display.lifecycle === "cleanup-failed"
  ) {
    const label = getEnvironmentWorkspaceLabel({
      display,
      providerLookup,
      locality: "remote",
    });
    return {
      label,
      compactLabel: label,
      icon: getEnvironmentLabelIconName(providerLookup, machine),
      providerName: getEnvironmentProviderDisplayName(providerLookup),
    };
  }
  if (providerLookup.status === "loading") {
    return null;
  }
  if (isHostAmbiguous(hasMultipleMachines, hostType) && hostName !== null) {
    return {
      label: hostName,
      compactLabel: hostName,
      icon: getEnvironmentLabelIconName(providerLookup, machine),
      providerName: getEnvironmentProviderDisplayName(providerLookup),
    };
  }
  const providerDisplayName = getEnvironmentProviderDisplayName(providerLookup);
  return providerDisplayName === null
    ? null
    : {
        label: providerDisplayName,
        compactLabel: providerDisplayName,
        icon: getEnvironmentLabelIconName(providerLookup, machine),
        providerName: getEnvironmentProviderDisplayName(providerLookup),
      };
}

export function getEnvironmentWorkspaceInfoDisplay({
  display,
  providerLookup,
  machine,
  hostName,
  locality,
}: EnvironmentWorkspaceInfoDisplayArgs): EnvironmentWorkspaceInfoDisplay {
  return {
    label: getEnvironmentWorkspaceLabel({
      display,
      providerLookup,
      locality,
    }),
    icon: getEnvironmentLabelIconName(providerLookup, machine),
    machineName: hostName,
  };
}

export function getEnvironmentDisplayIconName(
  providerLookup: EnvironmentDisplayProviderLookup,
): IconName | null {
  const provider = resolveEnvironmentDisplayProvider(providerLookup);
  return provider === null ? null : pluginIconName(provider.icon);
}

export function getEnvironmentLabelIconName(
  providerLookup: EnvironmentDisplayProviderLookup,
  machine: MachineIconInput | null,
): IconName {
  return (
    getEnvironmentDisplayIconName(providerLookup) ??
    persistentHostIconName(machine)
  );
}

interface EnvironmentSummaryChromeArgs extends EnvironmentWorkspaceLabelArgs {
  hasMultipleMachines: boolean;
  host: EnvironmentSummaryChromeHost | null;
  machineProviders: readonly MachineProviderPresentation[] | undefined;
}

export interface EnvironmentSummaryChrome {
  environmentLabel: string | undefined;
  environmentCompactLabel: string | undefined;
  environmentIcon: IconName | undefined;
  environmentProviderName: string | undefined;
  environmentHost: EnvironmentSummaryChromeHost | undefined;
  environmentMachineProvider: MachineProviderPresentation | undefined;
}

export function getEnvironmentSummaryChrome({
  display,
  providerLookup,
  hasMultipleMachines,
  host,
  machineProviders,
}: EnvironmentSummaryChromeArgs): EnvironmentSummaryChrome {
  const summary = getEnvironmentWorkspaceSummaryDisplay({
    display,
    providerLookup,
    hasMultipleMachines,
    hostName: host?.name ?? null,
    hostType: host?.type ?? null,
    machine: host,
  });
  const summaryHost =
    host !== null && summary?.label === host.name ? host : undefined;
  return {
    environmentLabel: summary?.label,
    environmentCompactLabel: summary?.compactLabel,
    environmentIcon: summary?.icon,
    environmentProviderName: summary?.providerName ?? undefined,
    environmentHost: summaryHost,
    environmentMachineProvider: machineProviders?.find(
      (provider) => provider.id === summaryHost?.machineProviderId,
    ),
  };
}
