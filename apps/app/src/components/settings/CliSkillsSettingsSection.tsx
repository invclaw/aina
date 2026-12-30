import { useMemo, useState } from "react";
import type { Host } from "@bb/domain";
import type {
  CliSkillMachineStatus,
  SystemCliSkillsStatusResponse,
  SystemInstallCliSkillsResponse,
} from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import {
  SettingsSection,
  SettingsWithControl,
} from "@bb/shared-ui/settings-section";
import { appToast } from "@/components/ui/app-toast";
import { InstallCliSkillsDialog } from "@/components/settings/InstallCliSkillsDialog";
import { useInstallCliSkills } from "@/hooks/mutations/settings-page-mutations";
import { selectHosts, useHosts } from "@/hooks/queries/host-queries";
import { useCliSkillsStatus } from "@/hooks/queries/system-settings-queries";

const CLI_SKILLS_SETTING_LABEL = "bb CLI skills";

interface CliSkillsSettingsSectionContentProps {
  hasConnectedMachine: boolean;
  onOpenPicker: () => void;
  pending: boolean;
  statusBadge: string | null;
}

const cliSkillsI18n = createAppI18n(
  "components-settings-cli-skills-settings-section",
  {
    en: {
      sectionTitle: "Skills",
      label: "bb CLI skills",
      connectedDesc:
        "Install them into ~/.agents/skills and ~/.claude/skills so agents outside aina can use the bb CLI.",
      disconnectedDesc:
        "Connect a machine to install them into ~/.agents/skills and ~/.claude/skills.",
      installed: "Installed",
      installedOnMany: "Installed on {count} machines",
      installedOnSome: "Installed on {installed} of {total} machines",
      outOfDate: "Out of date",
      notInstalled: "Not installed",
      install: "Install",
      installing: "Installing…",
      installAria: "Install {label}",
      installedToast: "Installed the bb CLI skills on {hosts}",
    },
  },
);

export function summarizeMachineStatuses(
  statuses: readonly CliSkillMachineStatus[],
  locale: string = getAppI18nLocale(),
): string | null {
  const known = statuses.filter((status) => status !== "unknown");
  if (known.length === 0) return null;
  const installed = known.filter((status) => status === "installed").length;
  if (installed === known.length) {
    return known.length > 1
      ? cliSkillsI18n.translate(locale, "installedOnMany", {
          count: known.length,
        })
      : cliSkillsI18n.translate(locale, "installed");
  }
  if (installed > 0) {
    return cliSkillsI18n.translate(locale, "installedOnSome", {
      installed,
      total: known.length,
    });
  }
  return known.some((status) => status === "outdated")
    ? cliSkillsI18n.translate(locale, "outOfDate")
    : cliSkillsI18n.translate(locale, "notInstalled");
}

export function CliSkillsSettingsSectionContent({
  hasConnectedMachine,
  onOpenPicker,
  pending,
  statusBadge,
}: CliSkillsSettingsSectionContentProps) {
  const { t } = cliSkillsI18n.useTranslate();
  const localizedLabel = t("label");
  return (
    <SettingsSection anchor="Skills" title={t("sectionTitle")}>
      <SettingsWithControl
        anchor={CLI_SKILLS_SETTING_LABEL}
        controlPlacement="trailing"
        label={localizedLabel}
        {...(statusBadge === null ? {} : { labelBadge: statusBadge })}
        description={
          hasConnectedMachine ? t("connectedDesc") : t("disconnectedDesc")
        }
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasConnectedMachine || pending}
          onClick={onOpenPicker}
          aria-label={t("installAria", { label: localizedLabel })}
        >
          {pending ? t("installing") : t("install")}
        </Button>
      </SettingsWithControl>
    </SettingsSection>
  );
}

function reportInstallResults(
  result: SystemInstallCliSkillsResponse,
  locale: string,
): void {
  const installed = result.results.filter((entry) => entry.ok);
  const failed = result.results.filter((entry) => !entry.ok);
  if (installed.length > 0) {
    appToast.success(
      cliSkillsI18n.translate(locale, "installedToast", {
        hosts: installed.map((entry) => entry.hostName).join(", "),
      }),
    );
  }
  for (const entry of failed) {
    appToast.error(`${entry.hostName}: ${entry.errorMessage}`);
  }
}

function statusByHostId(
  status: SystemCliSkillsStatusResponse | undefined,
): ReadonlyMap<string, CliSkillMachineStatus> {
  return new Map(
    (status?.machines ?? []).map((machine) => [machine.hostId, machine.status]),
  );
}

export function CliSkillsSettingsSection() {
  const { locale } = cliSkillsI18n.useTranslate();
  const hostsQuery = useHosts();
  const statusQuery = useCliSkillsStatus();
  const installCliSkills = useInstallCliSkills();
  const [pickerOpen, setPickerOpen] = useState(false);
  const hosts: readonly Host[] = useMemo(
    () => selectHosts(hostsQuery.data, "persistent"),
    [hostsQuery.data],
  );
  const statuses = statusByHostId(statusQuery.data);

  return (
    <>
      <CliSkillsSettingsSectionContent
        hasConnectedMachine={hosts.some((host) => host.status === "connected")}
        pending={installCliSkills.isPending}
        statusBadge={summarizeMachineStatuses([...statuses.values()], locale)}
        onOpenPicker={() => setPickerOpen(true)}
      />
      <InstallCliSkillsDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        hosts={hosts}
        statusByHostId={statuses}
        pending={installCliSkills.isPending}
        onCancel={() => setPickerOpen(false)}
        onInstall={(hostIds) =>
          installCliSkills.mutate(
            { hostIds },
            {
              onSuccess: (result) => {
                setPickerOpen(false);
                reportInstallResults(result, locale);
                void statusQuery.refetch();
              },
            },
          )
        }
      />
    </>
  );
}
