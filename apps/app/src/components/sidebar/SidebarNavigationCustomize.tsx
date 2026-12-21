import { useMemo } from "react";
import type { ExperimentalSidebarNavigationPlacement } from "@get-bb/plugin-sdk";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import type { SidebarVisibilityItem } from "@bb/shared-ui/sidebar-visibility-customize";
import { SidebarVisibilityCustomize } from "./SidebarVisibilityControls";
import {
  SidebarNavigationIcon,
  useSidebarNavigationModel,
} from "./SidebarNavigationModel";

const sidebarNavigationCustomizeI18n = createAppI18n(
  "sidebar-navigation-customize",
  {
    en: { sidebarNavigation: "Sidebar navigation" },
  },
);

export function SidebarNavigationCustomize({
  title,
  placement,
  onClose,
}: {
  title: string;
  placement: ExperimentalSidebarNavigationPlacement;
  onClose: (restoreFocus: boolean) => void;
}) {
  const { t } = sidebarNavigationCustomizeI18n.useTranslate();
  const model = useSidebarNavigationModel();
  const items = useMemo<SidebarVisibilityItem[]>(
    () =>
      model.state.items
        .filter(
          (item) => placement === "list" || item.action.kind !== "new-thread",
        )
        .map((item) => ({
          id: item.id,
          title: item.label,
          icon: <SidebarNavigationIcon icon={item.icon} />,
          ...(item.isDisabled ? { disabled: true } : {}),
        })),
    [model.state.items, placement],
  );
  const { arrangement } = model;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-testid="plugin-nav-sidebar-items"
      data-sidebar-navigation-customize-mode="true"
    >
      <SidebarVisibilityCustomize
        title={title}
        listLabel={t("sidebarNavigation")}
        variant="compact"
        items={items}
        visibleIds={arrangement.visibleKeys}
        onDone={() => onClose(true)}
        onReorder={arrangement.moveAny}
        onVisibleChange={arrangement.setVisible}
      />
    </div>
  );
}
