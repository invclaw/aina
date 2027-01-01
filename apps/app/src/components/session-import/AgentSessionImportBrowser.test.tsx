// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as hostQueries from "@/hooks/queries/host-queries";
import { setPreferredLocale } from "@/hooks/useAppLocale";
import {
  appI18next,
  loadCoreLocaleBundle,
  syncI18nextLocale,
} from "@/lib/i18n/i18next";
import * as sessionImportApi from "@/lib/session-import-api";
import { settleLazyModules } from "@/test/lazy-modules";
import { AgentSessionImportBrowser } from "./AgentSessionImportBrowser";

function renderWithQueryClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

describe("AgentSessionImportBrowser", () => {
  beforeEach(() => {
    vi.spyOn(hostQueries, "useHosts").mockReturnValue({
      data: [
        {
          id: "host_local",
          name: "MacBook Pro",
          status: "connected",
        },
      ],
    } as unknown as ReturnType<typeof hostQueries.useHosts>);
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    setPreferredLocale("en");
    syncI18nextLocale("en");
    await appI18next.changeLanguage("en");
  });

  it("navigates agent -> folder -> conversations and imports selected sessions", async () => {
    vi.spyOn(sessionImportApi, "fetchSessionImportProviders").mockResolvedValue(
      {
        hostId: "host_local",
        hostName: "MacBook Pro",
        providers: [
          {
            providerId: "alpha-agent",
            displayName: "Alpha CLI",
            icon: null,
            logoUrl: null,
            iconTint: null,
            pluginId: "provider-alpha",
            supported: true,
            sources: [
              {
                id: "default",
                path: "/Users/dev/.alpha",
                configured: true,
                hasNames: true,
              },
            ],
          },
        ],
      },
    );

    vi.spyOn(sessionImportApi, "fetchSessionImportSessions").mockResolvedValue({
      available: true,
      nextCursor: null,
      sessions: [
        {
          sessionId: "sess-1",
          cwd: "/Users/dev/work/demo-app",
          title: "Build dashboard",
          updatedAt: "2026-04-02T12:00:00.000Z",
          createdAt: "2026-04-02T11:00:00.000Z",
          nativeProject: null,
          imported: false,
          importedThreadId: null,
        },
        {
          sessionId: "sess-2",
          cwd: "/Users/dev/work/demo-app",
          title: "Already brought over",
          updatedAt: "2026-04-01T12:00:00.000Z",
          createdAt: "2026-04-01T11:00:00.000Z",
          nativeProject: null,
          imported: true,
          importedThreadId: "thr_existing",
        },
      ],
    });

    const commitSpy = vi
      .spyOn(sessionImportApi, "commitSessionImport")
      .mockResolvedValue({
        imported: [
          {
            sessionId: "sess-1",
            threadId: "thr_new_1",
            projectId: "proj_1",
            projectCreated: true,
            alreadyImported: false,
          },
        ],
        failed: [],
      });

    const onImported = vi.fn();
    renderWithQueryClient(
      <AgentSessionImportBrowser active onImported={onImported} />,
    );

    const agentButton = await screen.findByRole("button", {
      name: /Alpha CLI/i,
    });
    fireEvent.click(agentButton);

    const folderButton = await screen.findByRole("button", {
      name: /demo-app/i,
    });
    expect(screen.getByText(/1 \/ 2 imported/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Archived" })).toBeNull();
    fireEvent.click(folderButton);

    expect(await screen.findByText("Already brought over")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide imported" }));
    expect(screen.queryByText("Already brought over")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show imported" }));
    expect(screen.getByText("Already brought over")).toBeTruthy();

    const checkbox = await screen.findByRole("checkbox", {
      name: "Build dashboard",
    });
    fireEvent.click(checkbox);

    const importButton = screen.getByRole("button", {
      name: /Import selected \(1\)/i,
    });
    fireEvent.click(importButton);

    await waitFor(() => {
      expect(commitSpy).toHaveBeenCalledWith(
        {
          hostId: "host_local",
          providerId: "alpha-agent",
          sourceId: "default",
          sessions: [
            {
              sessionId: "sess-1",
              cwd: "/Users/dev/work/demo-app",
              title: "Build dashboard",
              createdAt: "2026-04-02T11:00:00.000Z",
              updatedAt: "2026-04-02T12:00:00.000Z",
            },
          ],
        },
        expect.any(AbortSignal),
      );
    });

    expect(onImported).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText(/Imported 1 conversation · created 1 project/i),
    ).toBeTruthy();
  });

  it("opens directly into a single provider without showing the Agents back button", async () => {
    vi.spyOn(sessionImportApi, "fetchSessionImportProviders").mockResolvedValue(
      {
        hostId: "host_local",
        hostName: "MacBook Pro",
        providers: [
          {
            providerId: "alpha-agent",
            displayName: "Alpha CLI",
            icon: null,
            logoUrl: null,
            iconTint: null,
            pluginId: "provider-alpha",
            supported: true,
            sources: [
              {
                id: "default",
                path: "/Users/dev/.alpha",
                configured: true,
                hasNames: true,
              },
            ],
          },
        ],
      },
    );

    vi.spyOn(sessionImportApi, "fetchSessionImportSessions").mockResolvedValue({
      available: true,
      nextCursor: null,
      sessions: [
        {
          sessionId: "sess-1",
          cwd: "/Users/dev/work/demo-app",
          title: "Direct provider thread",
          updatedAt: "2026-04-02T12:00:00.000Z",
          createdAt: "2026-04-02T11:00:00.000Z",
          nativeProject: null,
          imported: false,
          importedThreadId: null,
        },
      ],
    });

    renderWithQueryClient(
      <AgentSessionImportBrowser
        active
        initialHostId="host_local"
        initialProviderId="alpha-agent"
        singleProviderMode
      />,
    );

    expect(await screen.findByText("Alpha CLI")).toBeTruthy();
    const demoFolder = await screen.findByRole("button", { name: /demo-app/i });
    expect(screen.queryByRole("button", { name: /Agents/i })).toBeNull();

    const folderListSelectAll = screen.getByRole("checkbox", {
      name: "Select all conversations",
    });
    fireEvent.click(folderListSelectAll);
    expect(
      screen.getByRole("button", { name: /Import selected \(1\)/i }),
    ).toBeTruthy();
    fireEvent.click(folderListSelectAll);

    fireEvent.click(demoFolder);
    const inFolderSelectAll = await screen.findByRole("checkbox", {
      name: "Select all conversations in this folder",
    });
    fireEvent.click(inFolderSelectAll);
    expect(
      screen.getByRole("button", { name: /Import selected \(1\)/i }),
    ).toBeTruthy();
    fireEvent.click(inFolderSelectAll);
    expect(
      (
        screen.getByRole("button", {
          name: "Import selected",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("allows selecting more than 100 conversations and imports in chunks with progress and stop support", async () => {
    vi.spyOn(sessionImportApi, "fetchSessionImportProviders").mockResolvedValue(
      {
        hostId: "host_local",
        hostName: "MacBook Pro",
        providers: [
          {
            providerId: "alpha-agent",
            displayName: "Alpha CLI",
            icon: null,
            logoUrl: null,
            iconTint: null,
            pluginId: "provider-alpha",
            supported: true,
            sources: [
              {
                id: "default",
                path: "/Users/dev/.alpha",
                configured: true,
                hasNames: true,
              },
            ],
          },
        ],
      },
    );

    const sessions = Array.from({ length: 105 }, (_, index) => ({
      sessionId: `sess-${index + 1}`,
      cwd: "/Users/dev/work/demo-app",
      title: `Conversation ${index + 1}`,
      updatedAt: "2026-04-02T12:00:00.000Z",
      createdAt: "2026-04-02T11:00:00.000Z",
      nativeProject: null,
      imported: false,
      importedThreadId: null,
    }));

    vi.spyOn(sessionImportApi, "fetchSessionImportSessions").mockResolvedValue({
      available: true,
      nextCursor: null,
      sessions,
    });

    let callIndex = 0;
    const commitSpy = vi
      .spyOn(sessionImportApi, "commitSessionImport")
      .mockImplementation((input, signal) => {
        callIndex += 1;
        if (callIndex === 1) {
          return Promise.resolve({
            imported: input.sessions.map((session) => ({
              sessionId: session.sessionId,
              threadId: `thr_${session.sessionId}`,
              projectId: "proj_1",
              projectCreated: session.sessionId === "sess-1",
              alreadyImported: false,
            })),
            failed: [],
          });
        }
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            const abortError = new Error("Aborted");
            abortError.name = "AbortError";
            reject(abortError);
          });
        });
      });

    renderWithQueryClient(
      <AgentSessionImportBrowser
        active
        initialHostId="host_local"
        initialProviderId="alpha-agent"
        singleProviderMode
      />,
    );

    const selectAll = await screen.findByRole("checkbox", {
      name: "Select all conversations",
    });
    fireEvent.click(selectAll);

    const importButton = screen.getByRole("button", {
      name: /Import selected \(105\)/i,
    });
    fireEvent.click(importButton);

    const progressBar = await screen.findByRole("progressbar", {
      name: "Conversation import progress",
    });
    await waitFor(() => {
      expect(progressBar.getAttribute("aria-valuenow")).toBe("5");
      expect(progressBar.getAttribute("aria-valuemax")).toBe("105");
    });

    fireEvent.click(screen.getByRole("button", { name: /Stop/i }));

    expect(
      await screen.findByText(
        /Stopped · imported 5 conversations · created 1 project/i,
      ),
    ).toBeTruthy();
    expect(commitSpy).toHaveBeenCalledTimes(2);
    expect(commitSpy.mock.calls[0]?.[0].sessions).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: /Import selected \(100\)/i }),
    ).toBeTruthy();
  });

  it("renders localized Simplified and Traditional Chinese copy when app locale changes", async () => {
    vi.spyOn(sessionImportApi, "fetchSessionImportProviders").mockResolvedValue(
      {
        hostId: "host_local",
        hostName: "MacBook Pro",
        providers: [],
      },
    );

    await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
    await act(async () => {
      setPreferredLocale("zh-CN");
      syncI18nextLocale("zh-CN");
      await appI18next.changeLanguage("zh-CN");
    });

    renderWithQueryClient(<AgentSessionImportBrowser active />);

    expect(await screen.findByText("本地 Agent")).toBeTruthy();
    expect(screen.getByText("未发现受支持的本地 Agent 存储")).toBeTruthy();
    expect(screen.getByRole("button", { name: "刷新" })).toBeTruthy();

    await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
    await act(async () => {
      setPreferredLocale("zh-TW");
      syncI18nextLocale("zh-TW");
      await appI18next.changeLanguage("zh-TW");
    });

    expect(await screen.findByText("本機 Agent")).toBeTruthy();
    expect(screen.getByText("未發現支援的本機 Agent 儲存位置")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新整理" })).toBeTruthy();
  });
});
