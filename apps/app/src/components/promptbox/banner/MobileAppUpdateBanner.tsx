import { updateActionsI18n } from "@/lib/i18n/update-actions";
import { Button } from "@bb/shared-ui/button";
import { type MobileAppInstall } from "@/lib/native-shell/mobile-app-update";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { ProviderRequirementBanner } from "./ProviderRequirementBanner";

export function MobileAppUpdateBanner({
  install,
}: {
  install: MobileAppInstall;
}) {
  const { t: translateUpdateActions } = updateActionsI18n.useTranslate();
  return (
    <ProviderRequirementBanner
      title="Update the bb app"
      description={`${translateUpdateActions("mobileReason")} ${translateUpdateActions("mobileBenefit")}`}
      action={
        <Button
          type="button"
          size="sm"
          className="h-8 shrink-0 px-3"
          onClick={() => openUrlInExternalBrowser(install.downloadUrl)}
        >
          Get the latest app
        </Button>
      }
    />
  );
}
