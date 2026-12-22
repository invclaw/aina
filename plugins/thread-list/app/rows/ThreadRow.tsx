import { ActivityMotion } from "@/components/ui/activity-motion";
import { useUnreadSideChats } from "../model/side-chats.js";
import {
  useSyncThreadAction,
  useThreadIsSyncing,
  useThreadNeedsSync,
} from "../model/session-sync.js";
import { SidebarDay, AutomationRows } from "./sidebar-day.js";
import {
  sidebarOrganizationModeAtom,
  sidebarChronologicalSortAtom,
} from "../preferences/atoms.js";
import {
  formatThreadCompactDate,
  getThreadDateTimestamp,
} from "./thread-date.js";
import { builtInOrganizationModeSchema } from "../../shared/preferences.js";
import { ThreadListRowContext } from "../list/ThreadListRowContext.js";
import {
  memo,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { useComposedRefs } from "@radix-ui/react-compose-refs";
import { useAtomValue } from "jotai";
import { Icon } from "@/components/ui/icon";
import { useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  COARSE_POINTER_COMPACT_ROW_HEIGHT_CLASS,
  COARSE_POINTER_ROW_ACTION_SIZE_CLASS,
  COARSE_POINTER_ROW_HEIGHT_CLASS,
} from "@/components/ui/coarse-pointer-sizing";
import { cn } from "@/lib/utils";
import { experimental_getLocale } from "@get-bb/plugin-sdk/app";
import { LIST_HOVER_TRANSITION } from "@/components/ui/motion";
import { threadListI18n } from "../i18n.js";
import {
  experimental_resolveThreadStatus,
  experimental_ThreadActionsContextMenu as ThreadActionsContextMenu,
  experimental_ThreadActionsMenu as ThreadActionsMenu,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_ThreadRowMetadata as ThreadRowMetadata,
  experimental_THREAD_ACTION_GROUPS,
  experimental_useThreadActions,
  experimental_useThreadRowDecorations,
  experimental_useSidebarThreadSplit,
  experimental_ProviderIcon as ProviderIcon,
  ThreadTitle,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  useSidebarThreadShortcut,
  useSdk,
  type PluginThreadActionsContextMenuProps,
  type PluginThreadActionsInlineItem,
  type PluginThreadActionsTriggerProps,
  type PluginProvidersState,
  type PluginThreadStatus,
} from "@get-bb/plugin-sdk/app";
import type { SidebarThread } from "../model/sidebar-thread.js";
import { useThreadsHaveDraft } from "../list/sidebarDraftPresence.js";
import { NO_HIDDEN_THREADS } from "../list/groupRollups.js";
import { useSidebarProjectName } from "../model/use-sidebar-data.js";
import {
  sidebarShowProviderIconsAtom,
  sidebarShowRowMetadataAtom,
  threadRowActionsAtom,
} from "../preferences/atoms.js";
import { ShortcutPill } from "@/components/ui/shortcut-pill";
import { SidebarStickyTier } from "../ui/sidebar.js";
import {
  SIDEBAR_HOVER_ACTIONS_CLASS,
  SIDEBAR_HOVER_ACTIONS_FADE_CLASS,
  SIDEBAR_HOVER_ACTIONS_INSET_CLASS,
  SIDEBAR_HOVER_ACTIONS_ROW_CLASS,
} from "@/components/ui/sidebar-hover-actions";
import type { ConsumeDragClickSuppression } from "@/components/ui/use-drag-click-suppression";
import { SidebarChildToggleChevron } from "./SidebarChildToggleChevron.js";
import { useSidebarRename } from "./SidebarInlineRename.js";
import { SidebarRowControls } from "./SidebarRowControls.js";
import {
  SIDEBAR_CONTROL_BUTTON_CLASS,
  SIDEBAR_ROW_BASE_CLASS,
  SIDEBAR_ROW_GLYPH_SLOT_CLASS,
  SIDEBAR_ROW_ACCENT_STATE_CLASS,
  SIDEBAR_ROW_INTERACTIVE_STATE_CLASS,
  SIDEBAR_ROW_OPEN_IN_SPLIT_STATE_CLASS,
  SIDEBAR_ROW_SELECTED_STATE_CLASS,
  SIDEBAR_STATUS_GLYPH_BOX_CLASS,
  SIDEBAR_STATUS_ICON_CLASS,
  SIDEBAR_WORKING_STATUS_COLOR_CLASS,
  getSidebarThreadGroupLineLeft,
  getSidebarThreadRowPaddingLeft,
} from "@/components/ui/sidebar-row-classes";
import type {
  SidebarNestTargetState,
  SidebarReorderPlacement,
  ThreadRowNestDrop,
} from "./sidebarThreadRowDroppable.js";
import type { SidebarSortableDragBindings } from "@/components/ui/sortable-motion";
import { SidebarThreadDragChip } from "../dnd/sidebarThreadDragChip.js";
import { SplitPaneMiniMap } from "@/components/ui/split-pane-mini-map";
import { ThreadRowQuickActions } from "./ThreadRowQuickActions.js";
import {
  useIsSelectionHidingActiveRow,
  useIsThreadSelected,
  useMultiSelectionContaining,
  useThreadSelectionStore,
} from "../selection/threadSelection.js";
import { useThreadSelectionMenu } from "../selection/useThreadSelectionMenu.js";
import { useOpenThreadInSplit } from "./threadRowNavigation.js";
import { Button } from "@/components/ui/button";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@/components/ui/coarse-pointer-sizing";
import {
  useCustomizeThreadRowActions,
  useThreadRowActionsCustomizing,
} from "../list/customizeRowActionsContext.js";
import {
  ThreadRowActionsEditor,
  focusFirstRowActionSlot,
} from "../list/ThreadRowActionsCustomize.js";

const SIDEBAR_TITLE_DOUBLE_CLICK_MS = 400;

export const SidebarProvidersContext = createContext<
  PluginProvidersState["providers"]
>([]);

let lastSidebarTitleClick: { at: number; threadId: string } | null = null;

function consumeSidebarTitleDoubleClick(threadId: string): boolean {
  const now = Date.now();
  const previous = lastSidebarTitleClick;
  lastSidebarTitleClick = { at: now, threadId };
  return (
    previous !== null &&
    previous.threadId === threadId &&
    now - previous.at < SIDEBAR_TITLE_DOUBLE_CLICK_MS
  );
}

export function resetSidebarTitleDoubleClickForTest(): void {
  lastSidebarTitleClick = null;
}

interface ThreadRowBaseOptions {
  depth: number;
  isCompact: boolean;
  consumeClickSuppression?: ConsumeDragClickSuppression;
  dragBindings?: SidebarSortableDragBindings;
  nestDrop?: ThreadRowNestDrop;
}

export type ThreadRowOptions =
  | (ThreadRowBaseOptions & {
      kind: "default";
    })
  | (ThreadRowBaseOptions & {
      kind: "parent";
      isCollapsed: boolean;
      childCount: number;
      hiddenThreads: readonly SidebarThread[];
      stickyLevel?: number;
      onToggleCollapsed: (threadId: string) => void;
    });

interface ThreadRowProps {
  thread: SidebarThread;
  crossProjectId: string | null;
  isActive: boolean;
  onProjectSelect?: () => void;
  options: ThreadRowOptions;
}

type ThreadRowClickCaptureHandler = MouseEventHandler<HTMLDivElement>;

interface ThreadRowContainerArgs {
  children: ReactNode;
  className: string;
  containerRef: (element: HTMLDivElement | null) => void;
  dragBindings?: SidebarSortableDragBindings;
  nestTargetState: SidebarNestTargetState | null;
  reorderPlacement: SidebarReorderPlacement | null;
  selected: boolean;
  onClick?: MouseEventHandler<HTMLDivElement>;
  onClickCapture?: ThreadRowClickCaptureHandler;
  onSplitDragPointerDown?: PointerEventHandler<HTMLElement>;
  stickyLevel?: number;
  style: CSSProperties;
}

const NEST_TARGET_STATE_CLASS: Record<SidebarNestTargetState, string> = {
  valid:
    "bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-inset ring-sidebar-ring",
  blocked: "ring-1 ring-inset ring-destructive/60",
  unchanged: "ring-1 ring-inset ring-sidebar-border",
};

export const REORDER_PLACEMENT_CLASS: Record<SidebarReorderPlacement, string> =
  {
    before:
      "before:pointer-events-none before:absolute before:inset-x-1 before:-top-px before:h-0.5 before:rounded-full before:bg-sidebar-ring before:content-['']",
    after:
      "after:pointer-events-none after:absolute after:inset-x-1 after:-bottom-px after:h-0.5 after:rounded-full after:bg-sidebar-ring after:content-['']",
  };

function getHoverActionsInsetStyle(actionCount: number): CSSProperties {
  return {
    "--bb-sidebar-hover-actions-inset": `calc(var(--spacing) * ${7.5 * actionCount})`,
  } as CSSProperties;
}

function getThreadRowStyle(depth: number): CSSProperties {
  return {
    paddingLeft: getSidebarThreadRowPaddingLeft(depth),
  };
}

function renderThreadRowContainer({
  children,
  className,
  containerRef,
  dragBindings,
  nestTargetState,
  onClick,
  onClickCapture,
  onSplitDragPointerDown,
  reorderPlacement,
  selected,
  stickyLevel,
  style,
}: ThreadRowContainerArgs) {
  const containerProps = {
    "data-sidebar-rename-row": "",
    className,
    style,
    "data-sidebar-nest-target": nestTargetState ?? undefined,
    "data-sidebar-reorder-placement": reorderPlacement ?? undefined,
    "data-sidebar-thread-selected": selected ? "" : undefined,
    ...dragBindings?.attributes,
    ...(dragBindings?.listeners ?? {}),
    onClick,
    onClickCapture,
    onPointerDown: onSplitDragPointerDown,
  };
  if (stickyLevel !== undefined) {
    return (
      <SidebarStickyTier
        ref={containerRef}
        tier="parent"
        level={stickyLevel}
        {...containerProps}
      >
        {children}
      </SidebarStickyTier>
    );
  }

  return (
    <div ref={containerRef} {...containerProps}>
      {children}
    </div>
  );
}

function UnreadWorkingGlyph({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      className="relative inline-flex size-4 items-center justify-center text-muted-foreground"
    >
      <ActivityMotion
        motion="spin"
        className="absolute inset-0 inline-flex items-center justify-center"
        aria-hidden
      >
        <svg
          viewBox="0 0 20 20"
          className="size-full"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <circle
            cx="10"
            cy="10"
            r="8"
            strokeDasharray="32 18"
            opacity="0.65"
          />
        </svg>
      </ActivityMotion>
      <svg
        viewBox="0 0 20 20"
        className="relative size-full"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <rect x="5" y="6.5" width="10" height="7" rx="1" />
        <path d="m5.5 7 4.5 3.5 4.5-3.5" />
      </svg>
    </span>
  );
}

function ThreadTrailingIndicator({
  status,
  hideIdleDraftLabel,
}: {
  status: PluginThreadStatus;
  hideIdleDraftLabel: boolean;
}) {
  if (status.indicator === "none" && status.rowStatus === null) {
    return null;
  }

  return (
    <span
      data-sidebar-thread-trailing-indicator=""
      className={cn(
        SIDEBAR_ROW_GLYPH_SLOT_CLASS,
        SIDEBAR_STATUS_GLYPH_BOX_CLASS,
      )}
    >
      <ThreadStatusGlyph
        indicator={status.indicator}
        rowStatus={status.rowStatus}
        hideIdleDraftLabel={hideIdleDraftLabel}
      />
    </span>
  );
}

const ARCHIVED_ROW_ACTION_KEYS = ["bb--core/archive"];
const CUSTOMIZE_ROW_ACTIONS_KEY = "thread-list/customizeRowActions";

function renderThreadActionsTrigger(props: PluginThreadActionsTriggerProps) {
  return (
    <Button
      {...props}
      type="button"
      variant="ghost"
      size="icon"
      className={cn(
        props.className,
        "rounded-md p-0",
        "data-[state=open]:bg-state-active data-[state=open]:text-foreground",
        SIDEBAR_CONTROL_BUTTON_CLASS,
      )}
      aria-label={threadListI18n.tFor(
        experimental_getLocale(),
        "threadActions",
      )}
      data-thread-actions-trigger=""
      onClick={(event) => {
        props.onClick?.(event);
        event.stopPropagation();
      }}
    >
      <Icon name="MoreHorizontal" className={COARSE_POINTER_ICON_SIZE_CLASS} />
    </Button>
  );
}

function ThreadRowComponent({
  thread,
  crossProjectId,
  isActive,
  onProjectSelect,
  options,
}: ThreadRowProps) {
  const { t } = threadListI18n.useI18n();
  const [isDropdownActionsOpen, setIsDropdownActionsOpen] = useState(false);
  const [isContextActionsOpen, setIsContextActionsOpen] = useState(false);
  const sdk = useSdk();
  const openThreadInSplit = useOpenThreadInSplit();
  const selectionStore = useThreadSelectionStore();
  const isSelected = useIsThreadSelected(thread.id);
  const selectionHidesActive = useIsSelectionHidingActiveRow(isActive);
  const multiSelection = useMultiSelectionContaining(thread.id);
  const selectionMenu = useThreadSelectionMenu(multiSelection);
  const showProviderIcons = useAtomValue(sidebarShowProviderIconsAtom);
  const showRowMetadata = useAtomValue(sidebarShowRowMetadataAtom);
  const providers = useContext(SidebarProvidersContext);
  const provider = showProviderIcons
    ? providers.find((candidate) => candidate.id === thread.providerId)
    : undefined;
  const shortcut = useSidebarThreadShortcut(thread.id);
  const pluginThreadRowStatus = useSidebarThreadRowStatus(thread.id);
  const { hasUnsubmittedDraft: hasComposerDraft } = useSidebarThreadDraft(
    thread.id,
  );
  const showActive = isSelected || (isActive && !selectionHidesActive);
  const labelTitle = thread.displayTitle;
  const groupingKey = useContext(ThreadListRowContext);
  const rowProjectId = groupingKey ? thread.projectId : crossProjectId;
  const automation = useContext(AutomationRows);
  const mode = useAtomValue(sidebarOrganizationModeAtom);
  const effectiveMode =
    !builtInOrganizationModeSchema.safeParse(mode).success &&
    groupingKey === null
      ? "chronological"
      : mode;
  const now = useContext(SidebarDay);
  const sort = useAtomValue(sidebarChronologicalSortAtom);
  const stamp = automation ? getThreadDateTimestamp(thread, sort) : null;
  const date = stamp === null ? null : formatThreadCompactDate(stamp, now);
  const badge = useSidebarProjectName(
    (automation || effectiveMode === "chronological") &&
      (options.depth === 0 || !thread.parentThreadId || crossProjectId)
      ? thread.projectId
      : null,
  );
  const crossProjectName = useSidebarProjectName(rowProjectId);
  const crossProjectLabel =
    rowProjectId === null
      ? null
      : crossProjectName
        ? t("inProject", { name: crossProjectName })
        : t("inAnotherProject");
  const handleRename = useCallback(
    async (nextTitle: string) => {
      await sdk.threads.update({ threadId: thread.id, title: nextTitle });
    },
    [sdk, thread.id],
  );
  const rename = useSidebarRename({
    kind: "thread",
    id: thread.id,
    name: labelTitle,
    label: t("threadName"),
    onSave: handleRename,
  });
  const { editor, isEditing, startEditing, startEditingFromDoubleClick } =
    rename;
  const finishCustomizingActions = useThreadRowActionsCustomizing(thread.id);
  const isCustomizingActions = finishCustomizingActions !== null;
  const titlePointerType = useRef("mouse");
  const recordTitlePointer: PointerEventHandler<HTMLElement> = (event) => {
    titlePointerType.current = event.pointerType;
    if (event.pointerType !== "mouse") {
      lastSidebarTitleClick = null;
    }
  };
  const startTitleEditing = useCallback(
    (event: { preventDefault: () => void; stopPropagation: () => void }) => {
      if (titlePointerType.current !== "mouse") return;
      event.preventDefault();
      event.stopPropagation();
      startEditingFromDoubleClick();
    },
    [startEditingFromDoubleClick],
  );
  const split = experimental_useSidebarThreadSplit(
    thread.id,
    multiSelection === null ? undefined : { dragThreadIds: multiSelection },
  );
  const miniMap = split.layout?.panes ?? null;
  const isOpenInSplit = miniMap !== null;
  const onSplitDragPointerDown = split.splitProps.onPointerDown;
  const splitAvailable = split.isAvailable;
  const openInSplit = useCallback(() => {
    openThreadInSplit(thread.id);
  }, [openThreadInSplit, thread.id]);
  const rowActionKeys = useAtomValue(threadRowActionsAtom);
  const decorations = experimental_useThreadRowDecorations(thread, {
    groupingKey,
  });
  const quickActionKeys = (
    thread.archivedAt !== null ? ARCHIVED_ROW_ACTION_KEYS : rowActionKeys
  ).filter(
    (key) =>
      !(
        thread.archivedAt === null &&
        options.kind === "parent" &&
        options.childCount > 0 &&
        key === "bb--core/archive"
      ),
  );
  const quickActions = experimental_useThreadActions(thread, {
    keys: quickActionKeys,
    requestRename: () => {
      startEditing();
    },
  });
  const customizeRowActions = useCustomizeThreadRowActions();
  const isCompactViewport = useIsCompactViewport();
  const pendingMenuCustomize = useRef<(() => void) | null>(null);
  const inlineMenuActions: PluginThreadActionsInlineItem[] =
    customizeRowActions === null
      ? []
      : [
          {
            key: CUSTOMIZE_ROW_ACTIONS_KEY,
            group: experimental_THREAD_ACTION_GROUPS.settings,
            action: {
              label: t("customizeActions"),
              icon: "FilterHorizontal",
              run: () => {
                const begin = () => customizeRowActions(thread.id);
                if (isCompactViewport) begin();
                else pendingMenuCustomize.current = begin;
              },
            },
          },
        ];
  const requestRenameFromMenu = () => {
    rename.startEditingFromMenu();
  };
  const parentOptions = options.kind === "parent" ? options : null;
  const isParentRow = parentOptions !== null;
  const isParentCollapsed = parentOptions?.isCollapsed ?? false;
  const childCount = parentOptions?.childCount ?? 0;
  const hasChildren = childCount > 0;
  const hasHiddenChildren = isParentRow && isParentCollapsed && hasChildren;
  const hiddenThreads =
    hasHiddenChildren && parentOptions
      ? parentOptions.hiddenThreads
      : NO_HIDDEN_THREADS;
  const hiddenChildrenHaveDraft = useThreadsHaveDraft(hiddenThreads);
  const needsSync = useThreadNeedsSync(thread.id);
  const isSyncing = useThreadIsSyncing(thread.id);
  const syncThread = useSyncThreadAction(thread.id);
  const chatUnread = useUnreadSideChats(thread.id, hiddenThreads);
  const unread =
    !thread.isArchived &&
    (chatUnread || (thread.parentThreadId === null && thread.isUnread));
  const resolved = experimental_resolveThreadStatus({
    thread,
    hiddenThreads,
    hasUnsubmittedDraft: hasComposerDraft || hiddenChildrenHaveDraft,
    rowStatus: pluginThreadRowStatus,
  });
  const trailingStatus: PluginThreadStatus =
    chatUnread &&
    unread &&
    ["none", "draft", "queued-waiting"].includes(resolved.indicator) &&
    !resolved.rowStatus
      ? { ...resolved, indicator: "unread-success", label: "Unread side chat" }
      : resolved;
  const working =
    trailingStatus.isWorking &&
    !trailingStatus.rowStatus &&
    ![
      "unread-error",
      "waiting-for-input",
      "working-draft",
      "queued-failed",
    ].includes(trailingStatus.indicator);
  const childOnly =
    working &&
    hasHiddenChildren &&
    !experimental_resolveThreadStatus({
      thread,
      hiddenThreads: NO_HIDDEN_THREADS,
      hasUnsubmittedDraft: false,
      rowStatus: pluginThreadRowStatus,
    }).isWorking;
  const workingIndicatorLabel =
    working && unread
      ? "Thread working with unread replies"
      : childOnly
        ? "Child threads working"
        : null;
  const splitIndicatorLabel = trailingStatus.label
    ? t("openInSplitWithStatus", {
        title: labelTitle,
        status: trailingStatus.label,
      })
    : t("openInSplitSimple", { title: labelTitle });
  const linkLabel = hasComposerDraft
    ? t("openThreadWithDraft", { title: labelTitle })
    : t("openThread", { title: labelTitle });
  const rowDragBindings =
    isEditing || isCustomizingActions ? undefined : options.dragBindings;
  const nestTargetState = options.nestDrop?.state ?? null;
  const reorderPlacement = options.nestDrop?.reorderPlacement ?? null;
  const containerRef = useComposedRefs<HTMLDivElement>(
    rowDragBindings?.setActivatorNodeRef,
    options.nestDrop?.setNodeRef,
  );
  const isActionsOpen = isDropdownActionsOpen || isContextActionsOpen;
  const rowClassName = cn(
    SIDEBAR_HOVER_ACTIONS_ROW_CLASS,
    "group/thread-row cursor-pointer",
    SIDEBAR_ROW_BASE_CLASS,
    LIST_HOVER_TRANSITION,
    parentOptions?.stickyLevel === undefined && "relative",
    options.isCompact
      ? COARSE_POINTER_COMPACT_ROW_HEIGHT_CLASS
      : COARSE_POINTER_ROW_HEIGHT_CLASS,
    showRowMetadata &&
      "has-[[data-thread-row-metadata][data-has-items]]:h-auto has-[[data-thread-row-metadata][data-has-items]]:min-h-[var(--bb-sidebar-row-height)] max-md:pointer-coarse:has-[[data-thread-row-metadata][data-has-items]]:min-h-[var(--bb-sidebar-row-height-coarse)]",
    showActive
      ? SIDEBAR_ROW_SELECTED_STATE_CLASS
      : SIDEBAR_ROW_INTERACTIVE_STATE_CLASS,
    !showActive && isOpenInSplit && SIDEBAR_ROW_OPEN_IN_SPLIT_STATE_CLASS,
    !showActive && SIDEBAR_ROW_ACCENT_STATE_CLASS,
    rowDragBindings && !rowDragBindings.disabled && "select-none",
    !isActionsOpen && "data-[sidebar-touch-armed=true]:!bg-transparent",
    nestTargetState && NEST_TARGET_STATE_CLASS[nestTargetState],
    reorderPlacement && REORDER_PLACEMENT_CLASS[reorderPlacement],
    isCustomizingActions && "bg-sidebar-accent",
  );
  const rowStyle = getThreadRowStyle(options.depth);
  const parentGuideLeft =
    options.depth > 0 ? getSidebarThreadGroupLineLeft(options.depth - 1) : null;
  const handleRowClickCapture = useCallback<ThreadRowClickCaptureHandler>(
    (event) => {
      if (!options.consumeClickSuppression?.()) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    [options],
  );

  const rowLinkRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (isCustomizingActions) {
      focusFirstRowActionSlot(
        rowLinkRef.current?.closest("[data-sidebar-rename-row]"),
      );
    }
  }, [isCustomizingActions]);
  const handleRowClick = useCallback<MouseEventHandler<HTMLDivElement>>(
    (event) => {
      if (event.target !== event.currentTarget) {
        if (!(event.target instanceof Element)) return;
        if (
          !event.target.closest(
            "[data-sidebar-thread-trailing], [data-thread-row-metadata], [data-thread-row-before-title]",
          )
        )
          return;
        if (event.target.closest("a, button")) return;
      }
      if (selectionStore.handleClick(thread.id, event, event.currentTarget)) {
        return;
      }
      rowLinkRef.current?.click();
    },
    [selectionStore, thread.id],
  );
  const handleActionsMenuCloseAutoFocus = (event: Event) => {
    const begin = pendingMenuCustomize.current;
    if (begin) {
      pendingMenuCustomize.current = null;
      event.preventDefault();
      begin();
      return;
    }
    rename.onCloseAutoFocus(event);
  };

  const handleThreadLinkClick: MouseEventHandler<HTMLAnchorElement> = (
    event,
  ) => {
    if (isEditing) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (selectionStore.handleClick(thread.id, event, event.currentTarget)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (splitAvailable && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      openInSplit();
      return;
    }
    const isMouseClick =
      titlePointerType.current === "mouse" && event.detail > 0;
    if (!isMouseClick) lastSidebarTitleClick = null;
    if (
      isMouseClick &&
      consumeSidebarTitleDoubleClick(thread.id) &&
      startEditingFromDoubleClick()
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onProjectSelect?.();
  };
  const renderDecorations = (placement: "leading" | "trailing") => {
    const entries = decorations.filter(
      (entry) => entry.decoration.placement === placement,
    );
    if (isEditing || entries.length === 0) return null;
    const hasAvatar = entries.some((entry) => entry.decoration.avatar);
    return (
      <span
        data-sidebar-thread-decorations={placement}
        className="pointer-events-none relative flex h-4 w-max min-w-0 max-w-[40%] shrink flex-wrap content-start items-center gap-1 overflow-hidden text-2xs leading-none text-muted-foreground"
        style={{
          minWidth: hasAvatar ? "1rem" : undefined,
        }}
      >
        {entries.map(({ key, decoration }) => (
          <a
            key={key}
            href={thread.href}
            draggable={false}
            tabIndex={-1}
            role="img"
            aria-label={decoration.accessibleLabel}
            title={decoration.accessibleLabel}
            className={cn(
              "pointer-events-auto relative z-[31] flex h-4 min-w-0 max-w-full shrink-0 items-center gap-1",
              decoration.avatar && "min-w-4",
            )}
            onPointerDownCapture={recordTitlePointer}
            onClick={handleThreadLinkClick}
            onMouseDown={(event) => {
              if (event.button === 0) event.preventDefault();
            }}
            onDoubleClick={isEditing ? undefined : startTitleEditing}
          >
            {decoration.avatar ? (
              <img
                src={decoration.avatar.src}
                alt=""
                className="size-4 shrink-0 rounded-full object-cover"
              />
            ) : null}
            {decoration.text !== null ? (
              <span aria-hidden="true" className="truncate">
                {decoration.text}
              </span>
            ) : null}
          </a>
        ))}
      </span>
    );
  };

  const rowContent = (
    <>
      {parentOptions?.stickyLevel !== undefined && parentGuideLeft !== null ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-0.5 top-0 z-[1] w-px bg-border-hairline opacity-70"
          style={{ left: parentGuideLeft }}
        />
      ) : null}
      <span
        className={cn(
          "relative flex min-w-0 flex-1 items-center gap-1.5 self-stretch",
          showRowMetadata &&
            "has-[[data-thread-row-metadata][data-has-items]]:flex-wrap has-[[data-thread-row-metadata][data-has-items]]:content-center has-[[data-thread-row-metadata][data-has-items]]:gap-y-0 has-[[data-thread-row-metadata][data-has-items]]:py-1.25 has-[[data-thread-row-metadata][data-has-items]]:[&_.bb-thread-title]:leading-4",
          !isActionsOpen &&
            "group-data-[sidebar-touch-armed=true]/thread-row:hidden",
          !shortcut &&
            !isEditing &&
            !isCustomizingActions &&
            (needsSync || (hasHiddenChildren && !badge && !date)
              ? "pr-(--bb-sidebar-hover-actions-inset) [@media(hover:none)]:pr-0"
              : SIDEBAR_HOVER_ACTIONS_INSET_CLASS),
        )}
        style={getHoverActionsInsetStyle(quickActions.length)}
      >
        <a
          ref={rowLinkRef}
          href={thread.href}
          draggable={false}
          data-sidebar-thread-shortcut-target=""
          data-sidebar-thread-id={thread.id}
          data-sidebar-rename-anchor=""
          onPointerDownCapture={recordTitlePointer}
          onClick={handleThreadLinkClick}
          onDoubleClick={isEditing ? undefined : startTitleEditing}
          aria-label={linkLabel}
          aria-keyshortcuts={shortcut?.ariaKeyshortcuts}
          className="absolute inset-0 rounded-md outline-none"
        />
        <span
          className={
            showRowMetadata
              ? "flex min-w-0 basis-full items-center gap-1.5 self-stretch"
              : "contents"
          }
        >
          {renderDecorations("leading")}
          <span
            className={cn(
              "pointer-events-none relative flex items-center self-stretch",
              decorations.length > 0
                ? provider
                  ? "min-w-11"
                  : "min-w-5"
                : "min-w-0",
              ((crossProjectLabel === null &&
                (!parentOptions || !hasChildren)) ||
                isEditing) &&
                "flex-1",
            )}
          >
            {provider ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    data-sidebar-thread-provider={provider.id}
                    role="img"
                    aria-label={provider.displayName}
                    className="pointer-events-auto relative z-[31] flex size-4 max-md:pointer-coarse:size-5 shrink-0 items-center justify-center mr-2 text-muted-foreground"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      rowLinkRef.current?.click();
                    }}
                  >
                    <ProviderIcon
                      providerKind="agent"
                      provider={provider}
                      className="size-3.5 max-md:pointer-coarse:size-4.5"
                    />
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">
                  {provider.displayName}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {!isEditing && !isCustomizingActions ? (
              <ThreadRowMetadata thread={thread} placement="before-title" />
            ) : null}
            {isEditing ? (
              <span className="pointer-events-auto relative z-10 min-w-0 flex-1 overflow-visible">
                {editor}
              </span>
            ) : (
              <span
                className={cn(
                  "bb-thread-title",
                  (crossProjectLabel !== null ||
                    badge !== undefined ||
                    date !== null ||
                    needsSync) &&
                    "min-w-0 truncate",
                )}
                title={labelTitle}
                onPointerDownCapture={recordTitlePointer}
                onDoubleClick={startTitleEditing}
              >
                <ThreadTitle threadId={thread.id} />
              </span>
            )}
          </span>
          {crossProjectLabel !== null ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  data-sidebar-thread-cross-project=""
                  role="img"
                  aria-label={crossProjectLabel}
                  className="relative z-[31] flex size-5 shrink-0 items-center justify-center text-muted-foreground"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    rowLinkRef.current?.click();
                  }}
                >
                  <Icon name="FolderExport" className="size-3.5" aria-hidden />
                </span>
              </TooltipTrigger>
              <TooltipContent side="top">{crossProjectLabel}</TooltipContent>
            </Tooltip>
          ) : null}
          {parentOptions && hasChildren ? (
            <SidebarChildToggleChevron
              disabled={isEditing}
              className={cn("-my-0.5", isEditing && "hidden")}
              isCollapsed={isParentCollapsed}
              expandLabel={t("expandThreads", { label: labelTitle })}
              collapseLabel={t("collapseThreads", { label: labelTitle })}
              onToggle={() => parentOptions.onToggleCollapsed(thread.id)}
              revealOnHover={!isParentCollapsed}
              collapseAtRest={!isParentCollapsed}
            />
          ) : null}
          {!isEditing && needsSync ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-sidebar-thread-sync=""
                  disabled={isSyncing}
                  aria-label={t("syncExternalUpdatesAria", {
                    title: labelTitle,
                  })}
                  className="pointer-events-auto relative z-[31] ml-auto inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-sm border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-2xs font-medium leading-none text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-wait disabled:opacity-60"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    void syncThread();
                  }}
                >
                  {isSyncing ? (
                    <ActivityMotion
                      motion="spin"
                      icon="Spinner"
                      className="size-2.5 shrink-0"
                      aria-hidden
                    />
                  ) : (
                    <Icon
                      name="RotateCcw"
                      className="size-2.5 shrink-0"
                      aria-hidden
                    />
                  )}
                  <span>{isSyncing ? t("syncing") : t("sync")}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {t("syncExternalUpdatesTooltip")}
              </TooltipContent>
            </Tooltip>
          ) : null}
          {badge && (
            <span
              data-sidebar-thread-project-name=""
              title={`Project: ${badge}`}
              className={cn(
                "pointer-events-none shrink-0 truncate rounded-sm bg-muted/50 px-1.5 py-0.5 text-2xs leading-none text-subtle-foreground",
                !needsSync && "ml-auto",
                isCompactViewport ? "max-w-20" : "max-w-24",
              )}
            >
              {badge}
            </span>
          )}
          {!isEditing && date && (
            <Tooltip>
              <TooltipTrigger asChild>
                <time
                  dateTime={date.iso}
                  data-sidebar-thread-date=""
                  title={date.full}
                  className={cn(
                    "pointer-events-auto relative z-[31] shrink-0 text-2xs leading-none tabular-nums text-subtle-foreground",
                    !badge && !needsSync && "ml-auto",
                  )}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    rowLinkRef.current?.click();
                  }}
                >
                  {date.compact}
                </time>
              </TooltipTrigger>
              <TooltipContent side="top">{date.full}</TooltipContent>
            </Tooltip>
          )}
          {renderDecorations("trailing")}
        </span>
        {!showRowMetadata || isEditing || isCustomizingActions ? null : (
          <span
            data-sidebar-thread-metadata-line=""
            className={cn(
              "mt-px hidden min-w-0 basis-full has-[[data-thread-row-metadata][data-has-items]]:flex",
              provider !== undefined && "pl-6 max-md:pointer-coarse:pl-7",
            )}
          >
            <ThreadRowMetadata thread={thread} />
          </span>
        )}
      </span>
      {rowDragBindings && !rowDragBindings.disabled && !isActionsOpen ? (
        <SidebarThreadDragChip
          title={labelTitle}
          visualOnly
          className="hidden group-data-[sidebar-touch-armed=true]/thread-row:flex"
        />
      ) : null}
      <span
        data-sidebar-thread-trailing=""
        className={cn(
          "flex shrink-0 items-center gap-0.5",
          !isActionsOpen &&
            "group-data-[sidebar-touch-armed=true]/thread-row:hidden",
          (isEditing || isCustomizingActions) && "hidden",
        )}
      >
        {thread.archivedAt !== null ? (
          <span className="relative flex items-center [@media(hover:none)]:hidden">
            <div
              data-sidebar-hover-actions-open={
                isActionsOpen ? "true" : undefined
              }
              className={cn(
                SIDEBAR_HOVER_ACTIONS_CLASS,
                "absolute right-full z-10 [@media(hover:none)]:hidden",
              )}
            >
              <ThreadActionsMenu
                thread={thread}
                trigger={renderThreadActionsTrigger}
                inline={inlineMenuActions}
                requestRename={requestRenameFromMenu}
                side="right"
                align="start"
                sideOffset={8}
                onOpenChange={setIsDropdownActionsOpen}
                onCloseAutoFocus={handleActionsMenuCloseAutoFocus}
              />
            </div>
            <span
              className="relative z-10 pointer-events-auto"
              onPointerDown={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <ThreadRowQuickActions
                entries={quickActions}
                className={SIDEBAR_CONTROL_BUTTON_CLASS}
              />
            </span>
          </span>
        ) : shortcut ? (
          <ShortcutPill shortcut={shortcut} />
        ) : (
          <span
            className={cn(
              "flex shrink-0 items-center justify-end [@media(hover:none)]:pointer-events-none",
              COARSE_POINTER_COMPACT_ROW_HEIGHT_CLASS,
            )}
          >
            <span
              className={cn(
                "relative shrink-0",
                COARSE_POINTER_ROW_ACTION_SIZE_CLASS,
              )}
            >
              <span
                data-sidebar-hover-actions-open={
                  isActionsOpen ? "true" : undefined
                }
                className={cn(
                  SIDEBAR_HOVER_ACTIONS_FADE_CLASS,
                  "absolute inset-0 flex items-center justify-center",
                )}
              >
                {workingIndicatorLabel ? (
                  <span
                    data-sidebar-thread-trailing-indicator=""
                    className={cn(
                      SIDEBAR_ROW_GLYPH_SLOT_CLASS,
                      SIDEBAR_STATUS_GLYPH_BOX_CLASS,
                    )}
                  >
                    {unread ? (
                      <UnreadWorkingGlyph label={workingIndicatorLabel} />
                    ) : (
                      <span
                        role="img"
                        aria-label={workingIndicatorLabel}
                        className="inline-flex size-4 items-center justify-center"
                      >
                        <ActivityMotion
                          motion="shine"
                          icon="ChildThread"
                          className={cn(
                            SIDEBAR_STATUS_ICON_CLASS,
                            SIDEBAR_WORKING_STATUS_COLOR_CLASS,
                          )}
                          aria-hidden
                        />
                      </span>
                    )}
                  </span>
                ) : miniMap &&
                  !(
                    unread &&
                    trailingStatus.indicator === "unread-success" &&
                    !trailingStatus.rowStatus
                  ) ? (
                  <span
                    data-sidebar-thread-trailing-indicator=""
                    className={cn(
                      SIDEBAR_ROW_GLYPH_SLOT_CLASS,
                      SIDEBAR_STATUS_GLYPH_BOX_CLASS,
                    )}
                  >
                    <SplitPaneMiniMap
                      slots={miniMap}
                      label={splitIndicatorLabel}
                      isWorking={trailingStatus.isWorking}
                    />
                  </span>
                ) : (
                  <ThreadTrailingIndicator
                    status={trailingStatus}
                    hideIdleDraftLabel={
                      !hasHiddenChildren && trailingStatus.indicator === "draft"
                    }
                  />
                )}
              </span>
              <div
                data-sidebar-hover-actions-open={
                  isActionsOpen ? "true" : undefined
                }
                className={cn(
                  SIDEBAR_HOVER_ACTIONS_CLASS,
                  "absolute inset-y-0 right-0 z-10 flex items-center justify-end [@media(hover:none)]:hidden",
                  isEditing && "invisible pointer-events-none",
                )}
              >
                <SidebarRowControls
                  primaryAction={
                    <ThreadRowQuickActions
                      entries={quickActions}
                      className={SIDEBAR_CONTROL_BUTTON_CLASS}
                      onMenuOpenChange={setIsDropdownActionsOpen}
                    />
                  }
                >
                  <ThreadActionsMenu
                    thread={thread}
                    trigger={renderThreadActionsTrigger}
                    inline={inlineMenuActions}
                    requestRename={requestRenameFromMenu}
                    side="right"
                    align="start"
                    sideOffset={8}
                    onOpenChange={setIsDropdownActionsOpen}
                    onCloseAutoFocus={handleActionsMenuCloseAutoFocus}
                  />
                </SidebarRowControls>
              </div>
            </span>
          </span>
        )}
      </span>
      {finishCustomizingActions ? (
        <ThreadRowActionsEditor onDone={finishCustomizingActions} />
      ) : null}
    </>
  );

  const row = renderThreadRowContainer({
    children: rowContent,
    className: rowClassName,
    containerRef,
    dragBindings: rowDragBindings,
    nestTargetState,
    reorderPlacement,
    selected: isSelected,
    onClick: isEditing ? undefined : handleRowClick,
    onClickCapture:
      !isEditing && options.consumeClickSuppression
        ? handleRowClickCapture
        : undefined,
    onSplitDragPointerDown: isEditing ? undefined : onSplitDragPointerDown,
    stickyLevel: parentOptions?.stickyLevel,
    style: rowStyle,
  });

  const bulkMenuProps: Pick<
    PluginThreadActionsContextMenuProps,
    "experimental_bulkThreads" | "onEscapeKeyDown"
  > =
    selectionMenu === null
      ? {}
      : {
          experimental_bulkThreads: selectionMenu.selection,
          onEscapeKeyDown: selectionMenu.onEscapeKeyDown,
        };

  return (
    <ThreadActionsContextMenu
      thread={thread}
      inline={selectionMenu?.inline ?? inlineMenuActions}
      requestRename={requestRenameFromMenu}
      onOpenChange={setIsContextActionsOpen}
      onCloseAutoFocus={
        selectionMenu?.onCloseAutoFocus ?? handleActionsMenuCloseAutoFocus
      }
      disabled={isEditing}
      dragging={rowDragBindings?.isDragging ?? false}
      {...bulkMenuProps}
    >
      {row}
    </ThreadActionsContextMenu>
  );
}

export const ThreadRow = memo(ThreadRowComponent);
