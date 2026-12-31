// @vitest-environment jsdom

vi.mock(import("@get-bb/plugin-sdk/app"), async (original) => ({
  ...(await original()),
}));

import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import * as pluginSdk from "@get-bb/plugin-sdk/app";
import { useState } from "react";
import {
  act,
  waitFor,
  render,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginThreadListProps } from "@get-bb/plugin-sdk/app";
import {
  loadPluginApp,
  mountPluginContentScripts,
  renderSlot,
  type RenderSlotOptions,
} from "@get-bb/plugin-sdk/testing/app";
import { makePluginProject, makeSidebarThread } from "./app/model/fixtures.js";
import {
  resetPreferencesSyncForTest,
  setPreferencesMirrorStorageForTest,
} from "./app/preferences/preferences-sync.js";
import {
  defaultPreferences,
  type PreferenceValues,
} from "./shared/preferences.js";

const app = await loadPluginApp(() => import("./app"));
const registration = app.threadLists[0];
if (!registration) throw new Error("thread-list slot not registered");

const PERSONAL_PROJECT_ID = "proj_personal";

const PROJECTS = [
  makePluginProject({
    id: PERSONAL_PROJECT_ID,
    name: "Personal",
    isPersonal: true,
  }),
  makePluginProject({ id: "proj_app", name: "App" }),
  makePluginProject({ id: "proj_web", name: "Web" }),
];

const SECTIONS = [
  { id: "sec_later", name: "Later", createdAt: 1, updatedAt: 1 },
  { id: "sec_review", name: "Review", createdAt: 2, updatedAt: 2 },
];

const THREADS = [
  makeSidebarThread({
    id: "thr_pinned",
    projectId: "proj_app",
    title: "Pinned thread",
    isPinned: true,
    pinnedAt: 10,
    pinSortKey: "a",
    createdAt: 10,
    updatedAt: 10,
    latestAttentionAt: 10,
  }),
  makeSidebarThread({
    id: "thr_parent",
    projectId: "proj_app",
    title: "Parent thread",
    createdAt: 8,
    updatedAt: 8,
    latestAttentionAt: 8,
  }),
  makeSidebarThread({
    id: "thr_child",
    projectId: "proj_app",
    title: "Child thread",
    parentThreadId: "thr_parent",
    createdAt: 7,
    updatedAt: 7,
    latestAttentionAt: 7,
  }),
  makeSidebarThread({
    id: "thr_later",
    projectId: "proj_web",
    title: "Later thread",
    sectionId: "sec_later",
    createdAt: 6,
    updatedAt: 6,
    latestAttentionAt: 6,
    host: {
      id: "host_laptop",
      name: "Laptop",
      experimental_icon: "machine:unknown",
    },
    environment: {
      id: "env_web",
      name: null,
      branchName: "main",
      path: null,
      providerId: null,
      isWorktree: false,
      workspaceDisplayKind: "other",
    },
  }),
  makeSidebarThread({
    id: "thr_personal",
    projectId: PERSONAL_PROJECT_ID,
    title: "Personal thread",
    createdAt: 5,
    updatedAt: 5,
    latestAttentionAt: 5,
  }),
];

const scrollElement = document.createElement("div");

function props(): PluginThreadListProps {
  return {
    activeThreadId: null,
    activeProjectId: null,
    isCompactViewport: false,
    experimental_scrollElement: scrollElement,
    onNavigate: vi.fn(),
  };
}

function renderList(
  preferences: Partial<PreferenceValues>,
  options: RenderSlotOptions = {},
) {
  return renderSlot(registration, props(), {
    sdk: { subscribe: () => () => {}, threads: { list: async () => [] } },
    sidebarThreads: {
      projects: PROJECTS,
      sections: SECTIONS,
      threads: THREADS,
    },
    rpc: {
      listPreferences: () => ({
        preferences: { ...defaultPreferences(), ...preferences },
      }),
      setPreference: (input: unknown) => input,
    },
    ...options,
  });
}

function sectionHeaders(): string[] {
  return Array.from(
    document.querySelectorAll('[data-sidebar-sticky-tier="label"] [title]'),
    (element) => element.getAttribute("title") ?? "",
  );
}

function threadIds(): string[] {
  return Array.from(
    document.querySelectorAll("[data-sidebar-thread-id]"),
    (element) => element.getAttribute("data-sidebar-thread-id") ?? "",
  );
}

afterEach(() => {
  cleanup();
  resetPreferencesSyncForTest();
  setPreferencesMirrorStorageForTest(undefined);
});

describe("thread-list plugin", () => {
  it.each([false, true])(
    "offers Load more in Custom without replacing pinned rows (mobile: %s)",
    async (mobile) => {
      const fetchNextPage = vi.fn(async () => {});
      const input = props();
      renderSlot(
        registration,
        { ...input, isCompactViewport: mobile },
        {
          sdk: { subscribe: () => () => {}, threads: { list: async () => [] } },
          sidebarThreads: {
            projects: PROJECTS,
            sections: SECTIONS,
            threads: THREADS,
            experimental_page: {
              hasNextPage: true,
              isFetchingNextPage: false,
              isFetchNextPageError: false,
              fetchNextPage,
            },
          },
          rpc: {
            listPreferences: () => ({
              preferences: {
                ...defaultPreferences(),
                organizationMode: "chronological",
              },
            }),
          },
        },
      );
      const button = await screen.findByRole("button", {
        name: "Load more threads",
      });
      expect(screen.getByText("Pinned thread")).toBeTruthy();
      expect(fetchNextPage).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(fetchNextPage).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ["empty", true],
    ["empty", false],
    ["hidden", false],
    ["pinned", false],
  ] as const)(
    "with only %s threads, shows the project group when showEmptyProjects is %s",
    async (kind, showEmptyProjects) => {
      setPreferencesMirrorStorageForTest(null);
      renderList(
        { organizationMode: "project", showEmptyProjects },
        {
          sidebarThreads: {
            projects: PROJECTS,
            sections: [],
            threads: [
              ...THREADS.filter((thread) => thread.projectId === "proj_app"),
              ...(kind === "empty"
                ? []
                : [
                    makeSidebarThread({
                      id: "thr_web_only",
                      projectId: "proj_web",
                      title: "Web only",
                      isHidden: kind === "hidden",
                      isPinned: kind === "pinned",
                      pinnedAt: kind === "pinned" ? 10 : null,
                    }),
                  ]),
            ],
          },
        },
      );
      await screen.findByText("Parent thread");
      expect(sectionHeaders()).toContain("App");
      expect(sectionHeaders().includes("Web")).toBe(showEmptyProjects);
    },
  );

  it("renders pinned, custom sections, and loose threads in chronological mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    const { rpcCalls } = renderList({ organizationMode: "chronological" });

    await screen.findByText("Pinned thread");
    expect(rpcCalls.map((call) => call.method)).toEqual(["listPreferences"]);
    expect(sectionHeaders()).toEqual(["Pinned", "Later", "Review", "Threads"]);
    expect(threadIds()).toEqual([
      "thr_pinned",
      "thr_later",
      "thr_parent",
      "thr_child",
      "thr_personal",
    ]);
    expect(
      screen.getByRole("button", { name: "Collapse Parent thread threads" }),
    ).not.toBeNull();
  });

  it("groups pinned worktree roots when environment grouping is enabled", async () => {
    setPreferencesMirrorStorageForTest(null);
    const environment = {
      id: "env_review",
      name: "Reviewer worktree group",
      branchName: "review",
      path: null,
      providerId: null,
      isWorktree: true,
      workspaceDisplayKind: "managed-worktree" as const,
    };
    const pinnedWorktreeThreads = [
      makeSidebarThread({
        id: "thr_worktree_a",
        projectId: "proj_app",
        title: "Worktree root A",
        pinnedAt: 20,
        pinSortKey: "a",
        environment,
      }),
      makeSidebarThread({
        id: "thr_worktree_b",
        projectId: "proj_app",
        title: "Worktree root B",
        pinnedAt: 19,
        pinSortKey: "b",
        environment,
      }),
    ];
    renderList(
      {
        organizationMode: "chronological",
        environmentGrouping: true,
      },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: SECTIONS,
          threads: [...THREADS, ...pinnedWorktreeThreads],
        },
      },
    );

    const environmentGroup = (
      await screen.findByText("Reviewer worktree group")
    ).closest("[data-sidebar-sticky-group]");
    expect(environmentGroup).not.toBeNull();
    expect(
      within(environmentGroup as HTMLElement).getByText("Worktree root A"),
    ).not.toBeNull();
    expect(
      within(environmentGroup as HTMLElement).getByText("Worktree root B"),
    ).not.toBeNull();
  });

  it("groups threads by machine in machine mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList({ organizationMode: "machine" });

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual(["Pinned", "Laptop", "No machine"]);
    const laptop = screen
      .getByTitle("Laptop")
      .closest("[data-sidebar-sticky-group]");
    expect(laptop).not.toBeNull();
    expect(
      within(laptop as HTMLElement).getByText("Later thread"),
    ).not.toBeNull();
    const noMachine = screen
      .getByTitle("No machine")
      .closest("[data-sidebar-sticky-group]");
    expect(
      within(noMachine as HTMLElement).getByText("Personal thread"),
    ).not.toBeNull();
  });

  it("opens the composer on the machine named by its section", async () => {
    setPreferencesMirrorStorageForTest(null);
    const { inspection } = renderList({ organizationMode: "machine" });

    fireEvent.click(
      await screen.findByRole("button", { name: "New thread in Laptop" }),
    );

    expect(inspection.navigateCalls).toContainEqual({
      method: "toCompose",
      options: {
        hostId: "host_laptop",
        placement: { sectionId: null, pinned: false },
        focusPrompt: true,
      },
    });
  });

  it("shows a machine section before it has any threads", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList(
      { organizationMode: "machine" },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: SECTIONS,
          threads: THREADS,
          experimental_hosts: [
            { id: "host_laptop", name: "Laptop" },
            { id: "host_empty", name: "Studio Mac" },
          ],
        },
      },
    );

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual([
      "Pinned",
      "Laptop",
      "Studio Mac",
      "No machine",
    ]);
  });

  it("groups threads by project in project mode", async () => {
    setPreferencesMirrorStorageForTest(null);
    renderList({ organizationMode: "project" });

    await screen.findByText("Pinned thread");
    expect(sectionHeaders()).toEqual(["Pinned", "App", "Web", "Threads"]);
    const appGroup = screen
      .getByTitle("App")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(appGroup).getByText("Parent thread")).not.toBeNull();
    expect(within(appGroup).getByText("Child thread")).not.toBeNull();
    const webGroup = screen
      .getByTitle("Web")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(webGroup).getByText("Later thread")).not.toBeNull();
    const threadsGroup = screen
      .getByTitle("Threads")
      .closest("[data-sidebar-sticky-group]") as HTMLElement;
    expect(within(threadsGroup).getByText("Personal thread")).not.toBeNull();
  });

  it("keys its slot and preferences mirror by its own plugin id", async () => {
    window.localStorage.clear();
    expect(registration.id).toBe("thread-list");
    renderList({ organizationMode: "machine" }, { pluginId: "thread-list" });

    await screen.findByText("Pinned thread");
    expect(
      JSON.parse(
        window.localStorage.getItem("bb.thread-list.preferences.v1") ?? "{}",
      ).organizationMode,
    ).toBe("machine");
    window.localStorage.clear();
  });

  it.each([true, false])(
    "renders personal rows once with standard projects: %s",
    async (includeStandardProjects) => {
      setPreferencesMirrorStorageForTest(null);
      renderList(
        { organizationMode: "project" },
        {
          sidebarThreads: {
            projects: includeStandardProjects
              ? PROJECTS
              : PROJECTS.filter((project) => project.isPersonal),
            sections: [],
            threads: THREADS.filter(
              (thread) => thread.projectId === PERSONAL_PROJECT_ID,
            ),
          },
        },
      );

      await screen.findByTitle("Threads");
      expect(threadIds()).toEqual(["thr_personal"]);
      expect(sectionHeaders()).toEqual(
        includeStandardProjects ? ["App", "Web", "Threads"] : ["Threads"],
      );
    },
  );
});

it("groups Custom by date and keeps project labels on narrow screens", async () => {
  renderSlot(
    registration,
    { ...props(), isCompactViewport: true },
    {
      sdk: { subscribe: () => () => {}, threads: { list: async () => [] } },
      sidebarThreads: {
        projects: PROJECTS,
        sections: [],
        threads: [
          makeSidebarThread({
            id: "thr_now",
            title: "Now",
            latestAttentionAt: Date.now(),
            projectId: "proj_app",
          }),
        ],
      },
      rpc: {
        listPreferences: () => ({
          preferences: {
            ...defaultPreferences(),
            organizationMode: "chronological",
            dateGrouping: true,
          },
        }),
      },
    },
  );
  expect(await screen.findByText("Today")).toBeTruthy();
  expect(screen.getByText("App")).toBeTruthy();
});

it("separates automation roots with descendants and dates, leaving continued threads in place", async () => {
  const view = renderList(
    { organizationMode: "chronological" },
    {
      sidebarThreads: {
        projects: PROJECTS,
        sections: [],
        threads: [
          makeSidebarThread({
            projectId: "proj_app",
            id: "thr_run",
            originPluginId: "automations",
            title: "Run",
            createdAt: 1234,
            latestAttentionAt: 1234,
          }),
          makeSidebarThread({
            projectId: "proj_app",
            id: "thr_sub",
            parentThreadId: "thr_run",
            title: "Sub",
          }),
          makeSidebarThread({
            projectId: "proj_app",
            id: "thr_normal",
            title: "Normal",
          }),
        ],
      },
    },
  );
  const header = await screen.findByText("Automations");
  expect(threadIds()).toEqual(["thr_normal"]);
  expect(header).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Expand Automations section" }),
  );
  expect(threadIds()).toEqual(["thr_run", "thr_sub", "thr_normal"]);
  expect(document.querySelector("time")?.dateTime).toBe(
    new Date(1234).toISOString(),
  );
  await view.experimental_setLocale("zh-CN");
  expect(screen.getByText("自动化")).toBeTruthy();
  await view.experimental_setLocale("zh-TW");
  expect(screen.getByText("自動化")).toBeTruthy();
});
function renderActivity(icon = "animate-spin", shine = "animate-shine") {
  const { container: panel, getByText } = render(
    <>
      <style>{`.${icon} { animation: spin 1s linear infinite; }
        .${shine} { mask-image: linear-gradient(red, blue); }`}</style>
      <div data-bb-plugin="thread-list">
        <span className={icon}>Running</span>
      </div>
      <div data-thread-window="test">
        <span className={shine}>Working</span>
      </div>
      <span className={icon}>Unrelated</span>
    </>,
  );
  const activity = () => ({
    animation: getComputedStyle(getByText("Running")).animation,
    mask: getComputedStyle(getByText("Working")).maskImage,
  });
  const original = activity();
  expect(original.animation).toContain("spin");
  expect(original.mask).toContain("gradient");
  return { panel, getByText, activity, original };
}

const still = { animation: "none", mask: "none" };
it("applies the local motion switch immediately and remembers it after reload", async () => {
  const pluginId = "motion-test";
  const section = app.settingsSections.find((item) => item.id === "motion");
  if (!section) throw new Error("Missing motion settings");
  const { activity, original } = renderActivity();
  for (const enabled of [false, true]) {
    const scripts = await mountPluginContentScripts(app, { pluginId });
    const slot = renderSlot(section, {}, { pluginId });
    try {
      const control = slot.getByRole("switch", { name: "Reduce motion" });
      expect(control.getAttribute("aria-checked")).toBe(String(enabled));
      expect(activity()).toEqual(enabled ? still : original);
      fireEvent.click(control);
      expect(control.getAttribute("aria-checked")).toBe(String(!enabled));
      expect(activity()).toEqual(enabled ? original : still);
    } finally {
      slot.lifecycle.unmount();
      await scripts.lifecycle.dispose();
    }
    expect(activity()).toEqual(original);
  }
  localStorage.removeItem(`bb.${pluginId}.reduceMotion`);
});

it("defaults to reduced motion on touch and follows other tabs without overriding system reduction", async () => {
  const pluginId = "motion-touch";
  const key = `bb.${pluginId}.reduceMotion`;
  const section = app.settingsSections.find((item) => item.id === "motion");
  if (!section) throw new Error("Missing motion settings");
  const { activity, original } = renderActivity();
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media === "(pointer: coarse)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const scripts = await mountPluginContentScripts(app, { pluginId });
  const slot = renderSlot(section, {}, { pluginId });
  const matchingStyles = document.createElement("style");
  const applyMedia = (query: string) => {
    matchingStyles.textContent = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .filter(
        (rule) =>
          rule instanceof CSSMediaRule &&
          Array.from(rule.media).includes(query),
      )
      .flatMap((rule) =>
        rule instanceof CSSMediaRule
          ? Array.from(rule.cssRules, (item) => item.cssText)
          : [],
      )
      .join("\n");
  };
  try {
    document.head.appendChild(matchingStyles);
    const control = slot.getByRole("switch", { name: "Reduce motion" });
    expect(control.getAttribute("aria-checked")).toBe("true");
    applyMedia("(pointer: coarse)");
    expect(activity()).toEqual(still);
    fireEvent.click(control);
    applyMedia("(pointer: coarse)");
    expect(activity()).toEqual(original);
    applyMedia("(prefers-reduced-motion: reduce)");
    expect(activity()).toEqual(still);
    matchingStyles.remove();
    localStorage.setItem(key, "true");
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key, newValue: "true" }),
      );
    });
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(activity()).toEqual(still);
  } finally {
    matchingStyles.remove();
    slot.lifecycle.unmount();
    await scripts.lifecycle.dispose();
    vi.unstubAllGlobals();
    localStorage.removeItem(key);
  }
});

it("keeps the motion switch usable when browser storage rejects writes", async () => {
  const pluginId = "motion-private";
  const section = app.settingsSections.find((item) => item.id === "motion");
  if (!section) throw new Error("Missing motion settings");
  const scripts = await mountPluginContentScripts(app, { pluginId });
  const slot = renderSlot(section, {}, { pluginId });
  const write = vi
    .spyOn(Storage.prototype, "setItem")
    .mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
  try {
    const control = slot.getByRole("switch", { name: "Reduce motion" });
    fireEvent.click(control);
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(slot.getByRole("status").textContent).toContain("until you reload");
  } finally {
    write.mockRestore();
    slot.lifecycle.unmount();
    await scripts.lifecycle.dispose();
  }
});

it.each([
  ["animate-spin", "animate-shine"],
  ["bb-motion-spin", "bb-motion-shine"],
  ["bb-motion-pulse", "bb-motion-shine"],
])(
  "stops hidden %s and %s and restores host motion on reopen and unload",
  async (icon, shine) => {
    const { panel, getByText, activity, original } = renderActivity(
      icon,
      shine,
    );
    const unrelated = getComputedStyle(getByText("Unrelated")).animation;
    const scripts = await mountPluginContentScripts(app, {
      pluginId: "thread-list",
    });
    try {
      panel.setAttribute("inert", "");
      expect(activity()).toEqual({ animation: "none", mask: "none" });
      expect(getComputedStyle(getByText("Unrelated")).animation).toBe(
        unrelated,
      );
      panel.removeAttribute("inert");
      expect(activity()).toEqual(original);
      panel.dataset.state = "collapsed";
      expect(activity()).toEqual({ animation: "none", mask: "none" });
    } finally {
      await scripts.lifecycle.dispose();
    }
    expect(activity()).toEqual(original);
  },
);
it("loads more on demand and keeps the first page visible while retrying", async () => {
  setPreferencesMirrorStorageForTest(null);
  const useThreads = pluginSdk.experimental_useSidebarThreads;
  let failPage!: () => void;
  const firstFetch = new Promise<void>((resolve) => {
    failPage = resolve;
  });
  const request = vi.fn(() => firstFetch);
  const hook = vi
    .spyOn(pluginSdk, "experimental_useSidebarThreads")
    .mockImplementation(function usePagedThreads(options) {
      const state = useThreads(options);
      const [phase, setPhase] = useState("ready");
      if (
        !options ||
        !("experimental_paginateActive" in options) ||
        !options.experimental_paginateActive
      )
        return state;
      return {
        ...state,
        threads:
          phase === "done"
            ? [
                ...state.threads,
                makeSidebarThread({
                  id: "thr_next",
                  projectId: "proj_app",
                  originPluginId: "automations",
                }),
              ]
            : state.threads,
        experimental_page: {
          hasNextPage: phase !== "done",
          isFetchingNextPage: phase === "loading",
          isFetchNextPageError: phase === "failed",
          async fetchNextPage() {
            setPhase("loading");
            await request();
            setPhase(phase === "failed" ? "done" : "failed");
          },
        },
      };
    });
  try {
    renderList({
      organizationMode: "chronological",
      separateAutomationThreads: true,
    });
    const more = await screen.findByRole("button", {
      name: "Load more threads",
    });
    expect(more.textContent).toBe("Show more");
    expect(request).not.toHaveBeenCalled();
    expect(threadIds()).toContain("thr_parent");
    fireEvent.click(more);
    expect(more.hasAttribute("disabled")).toBe(true);
    fireEvent.click(more);
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => failPage());
    expect(more.textContent).toBe("Retry loading");
    expect(threadIds()).toContain("thr_parent");
    fireEvent.click(more);
    await screen.findByText("Automations");
    expect(threadIds()).toContain("thr_parent");

    expect(
      screen.queryByRole("button", { name: "Load more threads" }),
    ).toBeNull();
    expect(hook.mock.calls.every(([options]) => options !== undefined)).toBe(
      true,
    );
  } finally {
    hook.mockRestore();
  }
});

it.each([
  { organizationMode: "project" },
  { organizationMode: "machine" },
  { groupByReadStatus: true },
  { sortDirection: "ascending" },
  { chronologicalSort: "created" },
  { threadLifecycles: ["active", "archived"] },
] satisfies Partial<PreferenceValues>[])(
  "requests full data for %o",
  async (preferences) => {
    setPreferencesMirrorStorageForTest(null);
    const hook = vi.spyOn(pluginSdk, "experimental_useSidebarThreads");
    try {
      renderList(preferences);
      await waitFor(() => expect(threadIds()).toContain("thr_parent"));
      expect(hook).toHaveBeenLastCalledWith(
        expect.objectContaining({
          experimental_paginateActive: false,
          experimental_enabled: true,
        }),
      );
    } finally {
      hook.mockRestore();
    }
  },
);

it("honors the old motion choice until an official choice is saved", async () => {
  const pluginId = "thread-list";
  localStorage.setItem("bb.thread-list-extras.reduceMotion", "true");
  const scripts = await mountPluginContentScripts(app, { pluginId });
  try {
    const control = renderSlot(
      app.settingsSections.find((item) => item.id === "motion")!,
      {},
      { pluginId },
    ).getByRole("switch");
    expect(control.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(control);
    expect(localStorage.getItem("bb.thread-list.reduceMotion")).toBe("false");
  } finally {
    await scripts.lifecycle.dispose();
    localStorage.removeItem("bb.thread-list-extras.reduceMotion");
    localStorage.removeItem("bb.thread-list.reduceMotion");
  }
});
it("classifies a thread through missing archived ancestors without rendering them or flashing the child in the main list", async () => {
  setPreferencesMirrorStorageForTest(null);
  const child = makeSidebarThread({
    id: "thr_visible",
    projectId: "proj_app",
    title: "Visible descendant",
    parentThreadId: "thr_archived_middle",
  });
  const archived = makeSidebarThread({
    id: "thr_archived",
    projectId: "proj_app",
    title: "Archived automation in this page",
    originPluginId: "automations",
    archivedAt: 500,
  });
  const hidden = makeSidebarThread({
    id: "thr_archived_hidden",
    projectId: "proj_app",
    title: "Hidden archived automation",
    originPluginId: "automations",
    archivedAt: 400,
    isHidden: true,
  });
  let resolveRoot!: (row: ReturnType<typeof makeThreadResponse>) => void;
  const pendingRoot = new Promise<ReturnType<typeof makeThreadResponse>>(
    (resolve) => {
      resolveRoot = resolve;
    },
  );
  const requestedAncestors: string[] = [];
  renderList(
    { threadLifecycles: ["active", "archived"] },
    {
      sidebarThreads: {
        projects: PROJECTS,
        threads: [archived, child, hidden, THREADS[1]!],
        experimental_archived: {
          status: "ready",
          hasNextPage: true,
          isFetchingNextPage: false,
          isFetchNextPageError: false,
          fetchNextPage: vi.fn(),
        },
      },
      sdk: {
        subscribe: () => () => {},
        threads: {
          list: async () => [],
          get: async ({ threadId }) => {
            requestedAncestors.push(threadId);
            return threadId === "thr_archived_middle"
              ? makeThreadResponse({
                  id: threadId,
                  archivedAt: 400,
                  parentThreadId: "thr_archived_root",
                })
              : pendingRoot;
          },
        },
      },
    },
  );
  const expand = await screen.findByRole("button", {
    name: "Expand Automations section",
  });
  expect(threadIds()).toEqual([THREADS[1]!.id]);
  fireEvent.click(expand);
  expect(threadIds()).toEqual([archived.id, THREADS[1]!.id]);
  await act(async () =>
    resolveRoot(
      makeThreadResponse({
        id: "thr_archived_root",
        archivedAt: 400,
        originPluginId: "automations",
      }),
    ),
  );
  expect(await screen.findByText(child.displayTitle)).toBeTruthy();
  expect(requestedAncestors).toEqual([
    "thr_archived_middle",
    "thr_archived_root",
  ]);
  expect(
    screen
      .getByText(child.displayTitle)
      .closest("[data-sidebar-rename-row]")
      ?.querySelector('[title="Project: App"]'),
  ).toBeTruthy();
  expect(threadIds().sort()).toEqual(
    [child.id, archived.id, THREADS[1]!.id].sort(),
  );
  expect(
    screen.getByRole("button", { name: "Load more archived threads" }),
  ).not.toBeNull();
});

it("reserves a heading row only for the first offscreen thread of each date", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  try {
    const today = new Date().setHours(12, 0, 0, 0);
    renderList(
      { organizationMode: "chronological", dateGrouping: true },
      {
        sidebarThreads: {
          projects: PROJECTS,
          sections: [],
          threads: [today, today - 1, today - 86400000].map(
            (latestAttentionAt, index) =>
              makeSidebarThread({
                id: "thr_day" + index,
                projectId: "proj_app",
                latestAttentionAt,
              }),
          ),
        },
      },
    );
    await waitFor(() =>
      expect(
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-sidebar-windowed-nav]"),
          (row) => row.style.height,
        ),
      ).toEqual(["60px", "30px", "60px"]),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it("renders date group headings with compact sidebar tokens aligned to pl-2", async () => {
  const today = new Date().setHours(12, 0, 0, 0);
  const view = renderList(
    { organizationMode: "chronological", dateGrouping: true },
    {
      sidebarThreads: {
        projects: PROJECTS,
        sections: [],
        threads: [today, today - 86400000].map((latestAttentionAt, index) =>
          makeSidebarThread({
            id: "thr_heading_" + index,
            projectId: "proj_app",
            latestAttentionAt,
          }),
        ),
      },
    },
  );
  const headings = await waitFor(() => {
    const found = Array.from(
      document.querySelectorAll<HTMLElement>(
        "[data-sidebar-date-group-heading]",
      ),
    );
    expect(found).toHaveLength(2);
    return found;
  });
  expect(headings[0]?.textContent).toBe("Today");
  expect(headings[0]?.className).toContain("pl-2");
  expect(headings[0]?.className).toContain("text-2xs");
  expect(headings[0]?.className).toContain("uppercase");
  expect(headings[0]?.className).not.toContain("px-4");
  expect(headings[0]?.className).not.toContain("text-ui-xs");
  expect(headings[0]?.className).not.toContain("mt-3");
  expect(headings[1]?.textContent).toBe("Yesterday");
  expect(headings[1]?.className).toContain("mt-3");

  await view.experimental_setLocale("zh-CN");
  expect(screen.getByText("今天")).toBeTruthy();
  expect(screen.getByText("昨天")).toBeTruthy();
});
