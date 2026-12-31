import { useMemo, useState } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import {
  buildSectionThreadList,
  type ThreadComparator,
} from "../model/project-thread-groups.js";
import { ThreadTreeNodeRow } from "./ProjectRow.js";
import { TopLevelSidebarSection } from "./TopLevelSidebarSection.js";
import { threadListI18n } from "../i18n.js";

export function AutomationThreadsSection({
  threads,
  compareThreads,
  selectedThreadId,
  collapsedThreadIds,
  collapsedEnvironmentIds,
  onProjectSelect,
  onToggleThreadCollapsed,
  onToggleEnvironmentCollapsed,
}: {
  threads: readonly PluginSidebarThread[];
  compareThreads: ThreadComparator;
  selectedThreadId?: string;
  collapsedThreadIds: Set<string>;
  collapsedEnvironmentIds: Set<string>;
  onProjectSelect?: () => void;
  onToggleThreadCollapsed: (threadId: string) => void;
  onToggleEnvironmentCollapsed: (environmentId: string) => void;
}) {
  const { t } = threadListI18n.useI18n();
  const containsSelected =
    selectedThreadId !== undefined &&
    threads.some((thread) => thread.id === selectedThreadId);
  const selected = containsSelected ? selectedThreadId : null;
  const [disclosure, setDisclosure] = useState({
    selected,
    collapsed: !containsSelected,
  });
  if (disclosure.selected !== selected) {
    setDisclosure({
      selected,
      collapsed: containsSelected ? false : disclosure.collapsed,
    });
  }
  const collapsed = disclosure.collapsed;
  const items = useMemo(
    () =>
      buildSectionThreadList(
        threads.map((thread) => ({ ...thread, sectionId: null })),
        compareThreads,
      ),
    [threads, compareThreads],
  );
  if (threads.length === 0) return null;

  return (
    <div className="mb-4 max-md:pointer-coarse:mb-8">
      <TopLevelSidebarSection
        label={t("automations")}
        stickyHeader={false}
        collapsedThreads={threads}
        collapseControl={{
          isCollapsed: collapsed,
          onToggleCollapsed: () =>
            setDisclosure({ selected, collapsed: !collapsed }),
        }}
      >
        <div data-sidebar-sticky-section="" className="relative space-y-0.5">
          {items.map((item) =>
            item.kind === "thread" ? (
              <ThreadTreeNodeRow
                key={item.node.thread.id}
                projectId={item.node.thread.projectId}
                node={item.node}
                depthOffset={0}
                isEnvGrouped={false}
                selectedThreadId={selectedThreadId}
                collapsedThreadIds={collapsedThreadIds}
                collapsedEnvironmentIds={collapsedEnvironmentIds}
                onProjectSelect={onProjectSelect}
                onToggleThreadCollapsed={onToggleThreadCollapsed}
                onToggleEnvironmentCollapsed={onToggleEnvironmentCollapsed}
              />
            ) : null,
          )}
        </div>
      </TopLevelSidebarSection>
    </div>
  );
}
