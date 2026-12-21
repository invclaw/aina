import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppPanelController } from "@/lib/app-fixed-tab-navigation";
import { UNAVAILABLE_APP_PANEL_CONTROLLER } from "@/lib/app-fixed-tab-navigation";
import type { PluginCommandPaletteActionSlot } from "@/lib/plugin-slots";
import {
  resetPluginLogoStoreForTest,
  setPluginLogoUrls,
} from "@/lib/plugin-logos";
import {
  resetPluginLocalesForTest,
  setPluginLocalesForTest,
} from "@/lib/plugin-locales";
import { unavailablePluginActionContext } from "@/lib/plugin-action-context-provider";
import { createPluginPanelController } from "@/lib/plugin-panel-controller";
import { buildPluginPaletteActions } from "./palette-plugin-actions";

type AppCommandSlot = Extract<
  PluginCommandPaletteActionSlot,
  { target: "app" }
>;

function slot(
  overrides: Partial<AppCommandSlot> & { id: string },
): AppCommandSlot {
  return {
    target: "app",
    defaultShortcut: null,
    pluginId: "linear",
    generation: 1,
    title: `Title ${overrides.id}`,
    run: () => {},
    ...overrides,
  };
}

function build(
  slots: AppCommandSlot[],
  panel: AppPanelController | null = null,
) {
  return buildPluginPaletteActions({
    slots,
    threadId: "thr_1",
    projectId: "proj_1",
    actionContext: (pluginId) => ({
      ...unavailablePluginActionContext(pluginId),
      panel: createPluginPanelController(pluginId, () => panel),
    }),
  });
}

afterEach(() => {
  resetPluginLocalesForTest();
  resetPluginLogoStoreForTest();
  vi.restoreAllMocks();
});

describe("buildPluginPaletteActions", () => {
  it("drops a row whose isAvailable declines or throws", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rows = build([
      slot({ id: "listed" }),
      slot({ id: "declined", isAvailable: () => false }),
      slot({
        id: "exploded",
        isAvailable: () => {
          throw new Error("boom");
        },
      }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(["plugin:linear/listed"]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("routes panel and the retired openPanel to the focused surface's controller, or declines without one", () => {
    const panel: AppPanelController = {
      ...UNAVAILABLE_APP_PANEL_CONTROLLER,
      openTab: vi.fn(() => true),
      toggleTab: vi.fn(() => true),
      close: vi.fn(() => true),
    };
    const issueTab = {
      id: "issue-panel",
      context: { kind: "thread" },
      availability: "action",
    } as const;
    const results: boolean[] = [];
    const run = (
      context: Parameters<AppCommandSlot["run"]>[0] & {
        openPanel?: (options: { actionId: string }) => boolean;
      },
    ) => {
      results.push(
        context.panel.toggleTab({ tab: issueTab }),
        context.panel.close(),
        context.openPanel?.({ actionId: "issue-panel" }) ?? false,
      );
    };
    build([slot({ id: "panel", run })], panel)[0]?.run();
    const intent = {
      tab: { ownerId: "plugin-thread:linear", tabId: "issue-panel" },
      availability: "action",
    };
    expect(panel.toggleTab).toHaveBeenCalledWith(intent);
    expect(panel.openTab).toHaveBeenCalledWith(intent);
    expect(results).toEqual([true, true, true]);

    build([slot({ id: "panel", run })])[0]?.run();
    expect(results).toEqual([true, true, true, false, false, false]);
  });

  it("localizes command titles and group names only from each plugin's own locale catalog", () => {
    setPluginLogoUrls(
      new Map([
        [
          "prompt-library",
          {
            displayName: "Prompt Library",
            icon: null,
            compactIconUrl: null,
            logoUrl: null,
            logoDarkUrl: null,
            icons: new Map(),
          },
        ],
      ]),
    );

    const untranslated = build([
      slot({
        pluginId: "prompt-library",
        id: "search-prompts",
        title: "Search prompts",
      }),
    ])[0];
    expect(untranslated?.group).toBe("Prompt Library");
    expect(untranslated?.title).toBe("Search prompts");
    expect(untranslated?.aliases).toBeUndefined();

    setPluginLocalesForTest({
      "prompt-library": {
        manifest: { name: "提示词库" },
        commands: { "search-prompts": { title: "搜索提示词" } },
      },
    });
    const translated = build([
      slot({
        pluginId: "prompt-library",
        id: "search-prompts",
        title: "Search prompts",
      }),
    ])[0];
    expect(translated?.group).toBe("提示词库");
    expect(translated?.title).toBe("搜索提示词");
    expect(translated?.aliases).toEqual(["Search prompts", "Prompt Library"]);
  });
});
