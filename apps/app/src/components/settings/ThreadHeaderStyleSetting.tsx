import type { ThreadHeaderStylePreference } from "@bb/domain";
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
import { threadHeaderStyleAtom } from "@/lib/thread-header-style-preference";
import {
  SETTINGS_DROPDOWN_CONTENT_CLASS,
  SETTINGS_DROPDOWN_TRIGGER_CLASS,
} from "./settings-dropdown";

const THREAD_HEADER_STYLE_ANCHOR = "Thread header style";

const THREAD_HEADER_STYLE_VALUES: readonly ThreadHeaderStylePreference[] = [
  "floating",
  "bar",
];

const threadHeaderStyleI18n = createAppI18n(
  "components-settings-thread-header-style-setting",
  {
    en: {
      label: "Thread header style",
      description:
        "Float translucent header pills over the conversation or show the classic top bar.",
      floating: "Floating",
      bar: "Classic bar",
    },
  },
);

export function ThreadHeaderStyleSetting() {
  const { t } = threadHeaderStyleI18n.useTranslate();
  const [style, setStyle] = useAtom(threadHeaderStyleAtom);
  const label = t("label");

  return (
    <SettingsWithControl
      anchor={THREAD_HEADER_STYLE_ANCHOR}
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
            <span className="min-w-0 truncate">{t(style)}</span>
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
          {THREAD_HEADER_STYLE_VALUES.map((value) => (
            <DropdownMenuItem key={value} onSelect={() => setStyle(value)}>
              {t(value)}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  style !== value && "opacity-0",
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
