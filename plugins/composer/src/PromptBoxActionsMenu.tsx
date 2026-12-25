import { useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  experimental_useComposerContributions as useComposerContributions,
  type ExperimentalComposerContributions,
  type ExperimentalComposerMenuSelection,
  type ExperimentalComposerPromptAction as PromptBoxAction,
} from "@get-bb/plugin-sdk/app";
import { Icon, type IconName } from "@/components/ui/icon";
import { COARSE_POINTER_PROMPT_ICON_ACTION_BUTTON_CLASS } from "@/components/ui/coarse-pointer-sizing";
import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@/components/ui/chrome-style-tokens";
import { composerPluginI18n } from "./i18n.js";

type PromptBoxActionKind = PromptBoxAction["kind"];

interface PromptBoxActionsMenuProps {
  isAttaching?: boolean;
  actions?: readonly PromptBoxAction[];
  onAttach?: () => void;
  onAction: (action: PromptBoxAction) => void;
  plugins?: Pick<
    ExperimentalComposerContributions,
    "plusMenuItems" | "MenuEntry"
  >;
}

export function ComposerPlusMenuSlot(
  props: Omit<PromptBoxActionsMenuProps, "plugins">,
) {
  const plugins = useComposerContributions();
  return <PromptBoxActionsMenu {...props} plugins={plugins} />;
}

const PROMPT_ACTION_ICONS: Record<PromptBoxActionKind, IconName> = {
  skills: "Zap",
  plan: "ListTodo",
  goal: "Target",
};

const PROMPT_ACTION_ORDER: readonly PromptBoxActionKind[] = [
  "skills",
  "plan",
  "goal",
];

function orderedPromptActions(
  actions: readonly PromptBoxAction[],
): PromptBoxAction[] {
  return PROMPT_ACTION_ORDER.flatMap((kind) => {
    const action = actions.find((candidate) => candidate.kind === kind);
    return action ? [action] : [];
  });
}

export function PromptBoxActionsMenu({
  isAttaching,
  actions = [],
  onAttach,
  onAction,
  plugins,
}: PromptBoxActionsMenuProps) {
  const { t } = composerPluginI18n.useI18n();
  const promptActionsLabel = t("promptActions");
  const pluginItems = plugins?.plusMenuItems ?? [];
  const selectedItemRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pluginSelectionRef = useRef<ExperimentalComposerMenuSelection | null>(
    null,
  );
  const visibleActions = orderedPromptActions(actions).filter(
    (action) => action.text.length > 0,
  );
  const clearSelectedActionAfterClose = useCallback(() => {
    const clear = () => {
      selectedItemRef.current = false;
      pluginSelectionRef.current = null;
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(clear);
      return;
    }
    setTimeout(clear, 0);
  }, []);
  const restorePluginComposerFocus = useCallback(
    (selection: ExperimentalComposerMenuSelection) => {
      const activeElement = document.activeElement;
      const pluginMovedFocus =
        activeElement !== null &&
        activeElement !== document.body &&
        activeElement !== triggerRef.current &&
        activeElement !== selection.selectedElement &&
        activeElement.isConnected;
      if (!pluginMovedFocus) {
        selection.restoreComposerFocus();
      }
    },
    [],
  );

  if (visibleActions.length === 0 && !onAttach && pluginItems.length === 0) {
    return null;
  }

  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (!open) {
          clearSelectedActionAfterClose();
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          size="icon"
          variant="ghost"
          aria-label={promptActionsLabel}
          className={cn(
            COARSE_POINTER_PROMPT_ICON_ACTION_BUTTON_CLASS,
            CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS,
            "-ml-1.5 group-data-[promptbox-compact]/promptbox:ml-0 group-data-[promptbox-compact]/promptbox:w-6 group-data-[promptbox-compact]/promptbox:px-0 max-md:pointer-coarse:group-data-[promptbox-compact]/promptbox:w-8 max-md:pointer-coarse:group-data-[promptbox-compact]/promptbox:px-0",
          )}
        >
          <Icon name="Plus" className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-label={promptActionsLabel}
        align="start"
        side="bottom"
        sideOffset={4}
        className="w-36"
        mobileTitle={promptActionsLabel}
        onCloseAutoFocus={(event) => {
          if (selectedItemRef.current) {
            event.preventDefault();
            const pluginSelection = pluginSelectionRef.current;
            if (pluginSelection) {
              restorePluginComposerFocus(pluginSelection);
            }
          }
        }}
      >
        {onAttach ? (
          <>
            <DropdownMenuItem
              onSelect={() => {
                selectedItemRef.current = true;
                onAttach();
              }}
            >
              <Icon
                name="Paperclip"
                className="size-4 text-muted-foreground"
                aria-hidden
              />
              {t("attachFiles")}
            </DropdownMenuItem>
            {visibleActions.length > 0 ? <DropdownMenuSeparator /> : null}
          </>
        ) : null}
        {visibleActions.map((action) => {
          const icon = PROMPT_ACTION_ICONS[action.kind];
          return (
            <DropdownMenuItem
              key={action.kind}
              onSelect={() => {
                selectedItemRef.current = true;
                onAction(action);
              }}
            >
              <Icon
                name={icon}
                className="size-4 text-muted-foreground"
                aria-hidden
              />
              {t(action.kind)}
            </DropdownMenuItem>
          );
        })}
        {plugins?.plusMenuItems.map((contribution) => (
          <plugins.MenuEntry
            key={contribution.key}
            kind="plus"
            contribution={
              isAttaching &&
              contribution.pluginId === "bb--composer" &&
              contribution.item.id === "clear-all"
                ? {
                    ...contribution,
                    item: { ...contribution.item, disabled: true },
                  }
                : contribution
            }
            onSelected={(selection) => {
              selectedItemRef.current = true;
              pluginSelectionRef.current = selection;
              queueMicrotask(() => restorePluginComposerFocus(selection));
            }}
          />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
