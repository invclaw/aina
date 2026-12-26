// @vitest-environment jsdom

import { useState } from "react";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { afterEach, describe, expect, it, vi } from "vitest";
import { automationQueryClient } from "../automation-route.js";
import type {
  AutomationResponse,
  AutomationsForThreadsResponse,
  ThreadAutomationEntry,
} from "./rpc-types.js";

const app = await loadPluginApp(() => import("../app"));

afterEach(() => {
  cleanup();
  automationQueryClient.clear();
});

function automation(
  overrides: Partial<AutomationResponse> = {},
): AutomationResponse {
  return {
    id: "auto_1",
    projectId: "proj_1",
    name: "Check CI",
    enabled: true,
    trigger: { triggerType: "schedule", cron: "0 9 * * *", timezone: "UTC" },
    execution: {
      mode: "agent",
      prompt: "Check CI.",
      providerId: "claude",
      model: "claude-opus-5",
      reasoningLevel: "medium",
      permissionMode: "auto",
      environment: { type: "project-default" },
      targetThreadId: "thr_1",
    },
    origin: "agent",
    createdByThreadId: null,
    nextRunAt: null,
    lastRunAt: null,
    runCount: 0,
    lastRunStatus: null,
    lastRunThreadId: null,
    lastError: null,
    attentionState: null,
    attentionMessage: null,
    attentionUpdatedAt: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function makeSidebarThread(
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread {
  return {
    id: "thr_1",
    projectId: "proj_1",
    title: "Handle billing",
    href: "/projects/proj_1/threads/thr_1",
    status: "idle",
    runtimeStatus: "idle",
    isUnread: false,
    isArchived: false,
    isPinned: false,
    isHidden: false,
    hasPendingInteraction: false,
    originPluginId: null,
    parentThreadId: null,
    sectionId: null,
    environment: null,
    experimental_workEnvironmentIds: [],
    providerId: "antigravity",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    lastReadAt: 1_700_000_000_000,
    latestAttentionAt: 1_700_000_000_000,
    archivedAt: null,
    pinnedAt: null,
    experimental_statusChangedAt: 1_700_000_000_000,
    queuedWork: "none",
    activity: {
      workflows: 0,
      backgroundAgents: 0,
      backgroundCommands: 0,
      planMode: 0,
    },
    ...overrides,
  } as PluginSidebarThread;
}

describe("automations thread Info section and context card", () => {
  it("lists target, created, and run-linked automations, refreshes on run signals, clears attention, and opens detail", async () => {
    const section = app.threadInfoSections[0];
    if (section === undefined) throw new Error("missing Info section");
    let entries: ThreadAutomationEntry[] = [];
    const clearCalls: unknown[] = [];
    const slot = renderSlot(
      section,
      { threadId: "thr_1", projectId: "proj_1", environment: null },
      {
        rpc: {
          automations_for_threads: (): AutomationsForThreadsResponse => ({
            threads: entries.length > 0 ? { thr_1: entries } : {},
          }),
          automations_set_attention: (input) => {
            clearCalls.push(input);
            entries = entries.map((entry) =>
              entry.automation.id === "auto_script" &&
              !("problem" in entry.automation)
                ? {
                    ...entry,
                    automation: {
                      ...entry.automation,
                      attentionState: null,
                      attentionMessage: null,
                      attentionUpdatedAt: null,
                    },
                  }
                : entry,
            );
            return automation({
              id: "auto_script",
              projectId: "proj_other",
              name: "Watch pipeline",
            });
          },
        },
      },
    );

    await waitFor(() => {
      expect(slot.inspection.rpcCalls).toEqual([
        { method: "automations_for_threads", input: { threadIds: ["thr_1"] } },
      ]);
    });
    expect(screen.queryByRole("region", { name: "Automations" })).toBeNull();

    entries = [
      {
        automation: automation({
          id: "auto_done",
          trigger: { triggerType: "once", runAt: 1_700_000_000_000 },
          enabled: false,
          runCount: 1,
          lastRunStatus: "succeeded",
        }),
        relations: ["target"],
      },
      {
        automation: automation({
          id: "auto_script",
          projectId: "proj_other",
          name: "Watch pipeline",
          execution: {
            mode: "script",
            scriptFile: "watch.py",
            timeoutMs: 60_000,
            workingDirectory: { type: "automation-storage" },
          },
          createdByThreadId: "thr_1",
          attentionState: "needs-attention",
          attentionMessage: "Pipeline blocked on approval stage",
          attentionUpdatedAt: 1_700_000_001_000,
        }),
        relations: ["created"],
      },
    ];
    await slot.behavior.emitRealtime("automations", {
      projectId: "proj_other",
      kind: "automation-runs-changed",
    });

    expect(
      await screen.findByRole("region", { name: "Automations" }),
    ).toBeTruthy();
    expect(screen.getByText("Watch pipeline")).toBeTruthy();
    expect(screen.getByText("Needs attention")).toBeTruthy();
    expect(screen.getByText("Created here")).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Mark handled" }));
    await waitFor(() => {
      expect(clearCalls).toEqual([
        {
          projectId: "proj_other",
          automationId: "auto_script",
          state: null,
          message: null,
        },
      ]);
    });

    fireEvent.click(screen.getByRole("button", { name: "Watch pipeline" }));
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "toPluginPanel",
        path: "automations",
        options: { subPath: "proj_other/auto_script" },
      },
    ]);
  });

  it("registers a thread context card section showing linked automations", async () => {
    const contextItem = app.threadContextItems.find(
      (item) => item.id === "automations",
    );
    const CardSection =
      contextItem?.card?.kind === "section"
        ? contextItem.card.component
        : undefined;
    if (CardSection === undefined) {
      throw new Error("missing automations context card section");
    }
    const slot = renderSlot(
      { component: CardSection },
      { threadId: "thr_1", projectId: "proj_1", environment: null },
      {
        rpc: {
          automations_for_threads: (): AutomationsForThreadsResponse => ({
            threads: {
              thr_1: [
                {
                  automation: automation({
                    id: "auto_run",
                    name: "Nightly audit",
                    lastRunStatus: "running",
                  }),
                  relations: ["run"],
                },
              ],
            },
          }),
        },
      },
    );

    expect(await screen.findByText("Nightly audit")).toBeTruthy();
    expect(screen.getByText("Running")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Nightly audit/ }));
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "toPluginPanel",
        path: "automations",
        options: { subPath: "proj_1/auto_run" },
      },
    ]);
  });
});

describe("sidebar before-project automation alarm badge", () => {
  const badgeRegistration = app.threadRowMetadata.find(
    (entry) => entry.id === "automation-status",
  );

  it("registers with placement before-project", () => {
    expect(badgeRegistration?.placement).toBe("before-project");
  });

  it("navigates directly on click for a single linked automation without bubbling to the row", () => {
    if (badgeRegistration === undefined) {
      throw new Error("missing automation-status registration");
    }
    const thread = makeSidebarThread();
    const rowClick = vi.fn();
    const slot = renderSlot(
      {
        component: () => (
          <div onClick={rowClick}>
            <badgeRegistration.component
              thread={thread}
              data={{
                thr_1: [
                  {
                    automation: automation({
                      id: "auto_watch",
                      projectId: "proj_1",
                      name: "Watch pipeline",
                      createdByThreadId: "thr_1",
                    }),
                    relations: ["created"],
                  },
                ],
              }}
            />
          </div>
        ),
      },
      {},
    );

    const button = screen.getByRole("button", {
      name: "Open automation Watch pipeline",
    });
    expect(button.getAttribute("data-automation-row-badge")).toBe("scheduled");

    fireEvent.click(button);
    expect(rowClick).not.toHaveBeenCalled();
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "toPluginPanel",
        path: "automations",
        options: { subPath: "proj_1/auto_watch" },
      },
    ]);
  });

  it("renders distinct states (needs-attention, failed, running, triggered) and hides inactive read automations", () => {
    if (badgeRegistration === undefined) {
      throw new Error("missing automation-status registration");
    }
    const thread = makeSidebarThread({ lastReadAt: 1_700_000_000_000 });

    const cases: Array<{
      expected: string | null;
      override: Partial<AutomationResponse>;
    }> = [
      {
        expected: "needs-attention",
        override: {
          attentionState: "needs-attention",
          attentionMessage: "Needs sign-off",
        },
      },
      {
        expected: "failed",
        override: { lastRunStatus: "failed", lastError: "Exit 1" },
      },
      {
        expected: "running",
        override: { lastRunStatus: "running" },
      },
      {
        expected: "triggered",
        override: {
          enabled: false,
          lastRunStatus: "succeeded",
          lastRunAt: 1_700_000_010_000,
        },
      },
      {
        expected: null,
        override: {
          enabled: false,
          lastRunStatus: "succeeded",
          lastRunAt: 1_699_000_000_000,
        },
      },
    ];

    for (const testCase of cases) {
      cleanup();
      renderSlot(badgeRegistration, {
        thread,
        data: {
          thr_1: [
            {
              automation: automation(testCase.override),
              relations: ["created"],
            },
          ],
        },
      });
      const badge = document.querySelector("[data-automation-row-badge]");
      expect(badge?.getAttribute("data-automation-row-badge") ?? null).toBe(
        testCase.expected,
      );
    }
  });

  it("opens a popover listing all linked automations when a thread has multiple", async () => {
    if (badgeRegistration === undefined) {
      throw new Error("missing automation-status registration");
    }
    const thread = makeSidebarThread();
    const slot = renderSlot(badgeRegistration, {
      thread,
      data: {
        thr_1: [
          {
            automation: automation({
              id: "auto_1",
              projectId: "proj_1",
              name: "Hourly check",
              enabled: true,
            }),
            relations: ["created"],
          },
          {
            automation: automation({
              id: "auto_2",
              projectId: "proj_2",
              name: "Pipeline watchdog",
              attentionState: "needs-attention",
              attentionMessage: "Blocked at stage 3",
            }),
            relations: ["created"],
          },
        ],
      },
    });

    const trigger = screen.getByRole("button", {
      name: "View 2 linked automations",
    });
    expect(trigger.getAttribute("data-automation-row-badge")).toBe(
      "needs-attention",
    );

    fireEvent.click(trigger);
    expect(await screen.findByText("Pipeline watchdog")).toBeTruthy();
    expect(screen.getByText("Blocked at stage 3")).toBeTruthy();
    expect(screen.getByText("Hourly check")).toBeTruthy();

    fireEvent.click(screen.getByText("Pipeline watchdog"));
    expect(slot.inspection.navigateCalls).toEqual([
      {
        method: "toPluginPanel",
        path: "automations",
        options: { subPath: "proj_2/auto_2" },
      },
    ]);
  });

  it("hides idle scheduled badges on run-only spawned threads while keeping active/attention/triggered states", () => {
    if (badgeRegistration === undefined) {
      throw new Error("missing automation-status registration");
    }
    const readThread = makeSidebarThread({ lastReadAt: 1_700_000_050_000 });
    renderSlot(badgeRegistration, {
      thread: readThread,
      data: {
        thr_1: [
          {
            automation: automation({
              enabled: true,
              lastRunStatus: "succeeded",
              lastRunAt: 1_700_000_000_000,
            }),
            relations: ["run"],
          },
        ],
      },
    });
    expect(document.querySelector("[data-automation-row-badge]")).toBeNull();

    cleanup();
    const unreadThread = makeSidebarThread({ lastReadAt: 1_699_000_000_000 });
    renderSlot(badgeRegistration, {
      thread: unreadThread,
      data: {
        thr_1: [
          {
            automation: automation({
              enabled: true,
              lastRunStatus: "succeeded",
              lastRunAt: 1_700_000_000_000,
            }),
            relations: ["run"],
          },
        ],
      },
    });
    expect(
      document
        .querySelector("[data-automation-row-badge]")
        ?.getAttribute("data-automation-row-badge"),
    ).toBe("triggered");
  });

  it("loads sidebar links once via automations_thread_links without refetching on unrelated thread churn", async () => {
    const useData = badgeRegistration?.useData;
    if (useData === undefined) {
      throw new Error("missing automation-status useData");
    }
    const useBadgeData = useData;
    function CollectorHarness() {
      const [threads, setThreads] = useState<PluginSidebarThread[]>(() => [
        makeSidebarThread({ id: "thr_1" }),
      ]);
      const result = useBadgeData({ threads });
      return (
        <div>
          <span data-testid="thread-count">{threads.length}</span>
          <span data-testid="links-count">
            {Object.keys(result ?? {}).length}
          </span>
          <button
            type="button"
            data-testid="add-unrelated"
            onClick={() =>
              setThreads((prev) => [
                ...prev,
                makeSidebarThread({ id: "thr_unrelated_2" }),
              ])
            }
          >
            Add
          </button>
        </div>
      );
    }
    const slot = renderSlot(
      {
        component: CollectorHarness,
      },
      {},
      {
        rpc: {
          automations_thread_links: (): AutomationsForThreadsResponse => ({
            threads: {
              thr_1: [
                {
                  automation: automation({ createdByThreadId: "thr_1" }),
                  relations: ["created"],
                },
              ],
            },
          }),
        },
      },
    );
    await waitFor(() => {
      expect(screen.getByTestId("links-count").textContent).toBe("1");
    });
    expect(slot.inspection.rpcCalls).toEqual([
      { method: "automations_thread_links", input: null },
    ]);

    fireEvent.click(screen.getByTestId("add-unrelated"));
    await waitFor(() => {
      expect(screen.getByTestId("thread-count").textContent).toBe("2");
    });
    expect(screen.getByTestId("links-count").textContent).toBe("1");
    expect(slot.inspection.rpcCalls).toHaveLength(1);
  });
});
