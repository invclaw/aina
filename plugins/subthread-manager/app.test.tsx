// @vitest-environment jsdom
import { fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { describe, expect, it, vi } from "vitest";
import {
  APPROVAL_RENDERER_ID,
  type ApprovalPayload,
  type ConfigurationView,
  type ThreadOverview,
} from "./src/contracts.js";
import { DEFAULT_GLOBAL_POLICY } from "./src/policy.js";

function makeConfigView(
  overrides: Partial<ConfigurationView> = {},
): ConfigurationView {
  return {
    config: {
      global: { ...DEFAULT_GLOBAL_POLICY },
      projectOverrides: [],
      threadOverrides: [],
    },
    projects: [{ id: "proj_1", name: "Aina" }],
    ...overrides,
  };
}

function makeThreadOverview(
  overrides: Partial<ThreadOverview> = {},
): ThreadOverview {
  return {
    threadId: "thr_root",
    rootThreadId: "thr_root",
    projectId: "proj_1",
    depth: 0,
    effectivePolicy: { ...DEFAULT_GLOBAL_POLICY, mode: "auto" },
    policySource: "global",
    threadOverride: null,
    activeCount: 1,
    totalCount: 2,
    children: [
      {
        threadId: "thr_c1",
        parentThreadId: "thr_root",
        rootThreadId: "thr_root",
        projectId: "proj_1",
        depth: 1,
        title: "Explore server",
        role: "research",
        environmentStrategy: "share-parent",
        providerId: "provider-codex",
        model: null,
        batchId: "stb_1",
        managedByPlugin: true,
        status: "active",
        createdAt: 1000,
        settledAt: null,
        outputExcerpt: null,
        outputTruncated: false,
        error: null,
      },
      {
        threadId: "thr_c2",
        parentThreadId: "thr_root",
        rootThreadId: "thr_root",
        projectId: "proj_1",
        depth: 1,
        title: "Implement parser",
        role: "implement",
        environmentStrategy: "worktree",
        providerId: "provider-claude-code",
        model: null,
        batchId: "stb_1",
        managedByPlugin: true,
        status: "completed",
        createdAt: 1001,
        settledAt: 2000,
        outputExcerpt: "Done",
        outputTruncated: false,
        error: null,
      },
    ],
    batches: [
      {
        id: "stb_1",
        parentThreadId: "thr_root",
        rootThreadId: "thr_root",
        projectId: "proj_1",
        summary: "Explore + implement",
        aggregation: "batch",
        childThreadIds: ["thr_c1", "thr_c2"],
        createdAt: 1000,
        completedAt: null,
        summaryDelivered: false,
      },
    ],
    ...overrides,
  };
}

describe("SubthreadManagerSettings", () => {
  it("loads configuration, validates numeric bounds, and persists updates", async () => {
    const app = await loadPluginApp(() => import("./app.js"));
    const settingsSlot = app.settingsSections[0]!;
    const initial = makeConfigView();
    const setGlobalPolicy = vi.fn((next) => ({
      ...initial,
      config: { ...initial.config, global: next },
    }));

    const view = renderSlot(
      settingsSlot,
      {},
      {
        rpc: {
          getConfiguration: () => initial,
          setGlobalPolicy,
        },
      },
    );

    const concurrentInput = await view.findByLabelText(
      "Maximum concurrent children",
    );
    fireEvent.change(concurrentInput, { target: { value: "99" } });
    fireEvent.blur(concurrentInput);
    expect(
      await view.findByText("Enter a whole number between 1 and 20."),
    ).toBeTruthy();
    expect(setGlobalPolicy).not.toHaveBeenCalled();

    fireEvent.change(concurrentInput, { target: { value: "5" } });
    fireEvent.blur(concurrentInput);
    await waitFor(() => expect(setGlobalPolicy).toHaveBeenCalledTimes(1));
    expect(setGlobalPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ maxConcurrentChildren: 5 }),
    );
    view.lifecycle.unmount();
  });
});

describe("DelegationApprovalCard", () => {
  it("lets the user uncheck a task and submit only the approved subset", async () => {
    const app = await loadPluginApp(() => import("./app.js"));
    const slot = app.pendingInteractions.find(
      (item) => item.id === APPROVAL_RENDERER_ID,
    )!;
    const submit = vi.fn(async () => {});
    const cancel = vi.fn(async () => {});
    const payload: ApprovalPayload = {
      parentThreadId: "thr_root",
      summary: "Parallel audit",
      aggregation: "batch",
      currentTotal: 1,
      maxTotal: 8,
      maxConcurrent: 3,
      tasks: [
        {
          index: 0,
          title: "Check backend",
          role: "research",
          environmentStrategy: "share-parent",
          providerLabel: "provider-claude-code",
          promptPreview: "Audit server routes",
        },
        {
          index: 1,
          title: "Check frontend",
          role: "implement",
          environmentStrategy: "worktree",
          providerLabel: "provider-codex",
          promptPreview: "Fix layout bug",
        },
      ],
    };

    const view = renderSlot(
      slot,
      {
        interaction: {
          id: "int_1",
          threadId: "thr_root",
          title: "Approve 2 child threads",
          payload,
          createdAt: 1000,
          expiresAt: null,
        },
        submit,
        cancel,
      },
      {},
    );

    const secondCheckbox = view.getByLabelText("Include Check frontend");
    fireEvent.click(secondCheckbox);
    const approveBtn = view.getByRole("button", {
      name: "Approve selected (1)",
    });
    fireEvent.click(approveBtn);

    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit).toHaveBeenCalledWith({
      decision: "approve",
      approvedIndices: [0],
    });
    view.lifecycle.unmount();
  });

  it("submits decline when Decline is clicked", async () => {
    const app = await loadPluginApp(() => import("./app.js"));
    const slot = app.pendingInteractions.find(
      (item) => item.id === APPROVAL_RENDERER_ID,
    )!;
    const submit = vi.fn(async () => {});
    const payload: ApprovalPayload = {
      parentThreadId: "thr_root",
      summary: "Review patch",
      aggregation: "individual",
      currentTotal: 0,
      maxTotal: 8,
      maxConcurrent: 3,
      tasks: [
        {
          index: 0,
          title: "Review PR",
          role: "review",
          environmentStrategy: "share-parent",
          providerLabel: "provider-codex",
          promptPreview: "Check diff",
        },
      ],
    };

    const view = renderSlot(
      slot,
      {
        interaction: {
          id: "int_2",
          threadId: "thr_root",
          title: "Approve 1 child thread",
          payload,
          createdAt: 1000,
          expiresAt: null,
        },
        submit,
        cancel: vi.fn(async () => {}),
      },
      {},
    );

    fireEvent.click(view.getByRole("button", { name: "Decline" }));
    await waitFor(() =>
      expect(submit).toHaveBeenCalledWith({ decision: "decline" }),
    );
    view.lifecycle.unmount();
  });
});

describe("ThreadSubthreadsPanel", () => {
  it("lists children, navigates to child threads, and runs stop/archive actions", async () => {
    const app = await loadPluginApp(() => import("./app.js"));
    const tab = app.threadPanelActions.find(
      (item) => item.id === "subthreads",
    )!;
    const overview = makeThreadOverview();
    const stopChild = vi.fn(() => ({
      ...overview,
      activeCount: 0,
      children: overview.children.map((child) =>
        child.threadId === "thr_c1" ? { ...child, status: "cancelled" } : child,
      ),
    }));
    const archiveCompletedChildren = vi.fn(() => overview);

    const view = renderSlot(
      tab,
      { threadId: "thr_root", params: null, environment: null },
      {
        rpc: {
          getThreadOverview: () => overview,
          stopChild,
          archiveCompletedChildren,
        },
      },
    );

    const openChild = await view.findByRole("button", {
      name: "Open Explore server",
    });
    fireEvent.click(openChild);
    expect(view.inspection.navigateCalls).toContainEqual({
      method: "toThread",
      threadId: "thr_c1",
    });

    fireEvent.click(view.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(stopChild).toHaveBeenCalledWith({
        parentThreadId: "thr_root",
        childThreadId: "thr_c1",
      }),
    );

    fireEvent.click(view.getByRole("button", { name: "Archive completed" }));
    await waitFor(() =>
      expect(archiveCompletedChildren).toHaveBeenCalledWith({
        parentThreadId: "thr_root",
      }),
    );
    view.lifecycle.unmount();
  });
});
