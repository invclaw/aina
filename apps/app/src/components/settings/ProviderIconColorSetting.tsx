import type { ProviderIconColorPreference } from "@bb/domain";
import { Button } from "@bb/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import { SettingsWithControl } from "@bb/shared-ui/settings-section";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { useAtom } from "jotai";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { providerIconColorAtom } from "@/lib/provider-icon-color-preference";
import {
  SETTINGS_DROPDOWN_CONTENT_CLASS,
  SETTINGS_DROPDOWN_TRIGGER_CLASS,
} from "./settings-dropdown";

const PROVIDER_ICON_COLOR_ANCHOR = "Provider icons";

const PROVIDER_ICON_COLOR_VALUES: readonly ProviderIconColorPreference[] = [
  "color",
  "monochrome",
];

const providerIconColorI18n = createAppI18n(
  "components-settings-provider-icon-color-setting",
  {
    en: {
      label: "Provider icons",
      description: "Show provider logos in brand colors or monochrome.",
      color: "Color",
      monochrome: "Monochrome",
    },
  },
);

export function ProviderIconColorSetting() {
  const { t } = providerIconColorI18n.useTranslate();
  const [mode, setMode] = useAtom(providerIconColorAtom);
  const label = t("label");

  return (
    <SettingsWithControl
      anchor={PROVIDER_ICON_COLOR_ANCHOR}
      label={label}
      description={t("description")}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            aria-label={label}
          >
            <span className="min-w-0 truncate">{t(mode)}</span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {PROVIDER_ICON_COLOR_VALUES.map((value) => (
            <DropdownMenuItem key={value} onSelect={() => setMode(value)}>
              {t(value)}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  mode !== value && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}
