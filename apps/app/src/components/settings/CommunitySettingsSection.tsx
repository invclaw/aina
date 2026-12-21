import { Button } from "@bb/shared-ui/button";
import { Icon, type IconName } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  SettingsSection,
  SettingsWithControl,
} from "@bb/shared-ui/settings-section";
import { BUG_REPORT_NEW_ISSUE_URL } from "@/lib/bug-report-url";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import { settingsI18n } from "@/lib/i18n/settings-messages";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";

const DISCORD_INVITE_URL = "https://discord.gg/kvBU6tJhcJ";
const GITHUB_REPO_URL = "https://github.com/get-bb/bb";

interface CommunityLinkRowProps {
  anchor?: string;
  description: string;
  href: string;
  icon: IconName;
  iconClassName?: string;
  label: string;
  openLabel: string;
}

function CommunityLinkRow({
  anchor,
  description,
  href,
  icon,
  iconClassName,
  label,
  openLabel,
}: CommunityLinkRowProps) {
  return (
    <SettingsWithControl
      anchor={anchor}
      label={label}
      description={description}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-xs"
        aria-label={openLabel}
        onClick={() => {
          openUrlInExternalBrowser(href);
        }}
      >
        <Icon name={icon} className={cn("size-3.5 shrink-0", iconClassName)} />
        {openLabel}
        <Icon
          name="ExternalLink"
          className="size-3 shrink-0 text-muted-foreground"
        />
      </Button>
    </SettingsWithControl>
  );
}

interface CommunitySettingsSectionProps {
  onReplaySetupGuide: () => void;
  setupGuideDisabled: boolean;
}

export function CommunitySettingsSection({
  onReplaySetupGuide,
  setupGuideDisabled,
}: CommunitySettingsSectionProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  return (
    <>
      <SettingsSection anchor="Help" title={t("community.helpTitle")}>
        <div className="space-y-5">
          <SettingsWithControl
            anchor="Setup guide"
            label={t("community.setupGuideLabel")}
            description={t("community.setupGuideDescription")}
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={setupGuideDisabled}
              onClick={onReplaySetupGuide}
            >
              {t("community.showSetupGuide")}
            </Button>
          </SettingsWithControl>
          <CommunityLinkRow
            anchor="Report a bug"
            label={t("community.reportBugLabel")}
            description={t("community.reportBugDescription")}
            href={BUG_REPORT_NEW_ISSUE_URL}
            icon="Bug"
            openLabel={t("community.reportBugLabel")}
          />
        </div>
      </SettingsSection>
      <SettingsSection anchor="Community" title={t("community.communityTitle")}>
        <div className="space-y-5">
          <CommunityLinkRow
            anchor="Discord"
            label="Discord"
            description={t("community.discordDescription")}
            href={DISCORD_INVITE_URL}
            icon="DiscordLogo"
            iconClassName="text-brand-discord"
            openLabel={t("community.joinDiscord")}
          />
          <CommunityLinkRow
            anchor="GitHub"
            label="GitHub"
            description={t("community.githubDescription")}
            href={GITHUB_REPO_URL}
            icon="GithubLogo"
            openLabel={t("community.viewOnGithub")}
          />
        </div>
      </SettingsSection>
    </>
  );
}
