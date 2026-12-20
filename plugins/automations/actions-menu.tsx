import { ResourceOverflowMenu } from "@/components/ui/resource-list";
import { automationsI18n } from "./i18n.js";

export function AutomationActionsMenu({
  name,
  pending,
  runDisabledReason,
  onRunNow,
  onDelete,
}: {
  name: string;
  pending: boolean;
  runDisabledReason?: string;
  onRunNow: () => void;
  onDelete: () => void;
}) {
  const { t } = automationsI18n.useI18n();
  return (
    <ResourceOverflowMenu
      label={t("actionsAria", { name })}
      disabled={pending}
      items={[
        {
          label: t("runNow"),
          icon: "Play",
          disabled: runDisabledReason !== undefined,
          disabledReason: runDisabledReason,
          onSelect: onRunNow,
        },
        { kind: "separator" },
        {
          label: t("delete"),
          icon: "Trash2",
          tone: "destructive",
          onSelect: onDelete,
        },
      ]}
    />
  );
}
