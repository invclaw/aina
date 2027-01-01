import { threadActionsI18n } from "@/lib/i18n/thread-actions";
import type { ExperimentalPanelController } from "@get-bb/plugin-sdk";
import { Button } from "@bb/shared-ui/button";
import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import {
  COARSE_POINTER_HEADER_ICON_BUTTON_CLASS,
  COARSE_POINTER_ICON_SIZE_CLASS,
} from "@bb/shared-ui/coarse-pointer-sizing";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { lazyComponent } from "@/lib/lazy-component";
import type {
  PluginCommandPaletteActionSlot,
  PluginThreadTabSlot,
} from "@/lib/plugin-slots";

export const searchId = "thread-search";
export const searchPanels = new Map<
  string,
  { focus(): void; move(direction: 1 | -1): void }
>();
export const SEARCH_TITLE = "Find in conversation";
const title = SEARCH_TITLE;
const actionId = "find";
const Panel = lazyComponent(() => import("./ConversationSearch"));

const tab = {
  id: actionId,
  context: { kind: "thread" },
  availability: "action",
} as const;
export function openSearch(
  threadId: string,
  panel: ExperimentalPanelController,
) {
  if (panel.openTab({ tab })) searchPanels.get(threadId)?.focus();
}
export function SearchButton({
  threadId,
  panel,
}: {
  threadId: string;
  panel: ExperimentalPanelController;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        COARSE_POINTER_HEADER_ICON_BUTTON_CLASS,
        CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS,
      )}
      aria-label={title}
      onClick={() => {
        openSearch(threadId, panel);
      }}
    >
      <Icon
        name="Search"
        className={COARSE_POINTER_ICON_SIZE_CLASS}
        aria-hidden="true"
      />
    </Button>
  );
}

const owner = { pluginId: searchId, generation: 0 };
export const searchTab = {
  ...owner,
  ...tab,
  title,
  icon: "Search",
  layout: "flush",
  component: Panel,
} satisfies PluginThreadTabSlot;

const modifiers = { mod: true, control: false, meta: false, alt: false };
export const searchCommands: PluginCommandPaletteActionSlot[] = [
  {
    ...owner,
    target: "app",
    id: actionId,
    title,
    defaultShortcut: { ...modifiers, key: "f", shift: true },
    isAvailable: ({ threadId }) => threadId !== null,
    run: ({ threadId, panel }) => {
      if (threadId) openSearch(threadId, panel);
    },
  },
];
for (const [id, direction] of [
  ["next", 1],
  ["previous", -1],
] as const) {
  searchCommands.push({
    ...owner,
    target: "app",
    id,
    get title() {
      return threadActionsI18n.t(id);
    },
    defaultShortcut: { ...modifiers, key: "g", shift: direction < 0 },
    isAvailable: ({ threadId }) =>
      threadId !== null && searchPanels.has(threadId),
    run: ({ threadId }) => {
      if (threadId) searchPanels.get(threadId)?.move(direction);
    },
  });
}
