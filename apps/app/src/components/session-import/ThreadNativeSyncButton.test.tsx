// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as sessionImportApi from "@/lib/session-import-api";
import { ThreadNativeSyncButton } from "./ThreadNativeSyncButton";

function renderButton(
  props: React.ComponentProps<typeof ThreadNativeSyncButton>,
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ThreadNativeSyncButton {...props} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("ThreadNativeSyncButton", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("checks sync status on open, highlights when updates exist, and syncs on click", async () => {
    const statusSpy = vi
      .spyOn(sessionImportApi, "fetchSessionImportSyncStatus")
      .mockResolvedValue({
        threads: [
          {
            threadId: "thr_1",
            providerId: "demo-agent",
            hostId: "host_1",
            sessionId: "sess_1",
            nativeUpdatedAt: "2026-04-03T00:00:00.000Z",
            localUpdatedAt: "2026-04-02T00:00:00.000Z",
            title: "Updated chat",
          },
        ],
      });
    const syncSpy = vi
      .spyOn(sessionImportApi, "syncSessionImportThread")
      .mockResolvedValue({
        threadId: "thr_1",
        addedTurns: 3,
        addedItems: 6,
        updatedTitle: null,
        updatedAt: "2026-04-03T00:00:00.000Z",
        upToDate: false,
      });

    const syncedEvents: string[] = [];
    const onSynced = (event: Event) => {
      const id = (event as CustomEvent<{ threadId?: string }>).detail?.threadId;
      if (id) syncedEvents.push(id);
    };
    window.addEventListener("bb:session-import-synced", onSynced);

    try {
      renderButton({
        threadId: "thr_1",
        supportsSessionImport: true,
        isActive: false,
        archived: false,
      });

      const button = await screen.findByRole("button", {
        name: /New messages detected in native agent/i,
      });
      expect(statusSpy).toHaveBeenCalledWith(
        { threadIds: ["thr_1"] },
        expect.any(AbortSignal),
      );
      expect(button.textContent).toContain("Sync");

      fireEvent.click(button);

      await waitFor(() => {
        expect(syncSpy).toHaveBeenCalledWith({ threadId: "thr_1" });
      });
      expect(syncedEvents).toEqual(["thr_1"]);

      await waitFor(() => {
        expect(
          screen.getByRole("button", {
            name: /Sync new messages from native agent/i,
          }),
        ).toBeTruthy();
      });
    } finally {
      window.removeEventListener("bb:session-import-synced", onSynced);
    }
  });

  it("renders nothing when provider does not support session import or thread is archived", () => {
    const statusSpy = vi.spyOn(
      sessionImportApi,
      "fetchSessionImportSyncStatus",
    );
    const { container } = renderButton({
      threadId: "thr_2",
      supportsSessionImport: false,
      isActive: false,
      archived: false,
    });
    expect(container.firstChild).toBeNull();
    expect(statusSpy).not.toHaveBeenCalled();
  });
});
