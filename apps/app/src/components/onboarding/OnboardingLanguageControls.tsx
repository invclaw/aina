import {
  SUPPORTED_LOCALES,
  getLocaleDefinition,
  type AppLocalePreference,
} from "@bb/domain";
import { Button } from "@bb/shared-ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { getSystemResolvedLocale } from "@/hooks/useAppLocale";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import { onboardingI18n } from "@/lib/i18n/onboarding-messages";

export interface OnboardingLanguageChangeProps {
  onChangeLocalePreference?: (next: AppLocalePreference) => void;
}

export function OnboardingStep1LanguageBar({
  onChangeLocalePreference,
}: OnboardingLanguageChangeProps) {
  const { locale, preference, setPreference, t } =
    useNamespaceI18n(onboardingI18n);
  const applyChange = onChangeLocalePreference ?? setPreference;
  const activeDef = getLocaleDefinition(locale);
  const systemDef = getLocaleDefinition(getSystemResolvedLocale());
  const triggerLabel =
    preference === "system"
      ? t("language.systemOption", { language: activeDef.nativeLabel })
      : activeDef.nativeLabel;

  return (
    <div
      data-testid="onboarding-step1-language-bar"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-recessed/50 px-3 py-2.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Icon
          name="Globe"
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">
            {t("language.rowTitle")}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {t("language.rowDescription")}
          </span>
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={t("language.menuAriaLabel")}
            data-testid="onboarding-step1-language-dropdown"
            className="h-7 min-w-36 justify-between gap-1.5 bg-background px-2.5 text-xs"
          >
            <span className="truncate">{triggerLabel}</span>
            <Icon
              name="ChevronDown"
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem onSelect={() => applyChange("system")}>
            <span className="truncate">
              {t("language.systemOption", { language: systemDef.nativeLabel })}
            </span>
            <Icon
              name="Check"
              aria-hidden
              className={cn(
                "ml-auto size-3.5 shrink-0",
                preference !== "system" && "opacity-0",
              )}
            />
          </DropdownMenuItem>
          {SUPPORTED_LOCALES.map((entry) => {
            const selected = preference === entry.id;
            return (
              <DropdownMenuItem
                key={entry.id}
                onPointerEnter={() => {
                  void onboardingI18n.loadLocale(entry.id);
                }}
                onFocus={() => {
                  void onboardingI18n.loadLocale(entry.id);
                }}
                onSelect={() => applyChange(entry.id)}
              >
                <span className="truncate">{entry.nativeLabel}</span>
                <Icon
                  name="Check"
                  aria-hidden
                  className={cn(
                    "ml-auto size-3.5 shrink-0",
                    !selected && "opacity-0",
                  )}
                />
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
