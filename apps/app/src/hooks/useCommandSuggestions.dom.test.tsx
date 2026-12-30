// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PromptMentionCommandTrigger } from "@bb/domain";
import type { CommandListResponse } from "@bb/server-contract";
import { createDeferredPromise } from "@bb/test-helpers";
import { sdk } from "@/lib/sdk";
import { createQueryClientTestHarness } from "@/test/queryClientTestHarness";
import { useCommandSuggestions } from "./useCommandSuggestions";

vi.mock("@/lib/sdk", () => ({
  sdk: {
    projects: {
      commands: vi.fn(),
    },
  },
}));

vi.mock("@/hooks/useRealtimeSubscription", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useRealtimeSubscription")>()),
  useProjectDetailRealtimeSubscription: () => {},
}));

afterEach(() => {
  vi.clearAllMocks();
});

interface CommandQuery {
  trigger: PromptMentionCommandTrigger | null;
  text: string | null;
}

function renderCommandSuggestions() {
  const { wrapper } = createQueryClientTestHarness();
  const initialProps: CommandQuery = { trigger: null, text: null };
  return renderHook(
    ({ trigger, text }: CommandQuery) =>
      useCommandSuggestions({
        projectId: "project-1",
        providerId: "codex",
        commandScope: "thread",
        skillsTriggers: ["/", "$"],
        environmentId: "env-1",
        activeTrigger: trigger,
        query: text,
      }),
    { wrapper, initialProps },
  );
}

describe("useCommandSuggestions", () => {
  it("loads the catalog only once a command trigger is typed", async () => {
    const catalog = createDeferredPromise<CommandListResponse>();
    vi.mocked(sdk.projects.commands).mockReturnValue(catalog.promise);
    const { result, rerender } = renderCommandSuggestions();

    expect(sdk.projects.commands).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);

    rerender({ trigger: "/", text: "" });

    expect(sdk.projects.commands).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({
      isLoading: true,
      suggestions: [],
    });

    catalog.resolve({
      commands: [
        {
          name: "review",
          source: "command",
          origin: "user",
          description: null,
          argumentHint: null,
          submitOnSelect: false,
        },
      ],
      frequentSkills: [],
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.suggestions.map(({ name }) => name)).toEqual([
      "review",
    ]);
  });

  it("keeps the frequent skills fixed while the menu is open and updates them on reopen", async () => {
    const response = (...frequentSkills: string[]) => ({
      commands: [],
      frequentSkills,
    });
    const refresh = createDeferredPromise<CommandListResponse>();
    vi.mocked(sdk.projects.commands)
      .mockResolvedValueOnce(response("retro"))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValue(response("handoff"));
    const { result, rerender } = renderCommandSuggestions();

    rerender({ trigger: "/", text: "" });
    await waitFor(() =>
      expect(result.current.frequentSkills).toEqual(["retro"]),
    );
    rerender({ trigger: null, text: null });

    rerender({ trigger: "/", text: "" });
    refresh.resolve(response("handoff"));
    await waitFor(() => expect(result.current.isRefreshing).toBe(false));
    await act(async () => {
      await refresh.promise;
    });
    expect(result.current.frequentSkills).toEqual(["retro"]);

    rerender({ trigger: null, text: null });
    rerender({ trigger: "/", text: "" });
    await waitFor(() =>
      expect(result.current.frequentSkills).toEqual(["handoff"]),
    );
  });
});
