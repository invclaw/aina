import type { RefObject } from "react";
import type { ExperimentalSidebarNavigationPlacement } from "@get-bb/plugin-sdk";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { PopoverContent } from "@bb/shared-ui/popover";
import { defineSplit } from "@/lib/define-split";

const sidebarNavigationCustomizePopoverI18n = createAppI18n(
  "sidebar-navigation-customize-popover",
  {
    en: { customizeNavigation: "Customize navigation" },
  },
);

const CUSTOMIZE_SIDE_OFFSET = 12;

const SidebarNavigationCustomize = defineSplit<{
  title: string;
  placement: ExperimentalSidebarNavigationPlacement;
  onClose: (restoreFocus: boolean) => void;
}>({
  id: "sidebar-navigation-customize",
  load: () =>
    import("./SidebarNavigationCustomize").then(
      (module) => module.SidebarNavigationCustomize,
    ),
  loading: () => null,
  tier: "preload",
});

export function SidebarNavigationCustomizePopoverContent({
  testId,
  placement,
  focusReturnRef,
  onClose,
}: {
  testId: string;
  placement: ExperimentalSidebarNavigationPlacement;
  focusReturnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { t } = sidebarNavigationCustomizePopoverI18n.useTranslate();
  const title = t("customizeNavigation");
  return (
    <PopoverContent
      side="right"
      align="start"
      sideOffset={CUSTOMIZE_SIDE_OFFSET}
      aria-label={title}
      mobileTitle={title}
      data-testid={testId}
      className="flex max-h-(--radix-popover-content-available-height) flex-col p-2 md:w-64"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        focusReturnRef.current?.focus();
      }}
    >
      <SidebarNavigationCustomize
        title={title}
        placement={placement}
        onClose={onClose}
      />
    </PopoverContent>
  );
}
