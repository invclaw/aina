import { useState, type ReactNode } from "react";
import {
  experimental_SidebarNavigationIcon as SidebarNavigationIcon,
  experimental_useSidebarNavigation,
  type ExperimentalSidebarNavigationItem,
} from "@get-bb/plugin-sdk/app";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { experimental_getLocale } from "@get-bb/plugin-sdk/app";
import { NavigationBadgeMark } from "./badges.js";
import { navigationPluginI18n } from "./i18n.js";

export type SidebarNavigationSurface = "rail" | "sidebar";

type MenuSurface = "context" | "dropdown";

function useDisablePlugin(itemId: string) {
  const { actions } = experimental_useSidebarNavigation();
  const [disablePending, setDisablePending] = useState(false);
  return {
    disablePending,
    disable: () => {
      setDisablePending(true);
      actions
        .disablePlugin(itemId)
        .catch(() => {})
        .finally(() => setDisablePending(false));
    },
  };
}

function SidebarNavigationItemMenuItems({
  item,
  surface,
  menu,
  canOpenInSplit,
}: {
  item: ExperimentalSidebarNavigationItem;
  surface: SidebarNavigationSurface;
  menu: MenuSurface;
  canOpenInSplit: boolean;
}) {
  const { t } = navigationPluginI18n.useI18n();
  const { actions } = experimental_useSidebarNavigation();
  const { disablePending, disable } = useDisablePlugin(item.id);
  const Item = menu === "context" ? ContextMenuItem : DropdownMenuItem;
  const Separator =
    menu === "context" ? ContextMenuSeparator : DropdownMenuSeparator;
  const isPluginItem = item.pluginId !== null;
  return (
    <>
      {isPluginItem ? (
        <>
          {canOpenInSplit ? (
            <Item
              onSelect={() => actions.activate(item.id, { target: "split" })}
            >
              <Icon name="Columns2" aria-hidden="true" />
              {t("openInSplit")}
            </Item>
          ) : null}
          <Item onSelect={() => actions.openDetails(item.id)}>
            <Icon name="Info" aria-hidden="true" />
            {t("viewDetails")}
          </Item>
          <Separator />
        </>
      ) : null}
      <Item onSelect={() => actions.setVisible(item.id, false)}>
        <Icon name="EyeOff" aria-hidden="true" />
        {surface === "rail" ? t("hideFromRail") : t("hideFromSidebar")}
      </Item>
      <Item onSelect={() => actions.openCustomize()}>
        <Icon name="SlidersHorizontal" aria-hidden="true" />
        {t("customizeNavigation")}
      </Item>
      {isPluginItem ? (
        <>
          <Separator />
          <Item disabled={disablePending} onSelect={disable}>
            <Icon name="Unavailable" aria-hidden="true" />
            {t("disable")}
          </Item>
        </>
      ) : null}
    </>
  );
}

export function sidebarNavigationItemMenuLabel(
  item: ExperimentalSidebarNavigationItem,
  locale = experimental_getLocale(),
): string {
  return item.pluginId === null
    ? navigationPluginI18n.tFor(locale, "hostItemOptions", {
        label: item.label,
      })
    : navigationPluginI18n.tFor(locale, "pluginItemOptions", {
        label: item.label,
      });
}

export function SidebarNavigationItemContextMenu({
  item,
  surface,
  canOpenInSplit,
  onOpenChange,
  children,
}: {
  item: ExperimentalSidebarNavigationItem;
  surface: SidebarNavigationSurface;
  canOpenInSplit: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  children: ReactNode;
}) {
  const { locale } = navigationPluginI18n.useI18n();
  return (
    <ContextMenu {...(onOpenChange ? { onOpenChange } : {})}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        aria-label={sidebarNavigationItemMenuLabel(item, locale)}
      >
        <SidebarNavigationItemMenuItems
          item={item}
          surface={surface}
          menu="context"
          canOpenInSplit={canOpenInSplit}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function SidebarNavigationItemDropdownMenu({
  item,
  surface,
  canOpenInSplit,
  onOpenChange,
  trigger,
}: {
  item: ExperimentalSidebarNavigationItem;
  surface: SidebarNavigationSurface;
  canOpenInSplit: boolean;
  onOpenChange: (isOpen: boolean) => void;
  trigger: ReactNode;
}) {
  const { locale } = navigationPluginI18n.useI18n();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="right"
        align="start"
        sideOffset={4}
        aria-label={sidebarNavigationItemMenuLabel(item, locale)}
      >
        <SidebarNavigationItemMenuItems
          item={item}
          surface={surface}
          menu="dropdown"
          canOpenInSplit={canOpenInSplit}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SidebarNavigationMoreMenu({
  trigger,
  hidden,
  surface,
  side,
  sideOffset,
  testId,
}: {
  trigger: ReactNode;
  hidden: readonly ExperimentalSidebarNavigationItem[];
  surface: SidebarNavigationSurface;
  side: "right" | "bottom";
  sideOffset: number;
  testId: string;
}) {
  const { t } = navigationPluginI18n.useI18n();
  const { actions } = experimental_useSidebarNavigation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align="start"
        sideOffset={sideOffset}
        data-testid={testId}
      >
        {hidden.map((item) => (
          <DropdownMenuItem
            key={item.id}
            disabled={item.isDisabled}
            onSelect={() => actions.activate(item.id, { target: "current" })}
          >
            <SidebarNavigationIcon icon={item.icon} />
            {item.label}
            {item.badge ? (
              <>
                <span className="sr-only">, {item.badge.label}</span>
                <NavigationBadgeMark
                  badge={item.badge}
                  size="list"
                  className="ml-auto"
                />
              </>
            ) : null}
          </DropdownMenuItem>
        ))}
        {hidden.length > 0 ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => actions.openCustomize()}>
          <Icon name="SlidersHorizontal" aria-hidden="true" />
          {t("customizeNavigation")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
