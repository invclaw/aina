import type { SystemCliCommandStatus } from "@bb/server-contract";
import { Button } from "@bb/shared-ui/button";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import {
  SettingsSection,
  SettingsWithControl,
} from "@bb/shared-ui/settings-section";
import { useChangeCliCommand } from "@/hooks/mutations/settings-page-mutations";
import { useCliCommandStatus } from "@/hooks/queries/system-settings-queries";

const CLI_COMMAND_SETTING_LABEL = "bb CLI";

interface CliCommandSettingsSectionContentProps {
  onChange: (change: "install" | "remove") => void;
  pending: boolean;
  status: SystemCliCommandStatus;
}

const cliCommandI18n = createAppI18n(
  "components-settings-cli-command-settings-section",
  {
    en: {
      sectionTitle: "Command line",
      installedBadge: "Installed",
      install: "Install",
      remove: "Remove",
      installAria: "Install {label}",
      removeAria: "Remove {label}",
      installedOnPath:
        "Installed at {path}. You can control aina from any terminal, and so can agents outside aina, such as Claude Code or Codex.",
      installedNotOnPath:
        "Installed at {path}, but its folder is not on your PATH. Add the folder to your PATH to use bb outside bb.",
      notInstalled:
        "Install the bb CLI for use outside aina. You can control aina from any terminal, and so can agents outside aina, such as Claude Code or Codex. Threads in aina already have it.",
      shadowedNpm: "Already installed for use outside aina at {path}, by npm.",
      shadowedMachine:
        "The aina machine on this computer added a bb at {path} that can run an older aina. Install replaces it with this one.",
      shadowedOther:
        "Another bb at {path} comes first on your PATH. Remove it to install this one.",
    },
  },
);

export function describeCliCommandStatus(
  status: SystemCliCommandStatus,
  locale: string = getAppI18nLocale(),
): string {
  if (status.installedPath !== null) {
    return status.onPath
      ? cliCommandI18n.translate(locale, "installedOnPath", {
          path: status.installedPath,
        })
      : cliCommandI18n.translate(locale, "installedNotOnPath", {
          path: status.installedPath,
        });
  }
  if (status.shadowedBy === null) {
    return cliCommandI18n.translate(locale, "notInstalled");
  }
  if (status.shadowedBy.source === "npm") {
    return cliCommandI18n.translate(locale, "shadowedNpm", {
      path: status.shadowedBy.path,
    });
  }
  if (status.shadowedBy.source === "machine") {
    return cliCommandI18n.translate(locale, "shadowedMachine", {
      path: status.shadowedBy.path,
    });
  }
  return cliCommandI18n.translate(locale, "shadowedOther", {
    path: status.shadowedBy.path,
  });
}

export function CliCommandSettingsSectionContent({
  onChange,
  pending,
  status,
}: CliCommandSettingsSectionContentProps) {
  const { locale, t } = cliCommandI18n.useTranslate();
  const installed = status.installedPath !== null;
  return (
    <SettingsSection anchor="Command line" title={t("sectionTitle")}>
      <SettingsWithControl
        anchor={CLI_COMMAND_SETTING_LABEL}
        controlPlacement="trailing"
        label={CLI_COMMAND_SETTING_LABEL}
        {...(installed ? { labelBadge: t("installedBadge") } : {})}
        description={describeCliCommandStatus(status, locale)}
      >
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={
            pending ||
            (!installed &&
              status.shadowedBy !== null &&
              status.shadowedBy.source !== "machine")
          }
          onClick={() => onChange(installed ? "remove" : "install")}
          aria-label={t(installed ? "removeAria" : "installAria", {
            label: CLI_COMMAND_SETTING_LABEL,
          })}
        >
          {installed ? t("remove") : t("install")}
        </Button>
      </SettingsWithControl>
    </SettingsSection>
  );
}

export function CliCommandSettingsSection() {
  const statusQuery = useCliCommandStatus();
  const changeCliCommand = useChangeCliCommand();
  const status = statusQuery.data;
  if (status === undefined || !status.supported) {
    return null;
  }

  return (
    <CliCommandSettingsSectionContent
      status={status}
      pending={changeCliCommand.isPending || statusQuery.isRefetching}
      onChange={(change) =>
        changeCliCommand.mutate(change, {
          onSettled: () => {
            void statusQuery.refetch();
          },
        })
      }
    />
  );
}
