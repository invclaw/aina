import { useCallback, useMemo, useState } from "react";
import {
  type ExperimentalThreadInfoProps,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk";
import {
  experimental_DetailRow as DetailRow,
  experimental_InfoList as InfoList,
  experimental_InfoSection as InfoSection,
  experimental_resolveThreadStatus as resolveThreadStatus,
  experimental_showErrorToast as showErrorToast,
  experimental_ThreadStatusGlyph as ThreadStatusGlyph,
  experimental_ThreadTitleText as ThreadTitle,
  experimental_useThread as useThread,
  experimental_useSidebarThreads as useSidebarThreads,
  useSdk,
  useSidebarThreadDraft,
  useSidebarThreadRowStatus,
  UrlLink,
} from "@get-bb/plugin-sdk/app";
import { Icon, type IconName } from "@bb/shared-ui/icon";
import { InfoListRow, InfoRowTime } from "@bb/shared-ui/info-list-row";
import { OptionPicker } from "@bb/shared-ui/option-picker";
import { ThreadUnarchiveButton } from "@bb/shared-ui/thread-unarchive-button";
import {
  createSharedTranslator,
  getDocumentLocale,
} from "@bb/shared-ui/lib/document-locale";
import DirectoryRow from "../thread-info/directory-row";
import EnvironmentRow from "../thread-info/environment-row";
import ParentRow from "../thread-info/parent-row";
import ThreadStorageSection from "../thread-info/thread-storage-section";

const threadInfoI18n = createSharedTranslator(
  "core-contributions-thread-info-entries",
  {
    en: {
      autoLabel: "Auto",
      autoDesc: "Every finished turn, failure, and blocker",
      stuckLabel: "When stuck",
      stuckDesc: "Only failures, interruptions, and blockers",
      offLabel: "Off",
      offDesc: "Never",
      notifyParent: "Notify parent",
      failedParentNotifications: "Failed to change parent notifications.",
      project: "Project",
      environment: "Environment",
      notCreated: "Not created",
      provisioningFailed: "· provisioning failed",
      failedToUnarchive: "Failed to unarchive thread.",
      archived: "Archived",
      threadFallback: "Thread {id}",
      childThreads: "Child threads",
      forks: "Forks",
    },
  },
);

function ParentNotificationsRow({ threadId }: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { thread } = useThread(threadId);
  const sdk = useSdk();
  const [isPending, setIsPending] = useState(false);
  const options = useMemo(
    () =>
      [
        {
          value: "auto",
          label: t("autoLabel"),
          description: t("autoDesc"),
        },
        {
          value: "stuck",
          label: t("stuckLabel"),
          description: t("stuckDesc"),
        },
        { value: "off", label: t("offLabel"), description: t("offDesc") },
      ] as const,
    [t],
  );
  if (thread === null || thread.parentThreadId === null) return null;
  return (
    <DetailRow icon="Megaphone02" label={t("notifyParent")}>
      <OptionPicker
        label={t("notifyParent")}
        value={thread.parentNotifications}
        options={options}
        className="-mx-1 h-5 rounded-sm font-normal text-foreground hover:bg-state-hover data-[state=open]:bg-state-hover"
        caretClassName="size-3"
        disabled={isPending}
        showChevronWhenDisabled
        onChange={(parentNotifications) => {
          setIsPending(true);
          sdk.threads
            .update({ threadId: thread.id, parentNotifications })
            .catch((error: unknown) => {
              showErrorToast({
                error,
                fallbackMessage: t("failedParentNotifications"),
              });
            })
            .finally(() => setIsPending(false));
        }}
      />
    </DetailRow>
  );
}

function ProjectRow({ projectId }: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { projects } = useSidebarThreads({
    experimental_paginateActive: true,
  });
  const projectName = projects.find(
    (project) => project.id === projectId,
  )?.name;
  if (!projectName) return null;
  return (
    <DetailRow icon="Folder" label={t("project")}>
      <span className="block min-w-0 truncate" title={projectName}>
        {projectName}
      </span>
    </DetailRow>
  );
}

function EnvironmentProvisioningFailureRow({
  threadId,
}: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { thread } = useThread(threadId);
  if (
    thread === null ||
    thread.runtime.failure !== "provisioning" ||
    thread.environmentId !== null
  ) {
    return null;
  }
  return (
    <DetailRow icon="AlertTriangle" label={t("environment")}>
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 truncate">{t("notCreated")}</span>
        <span className="shrink-0 text-muted-foreground">
          {t("provisioningFailed")}
        </span>
      </span>
    </DetailRow>
  );
}

function ArchivedRow({ threadId }: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { thread } = useThread(threadId);
  const sdk = useSdk();
  const [isPending, setIsPending] = useState(false);
  const onUnarchive = useCallback(() => {
    setIsPending(true);
    sdk.threads
      .unarchive({ threadId })
      .catch((error: unknown) => {
        showErrorToast({
          error,
          fallbackMessage: t("failedToUnarchive"),
        });
      })
      .finally(() => setIsPending(false));
  }, [sdk, t, threadId]);
  if (thread === null || thread.archivedAt === null) return null;
  return (
    <DetailRow icon="Archive" label={t("archived")}>
      <span className="block truncate">
        <ThreadUnarchiveButton
          isPending={isPending}
          onUnarchive={onUnarchive}
        />
      </span>
    </DetailRow>
  );
}

function RelatedThreadGlyph({
  thread,
  idleIcon,
}: {
  thread: PluginSidebarThread;
  idleIcon: IconName | null;
}) {
  const { hasUnsubmittedDraft } = useSidebarThreadDraft(thread.id);
  const rowStatus = useSidebarThreadRowStatus(thread.id);
  const { indicator } = resolveThreadStatus({
    thread,
    hiddenThreads: [],
    hasUnsubmittedDraft,
    rowStatus,
  });
  if (indicator === "none" && rowStatus === null) {
    return idleIcon === null ? null : (
      <Icon name={idleIcon} aria-hidden="true" />
    );
  }
  return (
    <ThreadStatusGlyph
      indicator={indicator}
      rowStatus={rowStatus}
      size="compact"
    />
  );
}

function rawDisplayTitle(thread: PluginSidebarThread): string {
  if (thread.title && thread.title.trim().length > 0) return thread.title;
  if (thread.titleFallback && thread.titleFallback.trim().length > 0) {
    return thread.titleFallback;
  }
  return threadInfoI18n.translate(getDocumentLocale(), "threadFallback", {
    id: thread.id.slice(0, 8),
  });
}

function RelatedThreadsSection({
  label,
  threads,
  idleIcon,
}: {
  label: string;
  threads: readonly PluginSidebarThread[];
  idleIcon: IconName | null;
}) {
  if (threads.length === 0) return null;
  return (
    <InfoSection label={label} count={threads.length}>
      <InfoList
        items={threads}
        getKey={(relatedThread) => relatedThread.id}
        renderItem={(relatedThread) => {
          const title = rawDisplayTitle(relatedThread);
          return (
            <InfoListRow
              leading={
                <span className="flex items-center text-subtle-foreground [&_[data-icon-root]]:size-3">
                  <RelatedThreadGlyph
                    thread={relatedThread}
                    idleIcon={idleIcon}
                  />
                </span>
              }
              name={<ThreadTitle title={title} />}
              title={title}
              target={{
                kind: "custom",
                render: (primary) => (
                  <UrlLink
                    href={relatedThread.href}
                    title={primary.title}
                    className={primary.className}
                  >
                    {primary.children}
                  </UrlLink>
                ),
              }}
              trailing={<InfoRowTime timestamp={relatedThread.updatedAt} />}
            />
          );
        }}
      />
    </InfoSection>
  );
}

function ChildThreadsSection({
  projectId,
  threadId,
}: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { threads } = useSidebarThreads({
    experimental_projectFilter: { projectId, parentThreadId: threadId },
  });
  const children = threads.filter(
    (thread) => thread.originKind === null && !thread.isHidden,
  );
  return (
    <RelatedThreadsSection
      label={t("childThreads")}
      threads={children}
      idleIcon="ChildThread"
    />
  );
}

function ForksSection({ projectId, threadId }: ExperimentalThreadInfoProps) {
  const { t } = threadInfoI18n.useTranslate();
  const { threads } = useSidebarThreads({
    experimental_projectFilter: { projectId, sourceThreadId: threadId },
  });
  const forks = threads.filter(
    (thread) => thread.originKind === "fork" && !thread.isHidden,
  );
  return (
    <RelatedThreadsSection label={t("forks")} threads={forks} idleIcon={null} />
  );
}

export default {
  ArchivedRow,
  ChildThreadsSection,
  DirectoryRow,
  EnvironmentProvisioningFailureRow,
  EnvironmentRow,
  ForksSection,
  ParentNotificationsRow,
  ParentRow,
  ProjectRow,
  ThreadStorageSection,
};
