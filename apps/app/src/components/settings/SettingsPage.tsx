import type { ReactNode } from "react";
import { PageHeaderActions } from "@/components/layout/page-header-actions";
import { getPluginsInstalledDescription } from "@/components/plugin/plugins-collection-copy";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import {
  settingsI18n,
  type SettingsMessages,
} from "@/lib/i18n/settings-messages";
import type { TranslateFn } from "@/lib/i18n/create-namespace";
import type { SupportedLocale } from "@bb/domain";
import type { SettingsSectionId } from "./settings-sections";

function getSettingsPageDescription(
  id: SettingsSectionId,
  locale: SupportedLocale,
  t: TranslateFn<SettingsMessages>,
): string | null {
  switch (id) {
    case "ai-services":
      return t("pageDesc.aiServices");
    case "devices":
      return t("pageDesc.devices");
    case "plugins":
      return getPluginsInstalledDescription(locale);
    default:
      return null;
  }
}

interface SettingsPageProps {
  action?: ReactNode;
  children: ReactNode;
  section: SettingsSectionId;
}

export function SettingsPage({ action, children, section }: SettingsPageProps) {
  const { locale, t } = useNamespaceI18n(settingsI18n);
  const description = getSettingsPageDescription(section, locale, t);
  return (
    <div className="space-y-6">
      {action === undefined ? null : (
        <PageHeaderActions>{action}</PageHeaderActions>
      )}
      {description === null ? null : (
        <p className="text-sm leading-5 text-muted-foreground">{description}</p>
      )}
      <div className="space-y-8">{children}</div>
    </div>
  );
}

export function settingsPageOwnsHeader(section: SettingsSectionId): boolean {
  return section === "projects" || section === "machines";
}
