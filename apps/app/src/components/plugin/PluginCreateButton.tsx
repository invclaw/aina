import { useMemo } from "react";
import { ResourceCreateButton } from "@bb/shared-ui/resource-list";
import { recordTelemetryEvent } from "@/components/onboarding/onboarding-telemetry";
import { getLocalizedPluginCreateTemplates, pluginsI18n } from "./plugins-i18n";

export function PluginCreateButton({
  onCreate,
  onInstallFromSource,
}: {
  onCreate: (prompt?: string) => void;
  onInstallFromSource: () => void;
}) {
  const { locale, t } = pluginsI18n.useTranslate();
  const { examples, groups } = useMemo(
    () => getLocalizedPluginCreateTemplates(locale),
    [locale],
  );
  return (
    <ResourceCreateButton
      templates={examples}
      templateGroups={groups}
      compactWhenNarrow
      label={t("newPlugin")}
      menuActions={[
        {
          label: t("installFromSource"),
          icon: "Download",
          onSelect: onInstallFromSource,
        },
      ]}
      onCreate={(prompt) => {
        recordTelemetryEvent({
          name: "plugin_creation_started",
          properties: {},
        });
        onCreate(prompt);
      }}
    />
  );
}
