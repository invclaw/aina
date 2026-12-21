import { Button } from "@bb/shared-ui/button";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { CHROME_SECTION_LABEL_CLASS } from "@bb/shared-ui/chrome-style-tokens";

const footerCustomizeHeaderI18n = createAppI18n(
  "components-sidebar-sidebar-footer-customize-header",
  {
    en: {
      customizeFooter: "Customize footer",
      done: "Done",
    },
  },
);

export function SidebarFooterCustomizeHeader({
  onDone,
  autoFocus = false,
}: {
  onDone: () => void;
  autoFocus?: boolean;
}) {
  const { t } = footerCustomizeHeaderI18n.useTranslate();
  return (
    <div className="flex items-center gap-1 px-1 pb-1">
      <div
        className={cn("min-w-0 flex-1 px-2 py-1", CHROME_SECTION_LABEL_CLASS)}
      >
        {t("customizeFooter")}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-6 shrink-0 px-2 text-xs text-sidebar-foreground ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2"
        onClick={onDone}
        autoFocus={autoFocus}
      >
        {t("done")}
      </Button>
    </div>
  );
}
