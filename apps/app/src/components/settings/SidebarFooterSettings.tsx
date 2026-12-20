import { DndContext } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Icon } from "@bb/shared-ui/icon";
import { Button } from "@bb/shared-ui/button";
import { Switch } from "@bb/shared-ui/switch";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { SettingsWithControl } from "@bb/shared-ui/settings-section";
import { useReorderDnd } from "@bb/shared-ui/use-reorder-dnd";
import { useSidebarSortable } from "@bb/shared-ui/sortable-motion";
import {
  useSidebarFooterPreferences,
  type FooterItem,
} from "@/components/sidebar/sidebarFooterPreferences";
import { FooterItemIcon } from "@/components/plugin/PluginSidebarFooterItems";

const sidebarFooterSettingsI18n = createAppI18n(
  "components-settings-sidebar-footer-settings",
  {
    en: {
      label: "Sidebar footer",
      description: "Drag to reorder.",
      reorderAria: "Reorder {label}",
      showInFooterAria: "Show {label} in footer",
    },
  },
);

export function SidebarFooterSettings() {
  const { t } = sidebarFooterSettingsI18n.useTranslate();
  const preferences = useSidebarFooterPreferences();
  const { dndContextProps, onClickCapture } = useReorderDnd({
    onDragEnd(event) {
      if (
        typeof event.active.id === "string" &&
        typeof event.over?.id === "string"
      )
        preferences.move(event.active.id, event.over.id);
    },
  });
  return (
    <SettingsWithControl
      anchor="Sidebar footer"
      label={t("label")}
      description={t("description")}
      controlPlacement="below"
    >
      <div
        className="rounded-md border border-border"
        onClickCapture={onClickCapture}
      >
        <DndContext {...dndContextProps}>
          <SortableContext
            items={preferences.items.map((item) => item.key)}
            strategy={verticalListSortingStrategy}
          >
            {preferences.items.map((item) => (
              <FooterSettingsRow
                key={item.key}
                item={item}
                visible={preferences.footer.includes(item)}
                disabled={
                  preferences.isFull && !preferences.footer.includes(item)
                }
                onVisibleChange={(visible) =>
                  visible
                    ? preferences.addToFooter(item.key)
                    : preferences.hideFromFooter(item.key)
                }
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>
    </SettingsWithControl>
  );
}

function FooterSettingsRow({
  item,
  visible,
  disabled,
  onVisibleChange,
}: {
  item: FooterItem;
  visible: boolean;
  disabled: boolean;
  onVisibleChange(visible: boolean): void;
}) {
  const { t } = sidebarFooterSettingsI18n.useTranslate();
  const { dragBindings, setNodeRef, style } = useSidebarSortable({
    id: item.key,
    disabled: false,
  });
  const { setActivatorNodeRef, attributes, listeners } = dragBindings;
  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center gap-2 border-b border-border px-2 py-2 last:border-b-0"
      data-footer-setting={item.key}
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-7 touch-none text-muted-foreground"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t("reorderAria", { label: item.label })}
      >
        <Icon name="DragDropVertical" className="size-4" />
      </Button>
      <FooterItemIcon item={item} />
      <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
      <Switch
        checked={visible}
        disabled={disabled}
        onCheckedChange={onVisibleChange}
        aria-label={t("showInFooterAria", { label: item.label })}
      />
    </div>
  );
}
