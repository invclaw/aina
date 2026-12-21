import { useMemo } from "react";
import { DEFAULT_LOCALE, type PermissionMode } from "@bb/domain";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { LIST_HOVER_TRANSITION } from "@bb/shared-ui/motion";
import { cn } from "@bb/shared-ui/lib/utils";
import { OptionPicker, type PickerOption } from "@bb/shared-ui/option-picker";

type PermissionModeOption = PickerOption<PermissionMode>;

const permissionPickerI18n = createAppI18n(
  "components-pickers-permission-mode-picker",
  {
    en: {
      pickerLabel: "Permission mode",
      acceptEditsLabel: "Accept Edits",
      acceptEditsCompact: "Edits",
      acceptEditsDesc:
        "Applies edits inside the thread's folders automatically. Anything beyond them asks you first.",
      autoLabel: "Approve for me",
      autoCompact: "Auto",
      autoDesc:
        "Same folder sandbox, with requests reviewed automatically. High-risk actions can still come back to you.",
      fullLabel: "Full Access",
      fullCompact: "Full",
      fullDesc:
        "No sandbox and no approvals — the agent can run anything on your machine.",
      planModeLabel: "Plan Mode",
      planModeCompact: "Plan",
      aboveMachineLimit:
        "Above the selected machine's permission limit. Change it in Settings → Machines.",
    },
  },
);

function getPermissionModeCompactLabel(
  value: PermissionMode,
  locale: string,
): string {
  switch (value) {
    case "full":
      return permissionPickerI18n.translate(locale, "fullCompact");
    case "accept-edits":
      return permissionPickerI18n.translate(locale, "acceptEditsCompact");
    case "auto":
      return permissionPickerI18n.translate(locale, "autoCompact");
  }
}

function localizePermissionModeOptions(
  options: readonly PermissionModeOption[],
  locale: string,
): PermissionModeOption[] {
  if (locale === DEFAULT_LOCALE) {
    return options.map((option) => ({
      ...option,
      compactLabel:
        option.compactLabel ??
        getPermissionModeCompactLabel(option.value, locale),
    }));
  }
  return options.map((option) => {
    const labelKey =
      option.value === "accept-edits"
        ? "acceptEditsLabel"
        : option.value === "auto"
          ? "autoLabel"
          : "fullLabel";
    const descKey =
      option.value === "accept-edits"
        ? "acceptEditsDesc"
        : option.value === "auto"
          ? "autoDesc"
          : "fullDesc";
    const disabledReason =
      option.disabledReason ===
      permissionPickerI18n.catalog.en.aboveMachineLimit
        ? permissionPickerI18n.translate(locale, "aboveMachineLimit")
        : option.disabledReason;
    return {
      ...option,
      label: permissionPickerI18n.translate(locale, labelKey),
      compactLabel: getPermissionModeCompactLabel(option.value, locale),
      description: permissionPickerI18n.translate(locale, descKey),
      ...(disabledReason !== undefined ? { disabledReason } : {}),
    };
  });
}

export interface PermissionModePickerProps {
  value?: PermissionMode;
  options: readonly PickerOption<PermissionMode>[];
  onChange: (value: PermissionMode) => void;
  supported: boolean;
  className?: string;
  muted?: boolean;
  defaultOpen?: boolean;
  modal?: boolean;
  align?: "start" | "center" | "end";
  displayOverride?: {
    label: string;
    compactLabel?: string;
    description?: string;
    title?: string;
  };
  disabled?: boolean;
  showChevronWhenDisabled?: boolean;
  showWhenSingleOption?: boolean;
}

export function PermissionModePicker({
  value,
  options,
  onChange,
  supported,
  className,
  muted = true,
  defaultOpen,
  modal,
  align = "end",
  displayOverride,
  disabled,
  showChevronWhenDisabled,
  showWhenSingleOption = false,
}: PermissionModePickerProps) {
  const { locale, t } = permissionPickerI18n.useTranslate();
  const compactOptions = useMemo(
    () => localizePermissionModeOptions(options, locale),
    [locale, options],
  );
  const localizedOverride = useMemo(() => {
    if (!displayOverride || locale === DEFAULT_LOCALE) return displayOverride;
    if (displayOverride.label === "Plan Mode") {
      return {
        ...displayOverride,
        label: t("planModeLabel"),
        compactLabel: t("planModeCompact"),
      };
    }
    return displayOverride;
  }, [displayOverride, locale, t]);
  if (
    !supported ||
    value === undefined ||
    (!showWhenSingleOption && options.length <= 1)
  ) {
    return null;
  }
  return (
    <OptionPicker
      label={t("pickerLabel")}
      value={value}
      options={compactOptions}
      onChange={onChange}
      className={cn(LIST_HOVER_TRANSITION, className)}
      caretClassName="text-subtle-foreground/75"
      contentClassName="max-w-72"
      muted={muted}
      defaultOpen={defaultOpen}
      modal={modal}
      align={align}
      displayOverride={localizedOverride}
      disabled={disabled || options.length <= 1}
      showChevronWhenDisabled={showChevronWhenDisabled}
    />
  );
}
