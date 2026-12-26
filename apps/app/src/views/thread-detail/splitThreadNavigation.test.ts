import { describe, expect, it } from "vitest";
import {
  findPane,
  findPaneByContent,
  findPaneByThread,
  isPanePinned,
  listPanes,
  MAX_PANES,
  setPanePinned,
  splitPane,
} from "@/lib/split-layout";
import type { SplitLayout } from "@/lib/split-layout";
import {
  applyThreadOpenToLayout,
  applyThreadPaneActionToLayout,
  createSinglePaneLayout,
  focusedPaneRoute,
  paneContentForPathname,
  paneContentRoute,
  reconcileLayoutForContent,
} from "./splitThreadNavigation";

function twoPaneLayout(): SplitLayout {
  return splitPane(
    createSinglePaneLayout({ projectId: "p1", threadId: "thread-1" }),
    "pane-1",
    "right",
    {
      kind: "thread",
      projectId: "p1",
      threadId: "thread-2",
    },
  );
}

function eightPaneLayout(): SplitLayout {
  let layout = twoPaneLayout();
  for (let index = 3; index <= MAX_PANES; index += 1) {
    layout = applyThreadOpenToLayout(
      layout,
      { projectId: "p1", threadId: `thread-${index}` },
      "right",
    );
  }
  return layout;
}

describe("mixed page navigation", () => {
  it("keeps New Thread as a singleton and focuses its existing pane", () => {
    const withCompose = splitPane(twoPaneLayout(), "pane-2", "bottom", {
      kind: "new-thread",
    });

    const after = reconcileLayoutForContent(withCompose, {
      kind: "new-thread",
    });

    expect(listPanes(after.root)).toHaveLength(3);
    expect(after.focusedPaneId).toBe(
      findPaneByContent(after.root, { kind: "new-thread" })?.paneId,
    );
    expect(focusedPaneRoute(after)).toBe("/");
  });

  it("reconciles query-only navigation and clears search on return to the bare panel", () => {
    const panel = {
      kind: "plugin-panel",
      pluginId: "notes",
      panelPath: "notes",
      subPath: "",
    } as const;
    const before = splitPane(twoPaneLayout(), "pane-1", "bottom", panel);
    const filtered = reconcileLayoutForContent(before, {
      ...panel,
      search: "?q=word",
    });
    expect(focusedPaneRoute(filtered)).toBe("/plugins/notes/notes?q=word");
    const cleared = reconcileLayoutForContent(filtered, panel);
    expect(focusedPaneRoute(cleared)).toBe("/plugins/notes/notes");
    expect(listPanes(cleared.root)).toHaveLength(3);
  });

  it("updates a plugin pane's subpath without duplicating the panel", () => {
    const plugin = {
      kind: "plugin-panel",
      pluginId: "notes",
      panelPath: "notes",
      subPath: "inbox.md",
    } as const;
    const before = splitPane(twoPaneLayout(), "pane-1", "bottom", plugin);

    const after = reconcileLayoutForContent(before, {
      ...plugin,
      subPath: "work/today.md",
    });

    expect(listPanes(after.root)).toHaveLength(3);
    expect(findPaneByContent(after.root, plugin)?.content).toEqual({
      ...plugin,
      subPath: "work/today.md",
    });
    expect(focusedPaneRoute(after)).toBe("/plugins/notes/notes/work/today.md");
  });

  it("keeps a plugin pane whose URL hid dot segments behind %2F inside the panel", () => {
    const content = paneContentForPathname(
      "/plugins/evil/panel/x%2F..%2F..%2F..%2F..%2Fsettings",
    );
    expect(content).toMatchObject({ subPath: "x/../../../../settings" });
    if (content === null) throw new Error("expected plugin panel content");

    expect(paneContentRoute(content)).toBe("/plugins/evil/panel/x/settings");
  });

  it("replaces the most recently focused unpinned pane when the focused pane is pinned", () => {
    const three = splitPane(twoPaneLayout(), "pane-2", "right", {
      kind: "thread",
      projectId: "p1",
      threadId: "thread-3",
    });
    const pinnedFocus = setPanePinned(three, "pane-3", true);

    const after = reconcileLayoutForContent(
      pinnedFocus,
      { kind: "new-thread" },
      { recentPaneIds: ["pane-3", "pane-1", "pane-2"] },
    );

    expect(listPanes(after.root)).toHaveLength(3);
    expect(findPaneByThread(after.root, "p1", "thread-3")?.paneId).toBe(
      "pane-3",
    );
    expect(isPanePinned(findPane(after.root, "pane-3")!)).toBe(true);
    expect(findPaneByContent(after.root, { kind: "new-thread" })?.paneId).toBe(
      "pane-1",
    );
    expect(after.focusedPaneId).toBe("pane-1");
  });

  it("opens a new split pane when every open pane is pinned and reuses it on later navigation", () => {
    const bothPinned = setPanePinned(
      setPanePinned(twoPaneLayout(), "pane-1", true),
      "pane-2",
      true,
    );

    const withNewThread = reconcileLayoutForContent(bothPinned, {
      kind: "new-thread",
    });
    expect(listPanes(withNewThread.root)).toHaveLength(3);
    expect(findPaneByThread(withNewThread.root, "p1", "thread-1")?.paneId).toBe(
      "pane-1",
    );
    expect(findPaneByThread(withNewThread.root, "p1", "thread-2")?.paneId).toBe(
      "pane-2",
    );
    expect(
      findPaneByContent(withNewThread.root, { kind: "new-thread" })?.paneId,
    ).toBe("pane-3");
    expect(withNewThread.focusedPaneId).toBe("pane-3");

    const withThreadThree = reconcileLayoutForContent(withNewThread, {
      kind: "thread",
      projectId: "p1",
      threadId: "thread-3",
    });
    expect(listPanes(withThreadThree.root)).toHaveLength(3);
    expect(
      findPaneByThread(withThreadThree.root, "p1", "thread-3")?.paneId,
    ).toBe("pane-3");
    expect(
      findPaneByThread(withThreadThree.root, "p1", "thread-1"),
    ).not.toBeNull();
    expect(
      findPaneByThread(withThreadThree.root, "p1", "thread-2"),
    ).not.toBeNull();
  });

  it("leaves the layout unchanged when all eight panes are pinned", () => {
    let allPinned = eightPaneLayout();
    for (const pane of listPanes(allPinned.root)) {
      allPinned = setPanePinned(allPinned, pane.paneId, true);
    }

    expect(
      reconcileLayoutForContent(allPinned, {
        kind: "thread",
        projectId: "p2",
        threadId: "thread-9",
      }),
    ).toBe(allPinned);
  });
});

describe("applyThreadOpenToLayout", () => {
  it("splits from the focused pane and focuses the opened thread", () => {
    const before = twoPaneLayout();
    const after = applyThreadOpenToLayout(
      before,
      { projectId: "p2", threadId: "thread-3" },
      "down",
    );

    expect(listPanes(after.root)).toHaveLength(3);
    expect(findPaneByThread(after.root, "p2", "thread-3")?.paneId).toBe(
      after.focusedPaneId,
    );
  });

  it("focuses an already-open thread instead of duplicating it", () => {
    const before = twoPaneLayout();
    const after = applyThreadOpenToLayout(
      before,
      { projectId: "p1", threadId: "thread-1" },
      "right",
    );

    expect(listPanes(after.root)).toHaveLength(2);
    expect(after.focusedPaneId).toBe("pane-1");
  });

  it("creates panes five through eight, then replaces the focused pane for a ninth open", () => {
    const eight = eightPaneLayout();
    const focusedPaneId = eight.focusedPaneId;

    expect(listPanes(eight.root)).toHaveLength(MAX_PANES);
    expect(eight.root).toMatchObject({
      type: "split",
      dir: "row",
      sizes: Array.from({ length: MAX_PANES }, () => 1 / MAX_PANES),
    });
    for (let index = 5; index <= MAX_PANES; index += 1) {
      expect(
        findPaneByThread(eight.root, "p1", `thread-${index}`),
      ).not.toBeNull();
    }

    const after = applyThreadOpenToLayout(
      eight,
      { projectId: "p2", threadId: "thread-9" },
      "left",
    );

    expect(listPanes(after.root)).toHaveLength(MAX_PANES);
    expect(after.focusedPaneId).toBe(focusedPaneId);
    expect(findPaneByThread(after.root, "p2", "thread-9")?.paneId).toBe(
      focusedPaneId,
    );
    expect(findPaneByThread(after.root, "p1", "thread-8")).toBeNull();
  });

  it("protects pinned panes on replace opens and at the eight-pane cap", () => {
    const pinnedFocused = setPanePinned(twoPaneLayout(), "pane-2", true);
    const replacedUnpinned = applyThreadOpenToLayout(
      pinnedFocused,
      { projectId: "p1", threadId: "thread-3" },
      "replace",
    );
    expect(listPanes(replacedUnpinned.root)).toHaveLength(2);
    expect(
      findPaneByThread(replacedUnpinned.root, "p1", "thread-2")?.paneId,
    ).toBe("pane-2");
    expect(
      findPaneByThread(replacedUnpinned.root, "p1", "thread-3")?.paneId,
    ).toBe("pane-1");

    const bothPinned = setPanePinned(pinnedFocused, "pane-1", true);
    const splitInstead = applyThreadOpenToLayout(
      bothPinned,
      { projectId: "p1", threadId: "thread-3" },
      "replace",
    );
    expect(listPanes(splitInstead.root)).toHaveLength(3);
    expect(findPaneByThread(splitInstead.root, "p1", "thread-3")?.paneId).toBe(
      "pane-3",
    );

    let allEightPinned = eightPaneLayout();
    for (const pane of listPanes(allEightPinned.root)) {
      allEightPinned = setPanePinned(allEightPinned, pane.paneId, true);
    }
    expect(
      applyThreadOpenToLayout(
        allEightPinned,
        { projectId: "p2", threadId: "thread-9" },
        "right",
      ),
    ).toBe(allEightPinned);
  });
});

describe("applyThreadPaneActionToLayout", () => {
  it("focuses and maximizes the targeted open thread without changing the tree", () => {
    const before = twoPaneLayout();
    const result = applyThreadPaneActionToLayout(
      before,
      null,
      { projectId: "p1", threadId: "thread-1" },
      "maximize",
    );

    expect(result.layout.root).toEqual(before.root);
    expect(result.layout.focusedPaneId).toBe("pane-1");
    expect(result.maximizedPaneId).toBe("pane-1");
    expect(result.dimInactiveSplits).toBeNull();
  });

  it("restores only the targeted maximized pane and toggles it back", () => {
    const before = twoPaneLayout();
    const restored = applyThreadPaneActionToLayout(
      before,
      "pane-2",
      { projectId: "p1", threadId: "thread-2" },
      "restore",
    );
    expect(restored).toEqual({
      layout: before,
      maximizedPaneId: null,
      dimInactiveSplits: null,
    });

    const toggled = applyThreadPaneActionToLayout(
      restored.layout,
      restored.maximizedPaneId,
      { projectId: "p1", threadId: "thread-2" },
      "toggle",
    );
    expect(toggled.maximizedPaneId).toBe("pane-2");
  });

  it.each([
    ["spotlight", true],
    ["clear-spotlight", false],
  ] as const)(
    "focuses the target for %s and returns the preference",
    (action, expected) => {
      const before = twoPaneLayout();
      const result = applyThreadPaneActionToLayout(
        before,
        null,
        { projectId: "p1", threadId: "thread-1" },
        action,
      );

      expect(result.layout.root).toEqual(before.root);
      expect(result.layout.focusedPaneId).toBe("pane-1");
      expect(result.maximizedPaneId).toBeNull();
      expect(result.dimInactiveSplits).toBe(expected);
    },
  );

  it("is a no-op when the target is not open", () => {
    const before = twoPaneLayout();
    expect(
      applyThreadPaneActionToLayout(
        before,
        "pane-2",
        { projectId: "p1", threadId: "missing" },
        "maximize",
      ),
    ).toEqual({
      layout: before,
      maximizedPaneId: "pane-2",
      dimInactiveSplits: null,
    });
  });

  it("pins, unpins, and toggles pin on an open split pane without stealing focus", () => {
    const before = twoPaneLayout();
    expect(before.focusedPaneId).toBe("pane-2");

    const pinned = applyThreadPaneActionToLayout(
      before,
      null,
      { projectId: "p1", threadId: "thread-1" },
      "pin",
    );
    expect(pinned.layout.focusedPaneId).toBe("pane-2");
    expect(isPanePinned(findPane(pinned.layout.root, "pane-1")!)).toBe(true);
    expect(pinned.maximizedPaneId).toBeNull();
    expect(pinned.dimInactiveSplits).toBeNull();

    const toggledOff = applyThreadPaneActionToLayout(
      pinned.layout,
      null,
      { projectId: "p1", threadId: "thread-1" },
      "toggle-pin",
    );
    expect(toggledOff.layout.focusedPaneId).toBe("pane-2");
    expect(isPanePinned(findPane(toggledOff.layout.root, "pane-1")!)).toBe(
      false,
    );

    const toggledOn = applyThreadPaneActionToLayout(
      toggledOff.layout,
      null,
      { projectId: "p1", threadId: "thread-1" },
      "toggle-pin",
    );
    expect(isPanePinned(findPane(toggledOn.layout.root, "pane-1")!)).toBe(true);

    const unpinned = applyThreadPaneActionToLayout(
      toggledOn.layout,
      null,
      { projectId: "p1", threadId: "thread-1" },
      "unpin",
    );
    expect(isPanePinned(findPane(unpinned.layout.root, "pane-1")!)).toBe(false);
  });
});
