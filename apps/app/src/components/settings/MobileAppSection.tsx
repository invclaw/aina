import { PluginMobileSettingsSections } from "@/components/plugin/PluginSettingsSections";
import { MobilePlatformIcon } from "@bb/shared-ui/mobile-platform-icon";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { MobileServerAccess } from "./MachineAccessSettings";
import { mobileAppDownloads } from "@bb/domain";
import { buttonVariants } from "@bb/shared-ui/button";
import { SettingsSection } from "@bb/shared-ui/settings-section";
import { useMobileAppReleases } from "@/hooks/queries/system-settings-queries";
import { getNativeShell } from "@/lib/native-shell";

const mobileAppI18n = createAppI18n("components-settings-mobile-app-section", {
  en: {
    downloadsAria: "Mobile app downloads",
    iosDesc: "Available through TestFlight.",
    iosBodyPrefix: "Install",
    iosBodySuffix: ", then join the bb beta to install the app on your iPhone.",
    joinIosTestFlight: "Join iOS TestFlight",
    androidDesc: "Direct download for Android phones.",
    androidBody1:
      "Download the APK and open it on your phone to install. Allow installation from your browser if prompted.",
    androidBody2:
      "Google Play access is under review. For now, return here for updates.",
    versionLabel: "Version",
    buildFormat: "{version} (build {build})",
    updatedLabel: "Updated",
    downloadSizeLabel: "Download size",
    checkingRelease: "Checking the latest release…",
    releaseUnavailable:
      "Release details are unavailable. You can still download the APK.",
    downloadAndroidApk: "Download Android APK",
  },
});

export function MobileAppSection() {
  const { locale, t } = mobileAppI18n.useTranslate();
  const releases = useMobileAppReleases();
  const android = releases.data?.android;
  const handshake = getNativeShell()?.handshake;
  return (
    <>
      <div className="space-y-8" aria-label={t("downloadsAria")} role="group">
        <SettingsSection
          anchor="iOS"
          title={
            <span className="flex items-center gap-2">
              <MobilePlatformIcon platform="ios" />
              iOS
            </span>
          }
          description={t("iosDesc")}
          bodyClassName="space-y-4"
        >
          <p className="text-sm text-subtle-foreground">
            {t("iosBodyPrefix")}{" "}
            <a
              href="https://apps.apple.com/app/testflight/id899247664"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              TestFlight
            </a>
            {t("iosBodySuffix")}
          </p>
          <a
            href={mobileAppDownloads.ios}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {t("joinIosTestFlight")}
          </a>
        </SettingsSection>
        <SettingsSection
          anchor="Android"
          title={
            <span className="flex items-center gap-2">
              <MobilePlatformIcon platform="android" />
              Android
            </span>
          }
          description={t("androidDesc")}
          bodyClassName="space-y-4"
        >
          <p className="text-sm text-subtle-foreground">{t("androidBody1")}</p>
          <p className="text-sm text-subtle-foreground">{t("androidBody2")}</p>
          {android ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-subtle-foreground">{t("versionLabel")}</dt>
              <dd>
                {t("buildFormat", {
                  version: android.version,
                  build: android.versionCode,
                })}
              </dd>
              <dt className="text-subtle-foreground">{t("updatedLabel")}</dt>
              <dd>
                <time dateTime={android.updatedAt}>
                  {new Date(android.updatedAt).toLocaleDateString(
                    locale === "en" ? undefined : locale,
                    {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    },
                  )}
                </time>
              </dd>
              <dt className="text-subtle-foreground">
                {t("downloadSizeLabel")}
              </dt>
              <dd>{Math.ceil(android.size / 1024 / 1024)} MB</dd>
            </dl>
          ) : (
            <p className="text-sm text-subtle-foreground" role="status">
              {releases.isPending
                ? t("checkingRelease")
                : t("releaseUnavailable")}
            </p>
          )}
          <a
            href={mobileAppDownloads.android}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {t("downloadAndroidApk")}
          </a>
        </SettingsSection>
      </div>
      {!handshake && (
        <MobileServerAccess
          renderPluginSettings={(pluginId) => (
            <PluginMobileSettingsSections pluginId={pluginId} />
          )}
        />
      )}
    </>
  );
}
