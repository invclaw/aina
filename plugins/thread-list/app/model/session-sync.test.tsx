// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  PluginBrowserBbSdk,
  PluginThreadListProps,
} from "@get-bb/plugin-sdk/app";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { makePluginProject, makeSidebarThread } from "./fixtures.js";
import {
  resetPreferencesSyncForTest,
  setPreferencesMirrorStorageForTest,
} from "../preferences/preferences-sync.js";
import { defaultPreferences } from "../../shared/preferences.js";

const app = await loadPluginApp(() => import("../../app.js"));
const registration = app.threadLists[0];
if (!registration) throw new Error("thread-list slot not registered");

const scrollElement = document.createElement("div");

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetPreferencesSyncForTest();
  setPreferencesMirrorStorageForTest(undefined);
});

describe("sidebar session sync button", () => {
  it("auto-detects outdated thread on open, renders inline Sync pill, and syncs on click", async () => {
    setPreferencesMirrorStorageForTest(null);
    const syncStatus = vi.fn(async () => ({
      threads: [
        {
          threadId: "thr_sync_1",
          providerId: "test-agent",
          hostId: "host_1",
          sessionId: "sess_1",
          nativeUpdatedAt: "2026-04-03T00:00:00.000Z",
          localUpdatedAt: "2026-04-02T00:00:00.000Z",
          title: "Native Chat",
        },
      ],
    }));
    const sync = vi.fn(async () => ({
      threadId: "thr_sync_1",
      addedTurns: 2,
      addedItems: 4,
      updatedTitle: null,
      updatedAt: "2026-04-03T00:00:00.000Z",
      upToDate: false,
    }));

    const listProps: PluginThreadListProps = {
      activeThreadId: "thr_sync_1",
      activeProjectId: "proj_1",
      isCompactViewport: false,
      experimental_scrollElement: scrollElement,
      onNavigate: () => undefined,
    };

    await act(async () => {
      renderSlot(registration, listProps, {
        sdk: {
          subscribe: () => () => {},
          threads: { list: async () => [] },
          experimental_sessionImport: {
            syncStatus,
            sync,
          },
        },
        sidebarThreads: {
          projects: [
            makePluginProject({
              id: "proj_1",
              name: "yuehuali",
            }),
          ],
          sections: [],
          threads: [
            makeSidebarThread({
              id: "thr_sync_1",
              projectId: "proj_1",
              title: "Cloning And Inspecting Bb Repository",
            }),
            makeSidebarThread({
              id: "thr_clean_2",
              projectId: "proj_1",
              title: "Already Up To Date",
            }),
          ],
        },
        rpc: {
          listPreferences: () => ({
            preferences: {
              ...defaultPreferences(),
              organizationMode: "chronological",
            },
          }),
          setPreference: (input: unknown) => input,
        },
      });
    });

    const syncButton = await screen.findByRole("button", {
      name: /Sync new messages for Cloning And Inspecting Bb Repository/i,
    });
    expect(syncButton.textContent).toContain("Sync");
    const syncRowContent = syncButton.closest(
      "[style*='--bb-sidebar-hover-actions-inset']",
    );
    expect(
      syncRowContent?.classList.contains(
        "pr-(--bb-sidebar-hover-actions-inset)",
      ),
    ).toBe(true);
    expect(
      syncRowContent?.classList.contains("bb-sidebar-hover-actions-inset"),
    ).toBe(false);
    expect(
      screen.queryByRole("button", {
        name: /Sync new messages for Already Up To Date/i,
      }),
    ).toBeNull();

    fireEvent.click(syncButton);

    await waitFor(() => {
      expect(sync).toHaveBeenCalledWith({ threadId: "thr_sync_1" });
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("button", {
          name: /Sync new messages for Cloning And Inspecting Bb Repository/i,
        }),
      ).toBeNull();
    });
  });

  it("clears the Sync pill automatically when server auto-sync appends events", async () => {
    setPreferencesMirrorStorageForTest(null);
    let threadChangedCallback:
      | ((event: {
          type: "changed";
          entity: "thread";
          id?: string;
          changes: readonly string[];
        }) => void)
      | null = null;
    const syncStatus = vi.fn(async () => ({
      threads: [
        {
          threadId: "thr_auto_1",
          providerId: "test-agent",
          hostId: "host_1",
          sessionId: "sess_auto_1",
          nativeUpdatedAt: "2026-04-03T00:00:00.000Z",
          localUpdatedAt: "2026-04-02T00:00:00.000Z",
          title: "Auto Synced Chat",
        },
      ],
    }));

    await act(async () => {
      renderSlot(
        registration,
        {
          activeThreadId: "thr_auto_1",
          activeProjectId: "proj_1",
          isCompactViewport: false,
          experimental_scrollElement: scrollElement,
          onNavigate: () => undefined,
        },
        {
          sdk: {
            subscribe: (args) => {
              if (args.event === "thread:changed") {
                threadChangedCallback = args.callback as unknown as (event: {
                  type: "changed";
                  entity: "thread";
                  id?: string;
                  changes: readonly string[];
                }) => void;
              }
              return () => {};
            },
            threads: { list: async () => [] },
            experimental_sessionImport: {
              syncStatus,
              sync: vi.fn(),
            },
          },
          sidebarThreads: {
            projects: [makePluginProject({ id: "proj_1", name: "yuehuali" })],
            sections: [],
            threads: [
              makeSidebarThread({
                id: "thr_auto_1",
                projectId: "proj_1",
                title: "Auto Synced Chat",
              }),
            ],
          },
          rpc: {
            listPreferences: () => ({
              preferences: {
                ...defaultPreferences(),
                organizationMode: "chronological",
              },
            }),
            setPreference: (input: unknown) => input,
          },
        },
      );
    });

    await screen.findByRole("button", {
      name: /Sync new messages for Auto Synced Chat/i,
    });

    await act(async () => {
      threadChangedCallback?.({
        type: "changed",
        entity: "thread",
        id: "thr_auto_1",
        changes: ["events-appended"],
      });
    });

    await waitFor(() => {
      expect(
        screen.queryByRole("button", {
          name: /Sync new messages for Auto Synced Chat/i,
        }),
      ).toBeNull();
    });
  });
  it.each([
    { sessionAutoSync: false, checksEveryThread: false },
    { sessionAutoSync: true, checksEveryThread: true },
  ])(
    "checks every thread for outside updates only with session auto-sync $sessionAutoSync",
    async ({ sessionAutoSync, checksEveryThread }) => {
      setPreferencesMirrorStorageForTest(null);
      const syncStatus = vi.fn(async (_input?: { threadIds?: string[] }) => ({
        threads: [],
      }));
      const config = vi.fn(
        async () =>
          ({ experiments: { sessionAutoSync } }) as Awaited<
            ReturnType<PluginBrowserBbSdk["system"]["config"]>
          >,
      );

      await act(async () => {
        renderSlot(
          registration,
          {
            activeThreadId: "thr_open_1",
            activeProjectId: "proj_1",
            isCompactViewport: false,
            experimental_scrollElement: scrollElement,
            onNavigate: () => undefined,
          },
          {
            sdk: {
              subscribe: () => () => {},
              threads: { list: async () => [] },
              system: { config },
              experimental_sessionImport: { syncStatus, sync: vi.fn() },
            },
            sidebarThreads: {
              projects: [makePluginProject({ id: "proj_1", name: "yuehuali" })],
              sections: [],
              threads: [
                makeSidebarThread({
                  id: "thr_open_1",
                  projectId: "proj_1",
                  title: "Open Chat",
                }),
              ],
            },
            rpc: {
              listPreferences: () => ({
                preferences: {
                  ...defaultPreferences(),
                  organizationMode: "chronological",
                },
              }),
              setPreference: (input: unknown) => input,
            },
          },
        );
      });

      await waitFor(() => {
        expect(config).toHaveBeenCalled();
        expect(
          syncStatus.mock.calls.some(
            ([input]) => input?.threadIds?.[0] === "thr_open_1",
          ),
        ).toBe(true);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        syncStatus.mock.calls.some(([input]) => input?.threadIds === undefined),
      ).toBe(checksEveryThread);
    },
  );
});
