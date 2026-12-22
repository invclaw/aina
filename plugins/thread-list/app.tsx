import {
  mountActivityMotion,
  MotionSettings,
} from "./app/preferences/activity-motion.js";
import { SideChatsSync, SideChatsPanel } from "./app/model/side-chats.js";
import { SessionSyncMonitor } from "./app/model/session-sync.js";
import {
  definePluginApp,
  type PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import { CompactViewportOverrideProvider } from "@/components/ui/hooks/use-compact-viewport";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PreferencesSync } from "./app/preferences/PreferencesSync.js";
import { ProjectList } from "./app/list/ProjectList.js";
import { moveThreadAction } from "./app/rows/moveThreadAction.js";
import { ThreadSelectionProvider } from "./app/selection/threadSelection.js";
import { SidebarScrollAreaProvider } from "./app/ui/sidebar.js";

function ThreadList({
  activeThreadId,
  isCompactViewport,
  onNavigate,
  experimental_scrollElement,
}: PluginThreadListProps) {
  return (
    <CompactViewportOverrideProvider isCompactViewport={isCompactViewport}>
      <SidebarScrollAreaProvider scrollElement={experimental_scrollElement}>
        <TooltipProvider>
          <PreferencesSync />
          <SideChatsSync />
          <SessionSyncMonitor activeThreadId={activeThreadId} />
          <ThreadSelectionProvider activeThreadId={activeThreadId}>
            <ProjectList
              activeThreadId={activeThreadId}
              onProjectSelect={onNavigate}
              revealOnRoute
            />
          </ThreadSelectionProvider>
        </TooltipProvider>
      </SidebarScrollAreaProvider>
    </CompactViewportOverrideProvider>
  );
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "thread-activity-motion",
    mount: mountActivityMotion,
  });
  app.slots.settingsSection({
    id: "motion",
    title: "This device",
    component: MotionSettings,
  });
  app.slots.experimental_threadList({
    id: "thread-list",
    title: "Thread list",
    description:
      "Pinned threads, custom sections, projects, machines, and nested threads.",
    component: ThreadList,
  });
  app.slots.experimental_threadAction(moveThreadAction);
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "action",
    id: "side-chats",
    title: "Side chats",
    icon: "SideChat",
    component: SideChatsPanel,
    layout: "flush",
  });
});
