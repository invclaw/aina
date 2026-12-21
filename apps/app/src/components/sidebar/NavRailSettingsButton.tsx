import { useNavigate } from "react-router-dom";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { SIDEBAR_RAIL_BUTTON_CLASS } from "@bb/shared-ui/sidebar-row-classes";
import { useAppCommandShortcut } from "@/components/commands/AppCommandProvider";

const navRailSettingsButtonI18n = createAppI18n("nav-rail-settings-button", {
  en: { settings: "Settings" },
});

export function NavRailSettingsButton({
  isSettingsActive,
  settingsRoutePath,
}: {
  isSettingsActive: boolean;
  settingsRoutePath: string;
}) {
  const { t } = navRailSettingsButtonI18n.useTranslate();
  const navigate = useNavigate();
  const settingsShortcut = useAppCommandShortcut("settings.open");
  const settingsLabel = t("settings");
  const label = settingsShortcut
    ? `${settingsLabel} (${settingsShortcut.label})`
    : settingsLabel;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-current={isSettingsActive ? "page" : undefined}
          aria-keyshortcuts={settingsShortcut?.ariaKeyshortcuts}
          className={cn(
            SIDEBAR_RAIL_BUTTON_CLASS,
            "my-1 max-md:pointer-coarse:my-0",
          )}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey) {
              window.open(settingsRoutePath, "_blank", "noopener,noreferrer");
              return;
            }
            if (!isSettingsActive) void navigate(settingsRoutePath);
          }}
        >
          <Icon name="Settings" aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}
