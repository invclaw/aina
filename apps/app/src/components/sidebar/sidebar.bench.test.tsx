// @vitest-environment jsdom

import { writeFileSync } from "node:fs";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ThreadListEntry } from "@bb/domain";
import type { SidebarBootstrapResponse } from "@bb/server-contract";
import { sidebarNavigationQueryKey } from "@/hooks/queries/query-keys";
import { updateCachedThreadListStatusState } from "@/hooks/cache-owners/query-cache";
import { ThreadRowMetadataCollectorsView } from "@/components/plugin/ThreadRowMetadataCollectorsView";
import { CORE_THREAD_ACTIONS } from "@/lib/thread-actions/core-thread-actions";
import { ThreadActionCollectors } from "@/lib/thread-actions/thread-action-registry";
import { removePluginSlotRegistrations } from "@/lib/plugin-slots";
import {
  loadPluginAppThreadRowMetadata,
  loadPluginThreadListReplacement,
  seedSidebarQueryClient,
  SidebarThreadListHarness,
  stubPluginRpcFetch,
} from "@/test/fixtures/sidebar-thread-list";
import { SidebarThreadListContent } from "./PluginThreadList";

const BENCH_ENABLED = process.env.BB_SIDEBAR_BENCH === "1";
const BENCH_SCENARIO = process.env.BB_SIDEBAR_BENCH_SCENARIO ?? "all";
const THREAD_COUNT = Number(process.env.BB_SIDEBAR_BENCH_THREADS ?? 3000);
const ITERATIONS = 5;

function rejectingSdk(path = "sdk"): unknown {
  const target = Object.assign(
    function sdkStub() {},
    path === "sdk" ? { subscribe: () => () => {} } : {},
  );
  return new Proxy(target, {
    apply: () => Promise.reject(new Error(`bench: ${path} is offline`)),
    get: (obj, key) => {
      if (key in obj) return Reflect.get(obj, key);
      return typeof key === "string" && key !== "then"
        ? rejectingSdk(`${path}.${key}`)
        : undefined;
    },
  });
}

vi.mock("@/lib/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sdk")>();
  return { ...actual, sdk: rejectingSdk() };
});

vi.mock("@/lib/ws", () => ({
  wsManager: new Proxy(
    {},
    {
      get: (_target, key) =>
        key === "onPluginSignal" ? () => () => {} : () => undefined,
    },
  ),
}));

const notificationListRequests: string[][] = [];
let automationLinksRequests = 0;

const CONFIGURED_NOTIFICATION_LEVELS = new Map(
  Array.from({ length: 100 }, (_, index) => [
    `thr_${index * 13}`,
    { own: index % 2 === 0 ? "muted" : "input-only", ancestorCap: null },
  ]),
);

const LINKED_AUTOMATIONS_BY_THREAD = Object.fromEntries(
  Array.from({ length: 100 }, (_, index) => {
    const threadId = `thr_${index * 13}`;
    const variant = index % 4;
    return [
      threadId,
      [
        {
          automation: {
            id: `auto_${index}`,
            projectId: `proj_${index % 40}`,
            name: `Automation ${index}`,
            enabled: true,
            trigger: {
              triggerType: "schedule",
              cron: "0 9 * * *",
              timezone: "UTC",
            },
            execution: {
              executionType: "agent",
              prompt: "Check status",
              agentId: null,
              model: null,
              effort: null,
              threadPolicy: "reuse",
              targetThreadId: threadId,
              environmentPolicy: "local",
              branchName: null,
              branchPrefix: null,
              baseBranch: null,
              hostId: null,
              cwd: null,
              environmentName: null,
              reuseStrategy: "existing-or-create",
              deleteWorktreeAfterRun: false,
            },
            origin: "human",
            createdByThreadId: threadId,
            environmentId: null,
            nextRunAt: 9_000_000,
            lastRunAt: 2_000_000,
            lastRunStatus:
              variant === 1
                ? "running"
                : variant === 2
                  ? "failed"
                  : "completed",
            lastRunThreadId: threadId,
            lastError: variant === 2 ? "Exit code 1" : null,
            attentionState: variant === 3 ? "needs-attention" : null,
            attentionMessage:
              variant === 3 ? "Please verify rollout status" : null,
            attentionUpdatedAt: variant === 3 ? 2_000_000 : null,
            runningRunId: variant === 1 ? `run_${index}` : null,
            createdAt: 1_000_000,
            updatedAt: 2_000_000,
          },
          relations: ["target", "created"],
        },
      ],
    ];
  }),
);

function stubNotificationRpcFetch(): void {
  stubPluginRpcFetch((method, body) => {
    let result: unknown = null;
    if (method === "listPreferences") {
      result = { preferences: {} };
    } else if (method === "automations_thread_links") {
      automationLinksRequests += 1;
      result = { threads: LINKED_AUTOMATIONS_BY_THREAD };
    } else if (method === "threadNotifications.list") {
      const { threadIds } = z
        .object({ threadIds: z.array(z.string()) })
        .parse(JSON.parse(body));
      notificationListRequests.push(threadIds);
      result = {
        threads: Object.fromEntries(
          threadIds.flatMap((id) => {
            const level = CONFIGURED_NOTIFICATION_LEVELS.get(id);
            return level === undefined ? [] : [[id, level]];
          }),
        ),
      };
    } else if (method === "threadNotifications.keyed") {
      const { keys } = z
        .object({ keys: z.array(z.string()) })
        .parse(JSON.parse(body));
      notificationListRequests.push(keys);
      result = Object.fromEntries(
        keys.map((id) => [
          id,
          CONFIGURED_NOTIFICATION_LEVELS.get(id) ?? {
            own: "inherit",
            ancestorCap: null,
          },
        ]),
      );
    } else if (method === "setPreference" || method === "resetPreference") {
      result = JSON.parse(body);
    }
    return {
      result,
      keyTags: Object.fromEntries(
        notificationListRequests.at(-1)?.map((id) => [id, [`thread:${id}`]]) ??
          [],
      ),
    };
  });
}

vi.mock("@/hooks/useLocalPathPicker", () => ({
  usePathPickerHost: () => ({ hostId: null, hostName: null }),
}));

vi.mock("@/components/project/ProjectActionsProvider", () => ({
  useProjectActions: () => ({
    requestRename: vi.fn(),
    requestDelete: vi.fn(),
    requestAddLocalPath: vi.fn(),
  }),
}));

vi.mock("@/components/thread/ThreadActionsProvider", () => ({
  useThreadActions: () => ({
    renameThreadAsync: vi.fn(async () => undefined),
    requestDelete: vi.fn(),
    archiveThreadAndChildren: vi.fn(),
    unarchiveThread: vi.fn(),
    togglePin: vi.fn(),
    toggleRead: vi.fn(),
  }),
}));

function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

async function measure(run: () => void): Promise<number> {
  const start = performance.now();
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return performance.now() - start;
}

const VIEWPORT_HEIGHT = 800;
const ROW_HEIGHT = 30;

function installViewport(): () => void {
  const originalObserver = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    root = null;
    rootMargin = "";
    thresholds = [];
  } as unknown as typeof IntersectionObserver;
  const heightDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.matches('[data-sidebar="content"]')
        ? VIEWPORT_HEIGHT
        : ROW_HEIGHT;
    },
  });
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  let wrapperOrder: Map<Element, number> = new Map();
  const wrapperIndex = (element: Element): number => {
    const cached = wrapperOrder.get(element);
    if (cached !== undefined) return cached;
    wrapperOrder = new Map();
    let index = 0;
    for (const wrapper of document.querySelectorAll(
      "[data-sidebar-windowed-item]",
    )) {
      wrapperOrder.set(wrapper, index);
      index += 1;
    }
    return wrapperOrder.get(element) ?? 0;
  };
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.matches('[data-sidebar="content"]')) {
      return new DOMRect(0, 0, 300, VIEWPORT_HEIGHT);
    }
    if (this.hasAttribute("data-sidebar-windowed-item")) {
      return new DOMRect(0, wrapperIndex(this) * ROW_HEIGHT, 300, ROW_HEIGHT);
    }
    return new DOMRect();
  };
  return () => {
    globalThis.IntersectionObserver = originalObserver;
    if (heightDescriptor) {
      Object.defineProperty(
        HTMLElement.prototype,
        "clientHeight",
        heightDescriptor,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
    }
    HTMLElement.prototype.getBoundingClientRect = originalRect;
  };
}

afterEach(cleanup);

interface BenchResults {
  list: string;
  threads: number;
  renderedRows: number;
  windowedItems: number;
  mountMs: number;
  statusPatchMs: number;
  membershipRefetchMs: number;
  pinMs: number;
  queryObservers: number;
  queryObserversPerRow: number;
}

async function runScenario(
  list: string,
  queryClient: QueryClient,
  body: ReactNode,
  beforeUnmount?: (container: HTMLElement) => void,
): Promise<BenchResults> {
  const restoreViewport = installViewport();
  const mountStart = performance.now();
  const rendered = render(
    <SidebarThreadListHarness queryClient={queryClient}>
      {body}
    </SidebarThreadListHarness>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const mountMs = performance.now() - mountStart;
  const renderedRows = rendered.container.querySelectorAll(
    "[data-sidebar-thread-id]",
  ).length;
  const windowedItems = rendered.container.querySelectorAll(
    "[data-sidebar-windowed-item]",
  ).length;
  expect(renderedRows).toBeGreaterThan(0);
  const queryObservers = queryClient
    .getQueryCache()
    .getAll()
    .reduce((total, query) => total + query.getObserversCount(), 0);

  const patchSamples: number[] = [];
  const refetchSamples: number[] = [];
  const pinSamples: number[] = [];
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    const targetId = `thr_${(iteration * 7) % THREAD_COUNT}`;
    patchSamples.push(
      await measure(() => {
        updateCachedThreadListStatusState(queryClient, targetId, {
          status: iteration % 2 === 0 ? "active" : "idle",
          runtime: {
            displayStatus: iteration % 2 === 0 ? "active" : "idle",
            failure: null,
          },
          activity: {
            activeWorkflowCount: 0,
            activeBackgroundAgentCount: 0,
            activeBackgroundCommandCount: 0,
            activePlanModeCount: 0,
          },
          latestAttentionAt: 5_000_000 + iteration,
          statusChangedAt: 5_000_000 + iteration,
          updatedAt: 5_000_000 + iteration,
        });
      }),
    );

    refetchSamples.push(
      await measure(() => {
        const current = queryClient.getQueryData<SidebarBootstrapResponse>(
          sidebarNavigationQueryKey(),
        )!;
        let touched = 0;
        const bump = (thread: ThreadListEntry): ThreadListEntry => {
          if (touched >= 50) return thread;
          touched += 1;
          return {
            ...thread,
            updatedAt: 6_000_000 + iteration * 100 + touched,
            latestAttentionAt: 6_000_000 + iteration * 100 + touched,
          };
        };
        queryClient.setQueryData(sidebarNavigationQueryKey(), {
          ...current,
          projects: current.projects.map((project) => ({
            ...project,
            threads: project.threads.map(bump),
          })),
          personalProject: {
            ...current.personalProject,
            threads: current.personalProject.threads.map(bump),
          },
        });
      }),
    );

    pinSamples.push(
      await measure(() => {
        const current = queryClient.getQueryData<SidebarBootstrapResponse>(
          sidebarNavigationQueryKey(),
        )!;
        const pinId = `thr_${(iteration * 11 + 1) % THREAD_COUNT}`;
        const flip = (thread: ThreadListEntry): ThreadListEntry =>
          thread.id === pinId && thread.parentThreadId === null
            ? {
                ...thread,
                pinnedAt: thread.pinnedAt === null ? 9_000_000 : null,
              }
            : thread;
        queryClient.setQueryData(sidebarNavigationQueryKey(), {
          ...current,
          projects: current.projects.map((project) => ({
            ...project,
            threads: project.threads.map(flip),
          })),
          personalProject: {
            ...current.personalProject,
            threads: current.personalProject.threads.map(flip),
          },
        });
      }),
    );
  }

  beforeUnmount?.(rendered.container);
  rendered.unmount();
  restoreViewport();
  const results: BenchResults = {
    list,
    threads: THREAD_COUNT,
    renderedRows,
    windowedItems,
    mountMs: Math.round(mountMs),
    statusPatchMs: Math.round(median(patchSamples)),
    membershipRefetchMs: Math.round(median(refetchSamples)),
    pinMs: Math.round(median(pinSamples)),
    queryObservers,
    queryObserversPerRow:
      Math.round((queryObservers / renderedRows) * 100) / 100,
  };
  process.stdout.write(`SIDEBAR_BENCH ${JSON.stringify(results)}\n`);
  return results;
}

describe.skipIf(!BENCH_ENABLED)("sidebar thread list benchmark", () => {
  const collected: BenchResults[] = [];

  it.skipIf(BENCH_SCENARIO !== "all" && BENCH_SCENARIO !== "plugin")(
    `mounts and updates the plugin list with ${THREAD_COUNT} threads`,
    { timeout: 180_000 },
    async () => {
      stubNotificationRpcFetch();
      const replacement = await loadPluginThreadListReplacement({
        withNotifications: true,
      });
      collected.push(
        await runScenario(
          "plugin",
          seedSidebarQueryClient(THREAD_COUNT),
          <>
            <ThreadActionCollectors
              coreRegistrations={CORE_THREAD_ACTIONS}
              requestRename={() => {}}
            />
            <SidebarThreadListContent
              replacement={replacement}
              onNavigate={() => {}}
            />
          </>,
        ),
      );
      const requestedIds = notificationListRequests.flat();
      expect(notificationListRequests.length).toBeGreaterThan(0);
      expect(new Set(requestedIds).size).toBe(requestedIds.length);
      process.stdout.write(
        `SIDEBAR_BENCH_NOTIFICATIONS ${JSON.stringify({
          listCalls: notificationListRequests.length,
          idsRequested: requestedIds.length,
        })}\n`,
      );
      vi.unstubAllGlobals();
    },
  );

  it.skipIf(
    BENCH_SCENARIO !== "all" && BENCH_SCENARIO !== "plugin+before-project",
  )(
    `mounts and updates the plugin list with ${THREAD_COUNT} threads and before-project automation badges`,
    { timeout: 180_000 },
    async () => {
      automationLinksRequests = 0;
      let renderedBadges = 0;
      stubNotificationRpcFetch();
      const replacement = await loadPluginThreadListReplacement({
        withNotifications: true,
      });
      await loadPluginAppThreadRowMetadata("automations");
      try {
        collected.push(
          await runScenario(
            "plugin+before-project",
            seedSidebarQueryClient(THREAD_COUNT),
            <>
              <ThreadRowMetadataCollectorsView />
              <ThreadActionCollectors
                coreRegistrations={CORE_THREAD_ACTIONS}
                requestRename={() => {}}
              />
              <SidebarThreadListContent
                replacement={replacement}
                onNavigate={() => {}}
              />
            </>,
            (container) => {
              renderedBadges = container.querySelectorAll(
                "[data-automation-row-badge]",
              ).length;
            },
          ),
        );
        expect(renderedBadges).toBeGreaterThan(0);
        expect(automationLinksRequests).toBe(1);
        process.stdout.write(
          `SIDEBAR_BENCH_AUTOMATIONS ${JSON.stringify({
            threadLinksCalls: automationLinksRequests,
            linkedThreads: Object.keys(LINKED_AUTOMATIONS_BY_THREAD).length,
            renderedBadges,
          })}\n`,
        );
      } finally {
        removePluginSlotRegistrations("automations");
        vi.unstubAllGlobals();
      }
    },
  );

  it("writes the comparison", () => {
    const out = process.env.BB_SIDEBAR_BENCH_OUT;
    if (out) writeFileSync(out, `${JSON.stringify(collected, null, 2)}\n`);
  });
});
