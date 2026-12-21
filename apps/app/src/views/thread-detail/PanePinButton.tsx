import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { useAppCommandShortcut } from "@/components/commands/AppCommandProvider";
import { HEADER_PANE_ACTION_ICON_BUTTON_CLASS } from "@/components/layout/AppPageHeader";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import { cn } from "@bb/shared-ui/lib/utils";
import { usePaneContext } from "./PaneContext";

const panePinI18n = createAppI18n("views-thread-detail-pane-pin-button", {
  en: {
    pinPane: "Pin pane",
    unpinPane: "Unpin pane",
  },
});

export function PanePinButton({ className }: { className?: string }) {
  const { t } = panePinI18n.useTranslate();
  const { isPinned = false, onTogglePin = null } = usePaneContext();
  const shortcut = useAppCommandShortcut("pane.pin.toggle");

  if (onTogglePin === null) return null;

  const label = isPinned ? t("unpinPane") : t("pinPane");
  const accessibleLabel = shortcut ? `${label} (${shortcut.label})` : label;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-pane-pin-button=""
          data-pinned={isPinned ? "true" : undefined}
          className={cn(
            HEADER_PANE_ACTION_ICON_BUTTON_CLASS,
            isPinned
              ? "bg-state-active text-foreground hover:bg-state-active hover:text-foreground"
              : CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS,
            className,
          )}
          aria-label={accessibleLabel}
          aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
          aria-pressed={isPinned}
          onClick={onTogglePin}
        >
          <Icon name="Pin" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        <span>{label}</span>
        {shortcut ? ` (${shortcut.label})` : ""}
      </TooltipContent>
    </Tooltip>
  );
}
