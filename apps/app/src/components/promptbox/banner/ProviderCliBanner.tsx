import { composerActionsI18n } from "@/lib/i18n/composer-actions";
import { Button } from "@bb/shared-ui/button";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { ProviderRequirementBanner } from "./ProviderRequirementBanner";

interface ProviderCliBannerProps {
  displayName: string;
  installed: boolean;
  currentVersion: string | null;
  minimumSupportedVersion: string | null;
  canRunAction: boolean;
  actionRunning: boolean;
  onAction: () => void;
}

function versionRequirementCopy(
  currentVersion: string | null,
  minimumSupportedVersion: string | null,
  translateComposerActions: typeof composerActionsI18n.t,
): string {
  if (currentVersion !== null && minimumSupportedVersion !== null) {
    return translateComposerActions("minimum", {
      current: currentVersion,
      min: minimumSupportedVersion,
    });
  }
  if (currentVersion !== null) {
    return translateComposerActions("newer", { current: currentVersion });
  }
  if (minimumSupportedVersion !== null) {
    return translateComposerActions("requires", {
      min: minimumSupportedVersion,
    });
  }
  return translateComposerActions("update");
}

export function providerCliBlockedReason(
  {
    displayName,
    installed,
  }: {
    displayName: string;
    installed: boolean;
  },
  translateComposerActions = composerActionsI18n.t,
): string {
  return translateComposerActions(installed ? "updateCli" : "installCli", {
    name: displayName,
  });
}

export function ProviderCliBanner({
  displayName,
  installed,
  currentVersion,
  minimumSupportedVersion,
  canRunAction,
  actionRunning,
  onAction,
}: ProviderCliBannerProps) {
  const { t: translateComposerActions } = composerActionsI18n.useTranslate();
  const blockedReason = providerCliBlockedReason(
    { displayName, installed },
    translateComposerActions,
  );
  return (
    <ProviderRequirementBanner
      title={
        installed
          ? `${displayName} update required`
          : `${displayName} not installed`
      }
      description={
        installed ? (
          <>
            {blockedReason}{" "}
            {versionRequirementCopy(
              currentVersion,
              minimumSupportedVersion,
              translateComposerActions,
            )}
          </>
        ) : (
          blockedReason
        )
      }
      action={
        canRunAction ? (
          <Button
            type="button"
            size="sm"
            className="h-8 shrink-0 px-3"
            disabled={actionRunning}
            onClick={onAction}
          >
            {actionRunning ? (
              <>
                <ActivityMotion motion="spin" icon="Spinner" />
                {installed ? "Updating…" : "Installing…"}
              </>
            ) : (
              `${installed ? "Update" : "Install"} ${displayName}`
            )}
          </Button>
        ) : null
      }
    />
  );
}
