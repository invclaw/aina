import { useMemo } from "react";
import { toast } from "sonner";
import {
  experimental_THREAD_ACTION_GROUPS as GROUPS,
  type PluginThreadAction,
  type PluginThreadActionItemInput,
  type PluginThreadActionTarget,
} from "@get-bb/plugin-sdk";
import {
  definePluginApp,
  experimental_copyToClipboard,
  experimental_showErrorToast,
  useBbContext,
  useSidebarSplitLayout,
} from "@get-bb/plugin-sdk/app";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import {
  createSharedTranslator,
  getDocumentLocale,
} from "@bb/shared-ui/lib/document-locale";

const threadActionsI18n = createSharedTranslator(
  "core-contributions-thread-actions",
  {
    en: {
      oneThread: "1 thread",
      manyThreads: "{count} threads",
      auto: "Auto",
      whenStuck: "When stuck",
      off: "Off",
      notifyParent: "Notify parent",
      mixed: "Mixed",
      appliesToWithParent: "Applies to {threads} with a parent",
      failedParentSingle: "Failed to change parent notifications.",
      failedParentMany:
        "Failed to change parent notifications for some threads.",
      openInSplit: "Open in split",
      focusSplit: "Focus split",
      newThreadInEnvironment: "New thread in environment",
      copyLink: "Copy link",
      threadLinkCopied: "Thread link copied",
      failedCopyLink: "Failed to copy thread link",
      markReadUnread: "Mark read / unread",
      markRead: "Mark read",
      markUnread: "Mark unread",
      failedMarkRead: "Failed to mark thread read",
      failedMarkUnread: "Failed to mark thread unread",
      failedMarkThreadsRead: "Failed to mark threads read",
      failedMarkThreadsUnread: "Failed to mark threads unread",
      pin: "Pin",
      unpin: "Unpin",
      failedPin: "Failed to pin thread.",
      failedUnpin: "Failed to unpin thread.",
      failedPinMany: "Failed to pin threads.",
      failedUnpinMany: "Failed to unpin threads.",
      rename: "Rename",
      regenerateTitle: "Regenerate title",
      regeneratingTitle: "Regenerating title",
      failedRegenerateTitle: "Failed to regenerate title.",
      archive: "Archive",
      unarchive: "Unarchive",
      archiveMany: "Archive {threads}",
      unarchiveMany: "Unarchive {threads}",
      failedUnarchive: "Failed to unarchive thread.",
      failedUnarchiveMany: "Failed to unarchive threads.",
      delete: "Delete",
      deleteMany: "Delete {threads}",
    },
  },
);

interface SplitAvailability {
  available: boolean;
  focusedThreadId: string | null;
  otherPaneThreadIds: ReadonlySet<string>;
}

function useSplitAvailability(): SplitAvailability {
  const isCompact = useIsCompactViewport();
  const layout = useSidebarSplitLayout();
  const { threadId } = useBbContext();
  const panes = layout?.panes ?? [];
  const focusedPane = panes.find((pane) => pane.isFocused);
  const focusedThreadId =
    panes.length === 0 ? threadId : (focusedPane?.threadId ?? null);
  const otherPaneThreadIdsKey = panes
    .flatMap((pane) =>
      pane !== focusedPane && pane.threadId !== null ? [pane.threadId] : [],
    )
    .join("\n");
  return useMemo(
    () => ({
      available: !isCompact,
      focusedThreadId,
      otherPaneThreadIds: new Set(
        otherPaneThreadIdsKey === "" ? [] : otherPaneThreadIdsKey.split("\n"),
      ),
    }),
    [focusedThreadId, isCompact, otherPaneThreadIdsKey],
  );
}

function acceptsNewThreads(
  environment: PluginThreadActionTarget["environment"],
): environment is NonNullable<PluginThreadActionTarget["environment"]> {
  return (
    environment !== null &&
    environment.path !== null &&
    environment.hostLifecycle === "active" &&
    (environment.status === "ready" || environment.status === "provisioning")
  );
}

function afterMenuCloses(run: () => void): void {
  window.setTimeout(run, 0);
}

const tAction = (
  key: keyof typeof threadActionsI18n.catalog.en & string,
  params?: Readonly<Record<string, string | number>>,
) => threadActionsI18n.translate(getDocumentLocale(), key, params);

function describeThreadCount(count: number): string {
  return count === 1 ? tAction("oneThread") : tAction("manyThreads", { count });
}

async function runForEach(
  threads: readonly PluginThreadActionTarget[],
  run: (thread: PluginThreadActionTarget) => Promise<unknown>,
  fallbackMessage: string,
): Promise<void> {
  const results = await Promise.allSettled(threads.map(run));
  const failure = results.find((result) => result.status === "rejected");
  if (failure !== undefined) {
    experimental_showErrorToast({ error: failure.reason, fallbackMessage });
  }
}

type ParentNotifications = PluginThreadActionTarget["parentNotifications"];

const PARENT_NOTIFICATIONS_LABELS = {
  auto: "Auto",
  stuck: "When stuck",
  off: "Off",
} satisfies Record<ParentNotifications, string>;

function isParentNotifications(
  value: string | undefined,
): value is ParentNotifications {
  return (
    value !== undefined && Object.hasOwn(PARENT_NOTIFICATIONS_LABELS, value)
  );
}

const PARENT_NOTIFICATIONS_VALUES = Object.keys(
  PARENT_NOTIFICATIONS_LABELS,
).filter(isParentNotifications);

function parentNotificationsAction(
  threads: readonly PluginThreadActionTarget[],
  children: readonly PluginThreadActionTarget[],
  sdk: PluginThreadActionItemInput<unknown>["sdk"],
): PluginThreadAction | null {
  const [first] = children;
  if (first === undefined) return null;
  const shared = children.every(
    (thread) => thread.parentNotifications === first.parentNotifications,
  )
    ? first.parentNotifications
    : null;
  const parentLabels: Record<ParentNotifications, string> = {
    auto: tAction("auto"),
    stuck: tAction("whenStuck"),
    off: tAction("off"),
  };
  return {
    label: tAction("notifyParent"),
    detail: shared === null ? tAction("mixed") : parentLabels[shared],
    icon: "Megaphone02",
    choices: {
      ...(children.length < threads.length
        ? {
            hint: tAction("appliesToWithParent", {
              threads: describeThreadCount(children.length),
            }),
          }
        : {}),
      items: PARENT_NOTIFICATIONS_VALUES.map((parentNotifications) => ({
        id: parentNotifications,
        label: parentLabels[parentNotifications],
        selected: parentNotifications === shared,
      })),
    },
    run: async ({ value }) => {
      if (!isParentNotifications(value)) return;
      const parentNotifications = value;
      await runForEach(
        children.filter(
          (thread) => thread.parentNotifications !== parentNotifications,
        ),
        (thread) =>
          sdk.threads.update({
            threadId: thread.id,
            parentNotifications,
          }),
        children.length === 1
          ? tAction("failedParentSingle")
          : tAction("failedParentMany"),
      );
    },
  };
}

function childThreads(
  threads: readonly PluginThreadActionTarget[],
): PluginThreadActionTarget[] {
  return threads.filter((thread) => thread.parentThreadId !== null);
}

export default definePluginApp((app) => {
  app.slots.experimental_threadAction({
    id: "split",
    group: GROUPS.open,
    order: 10,
    title: "Open in split",
    icon: "Columns2",
    useData: useSplitAvailability,
    item: ({ thread, data, navigate }) =>
      !data.available || data.focusedThreadId === thread.id
        ? null
        : {
            label: data.otherPaneThreadIds.has(thread.id)
              ? tAction("focusSplit")
              : tAction("openInSplit"),
            icon: "Columns2",
            run: () => navigate.toThread(thread.id, { split: true }),
          },
  });
  app.slots.experimental_threadAction({
    id: "newThreadInEnvironment",
    group: GROUPS.open,
    order: 30,
    title: "New thread in environment",
    icon: "MessageSquarePlus",
    useData: useIsCompactViewport,
    item: ({ thread, data: isCompact, navigate }) => {
      const environment = thread.environment;
      if (!isCompact || !acceptsNewThreads(environment)) return null;
      return {
        label: tAction("newThreadInEnvironment"),
        icon: "MessageSquarePlus",
        run: () =>
          navigate.toCompose({
            projectId: thread.projectId,
            environmentId: environment.id,
            placement: {
              sectionId: thread.sectionId,
              pinned: thread.pinnedAt !== null,
            },
            focusPrompt: true,
          }),
      };
    },
  });
  app.slots.experimental_threadAction({
    id: "copyLink",
    group: GROUPS.open,
    order: 20,
    title: "Copy link",
    icon: "Copy",
    item: ({ thread, navigate }) => ({
      label: tAction("copyLink"),
      icon: "Copy",
      run: async () => {
        const url = new URL(
          navigate.experimental_threadHref(thread.id),
          window.location.origin,
        ).toString();
        if (await experimental_copyToClipboard({ text: url })) {
          toast.success(tAction("threadLinkCopied"));
        } else {
          toast.error(tAction("failedCopyLink"));
        }
      },
    }),
  });
  app.slots.experimental_threadAction({
    id: "read",
    group: GROUPS.state,
    order: 30,
    title: "Mark read / unread",
    icon: "MailOpen",
    item: ({ thread, sdk }) => ({
      label: thread.isUnread ? tAction("markRead") : tAction("markUnread"),
      icon: thread.isUnread ? "MailOpen" : "Mail",
      run: async () => {
        try {
          if (thread.isUnread) {
            await sdk.threads.markRead({ threadId: thread.id });
          } else {
            await sdk.threads.markUnread({ threadId: thread.id });
          }
        } catch (error) {
          experimental_showErrorToast({
            error,
            fallbackMessage: thread.isUnread
              ? tAction("failedMarkRead")
              : tAction("failedMarkUnread"),
          });
        }
      },
    }),
    experimental_bulkItem: ({ threads, sdk }) => {
      const anyUnread = threads.some((thread) => thread.isUnread);
      return {
        label: anyUnread ? tAction("markRead") : tAction("markUnread"),
        icon: anyUnread ? "MailOpen" : "Mail",
        run: () =>
          runForEach(
            threads,
            (thread) =>
              anyUnread
                ? sdk.threads.markRead({ threadId: thread.id })
                : sdk.threads.markUnread({ threadId: thread.id }),
            anyUnread
              ? tAction("failedMarkThreadsRead")
              : tAction("failedMarkThreadsUnread"),
          ),
      };
    },
  });
  app.slots.experimental_threadAction({
    id: "pin",
    group: GROUPS.state,
    order: 20,
    title: "Pin",
    icon: "Pin",
    item: ({ thread, sdk }) => {
      const isPinned = thread.pinnedAt !== null;
      if (thread.isHidden && !isPinned) return null;
      return {
        label: isPinned ? tAction("unpin") : tAction("pin"),
        icon: isPinned ? "PinOff" : "Pin",
        run: async () => {
          try {
            if (isPinned) {
              await sdk.threads.unpin({ threadId: thread.id });
            } else {
              await sdk.threads.pin({ threadId: thread.id });
            }
          } catch (error) {
            experimental_showErrorToast({
              error,
              fallbackMessage: isPinned
                ? tAction("failedUnpin")
                : tAction("failedPin"),
            });
          }
        },
      };
    },
    experimental_bulkItem: ({ threads, sdk }) => {
      const allPinned = threads.every((thread) => thread.pinnedAt !== null);
      return {
        label: allPinned ? tAction("unpin") : tAction("pin"),
        icon: allPinned ? "PinOff" : "Pin",
        run: async () => {
          if (allPinned) {
            await runForEach(
              threads,
              (thread) => sdk.threads.unpin({ threadId: thread.id }),
              tAction("failedUnpinMany"),
            );
            return;
          }
          try {
            for (const thread of threads
              .filter((candidate) => candidate.pinnedAt === null)
              .reverse()) {
              await sdk.threads.pin({ threadId: thread.id });
            }
          } catch (error) {
            experimental_showErrorToast({
              error,
              fallbackMessage: tAction("failedPinMany"),
            });
          }
        },
      };
    },
  });
  app.slots.experimental_threadAction({
    id: "parentNotifications",
    group: GROUPS.state,
    order: 60,
    title: "Notify parent",
    icon: "Megaphone02",
    item: ({ thread, sdk }) =>
      parentNotificationsAction([thread], childThreads([thread]), sdk),
    experimental_bulkItem: ({ threads, sdk }) =>
      parentNotificationsAction(threads, childThreads(threads), sdk),
  });
  app.slots.experimental_threadAction({
    id: "rename",
    group: GROUPS.organize,
    order: 10,
    title: "Rename",
    icon: "Edit",
    item: ({ thread }) => ({
      label: tAction("rename"),
      icon: "Edit",
      run: ({ requestRename }) => requestRename(thread.id),
    }),
  });
  app.slots.experimental_threadAction({
    id: "regenerateTitle",
    group: GROUPS.organize,
    order: 20,
    title: "Regenerate title",
    icon: "RotateCcw",
    item: ({ thread, sdk }) => ({
      label: tAction("regenerateTitle"),
      icon: "RotateCcw",
      run: async () => {
        const toastId = toast.loading(tAction("regeneratingTitle"));
        try {
          await sdk.threads.experimental_regenerateTitle({
            threadId: thread.id,
          });
          toast.dismiss(toastId);
        } catch (error) {
          toast.dismiss(toastId);
          experimental_showErrorToast({
            error,
            fallbackMessage: tAction("failedRegenerateTitle"),
          });
        }
      },
    }),
  });
  app.slots.experimental_threadAction({
    id: "archive",
    group: GROUPS.lifecycle,
    title: "Archive",
    icon: "Archive",
    item: ({ thread, sdk, threadRequests }) => {
      const isArchived = thread.archivedAt !== null;
      return {
        label: isArchived ? tAction("unarchive") : tAction("archive"),
        icon: isArchived ? "ArchiveRestore" : "Archive",
        run: async () => {
          if (!isArchived) {
            afterMenuCloses(
              () => void threadRequests.requestArchive([thread.id]),
            );
            return;
          }
          try {
            await sdk.threads.unarchive({ threadId: thread.id });
          } catch (error) {
            experimental_showErrorToast({
              error,
              fallbackMessage: tAction("failedUnarchive"),
            });
          }
        },
      };
    },
    experimental_bulkItem: ({ threads, sdk, threadRequests }) => {
      const active = threads.filter((thread) => thread.archivedAt === null);
      if (active.length > 0) {
        return {
          label: tAction("archiveMany", {
            threads: describeThreadCount(active.length),
          }),
          icon: "Archive",
          run: () =>
            afterMenuCloses(
              () =>
                void threadRequests.requestArchive(
                  active.map((thread) => thread.id),
                ),
            ),
        };
      }
      return {
        label: tAction("unarchiveMany", {
          threads: describeThreadCount(threads.length),
        }),
        icon: "ArchiveRestore",
        run: async () => {
          try {
            for (const thread of threads) {
              await sdk.threads.unarchive({ threadId: thread.id });
            }
          } catch (error) {
            experimental_showErrorToast({
              error,
              fallbackMessage: tAction("failedUnarchiveMany"),
            });
          }
        },
      };
    },
  });
  app.slots.experimental_threadAction({
    id: "delete",
    group: GROUPS.lifecycle,
    title: "Delete",
    icon: "Trash2",
    item: ({ thread, threadRequests }) => ({
      label: tAction("delete"),
      icon: "Trash2",
      variant: "destructive",
      run: () =>
        afterMenuCloses(() => void threadRequests.requestDelete([thread.id])),
    }),
    experimental_bulkItem: ({ threads, threadRequests }) => ({
      label: tAction("deleteMany", {
        threads: describeThreadCount(threads.length),
      }),
      icon: "Trash2",
      variant: "destructive",
      run: () =>
        afterMenuCloses(
          () =>
            void threadRequests.requestDelete(
              threads.map((thread) => thread.id),
            ),
        ),
    }),
  });
});
