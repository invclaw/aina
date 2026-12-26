import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { splitLayoutAtom } from "./atoms";
import { openThread } from "./openThread";
import {
  countPanes,
  findPane,
  findPaneByThread,
  isPanePinned,
  type SplitLayout,
} from "./index";

function layout(threadId = "thread-1"): SplitLayout {
  return {
    root: {
      type: "pane",
      paneId: "pane-1",
      content: { kind: "thread", projectId: "project-1", threadId },
    },
    focusedPaneId: "pane-1",
  };
}

function eightPanes(
  pinnedPaneIds: ReadonlySet<string> = new Set(),
): SplitLayout {
  return {
    root: {
      type: "split",
      dir: "row",
      sizes: Array.from({ length: 8 }, () => 0.125),
      children: Array.from({ length: 8 }, (_, index) => {
        const paneId = `pane-${index + 1}`;
        return {
          type: "pane" as const,
          paneId,
          content: {
            kind: "thread" as const,
            projectId: "project-1",
            threadId: `thread-${index + 1}`,
          },
          ...(pinnedPaneIds.has(paneId) ? { pinned: true } : {}),
        };
      }),
    },
    focusedPaneId: "pane-1",
  };
}

function createLayoutStore(initial: SplitLayout | null) {
  const store = createStore();
  store.set(splitLayoutAtom, initial);
  return store;
}

describe("openThread", () => {
  it("preserves search deep-link state when creating a split", () => {
    const store = createLayoutStore(layout());
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-2",
      split: {
        zone: "right",
        store,
        isCompact: false,
      },
      state: { searchMessageSeq: 42, searchThreadId: "thread-2" },
    });

    expect(store.get(splitLayoutAtom)?.root.type).toBe("split");
    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-2",
      {
        state: { searchMessageSeq: 42, searchThreadId: "thread-2" },
      },
    );
  });

  it("keeps replace semantics and state when the result is already open", () => {
    const store = createLayoutStore(layout("thread-2"));
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-2",
      split: {
        zone: "right",
        store,
        isCompact: false,
      },
      state: { searchMessageSeq: 7, searchThreadId: "thread-2" },
    });

    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-2",
      {
        replace: true,
        state: { searchMessageSeq: 7, searchThreadId: "thread-2" },
      },
    );
  });

  it("coerces to a replace of the focused pane at the eight-pane cap", () => {
    const store = createLayoutStore(eightPanes());
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-9",
      split: {
        zone: "right",
        store,
        isCompact: false,
      },
    });

    const current = store.get(splitLayoutAtom)!;
    expect(countPanes(current.root)).toBe(8);
    expect(
      findPaneByThread(current.root, "project-1", "thread-9")?.paneId,
    ).toBe("pane-1");
    expect(findPaneByThread(current.root, "project-1", "thread-1")).toBeNull();
    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-9",
    );
  });

  it("replaces an unpinned pane instead of a pinned focused pane at the eight-pane cap", () => {
    const store = createLayoutStore(eightPanes(new Set(["pane-1"])));
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-9",
      split: {
        zone: "right",
        store,
        isCompact: false,
      },
    });

    const current = store.get(splitLayoutAtom)!;
    expect(
      findPaneByThread(current.root, "project-1", "thread-1")?.paneId,
    ).toBe("pane-1");
    expect(isPanePinned(findPane(current.root, "pane-1")!)).toBe(true);
    expect(
      findPaneByThread(current.root, "project-1", "thread-9")?.paneId,
    ).toBe("pane-2");
    expect(current.focusedPaneId).toBe("pane-2");
    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-9",
    );
  });

  it("does not overwrite or navigate when all eight panes are pinned", () => {
    const allPinned = eightPanes(
      new Set(Array.from({ length: 8 }, (_, index) => `pane-${index + 1}`)),
    );
    const store = createLayoutStore(allPinned);
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-9",
      split: {
        zone: "right",
        store,
        isCompact: false,
      },
    });

    expect(store.get(splitLayoutAtom)).toBe(allPinned);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("plain-navigates without touching the layout on compact viewports", () => {
    const initial = layout();
    const store = createLayoutStore(initial);
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-9",
      split: {
        zone: "right",
        store,
        isCompact: true,
      },
    });

    expect(store.get(splitLayoutAtom)).toBe(initial);
    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-9",
    );
  });

  it("replaces the history entry on compact viewports when the thread is already open", () => {
    const initial = layout();
    const store = createLayoutStore(initial);
    const navigate = vi.fn();
    openThread({
      navigate,
      projectId: "project-1",
      threadId: "thread-1",
      split: {
        zone: "right",
        store,
        isCompact: true,
      },
    });

    expect(store.get(splitLayoutAtom)).toBe(initial);
    expect(navigate).toHaveBeenCalledWith(
      "/projects/project-1/threads/thread-1",
      { replace: true },
    );
  });
});
