// @vitest-environment jsdom

import { createStore } from "jotai";
import type { PointerEvent as ReactPointerEvent } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitLayoutAtom } from "@/lib/split-layout/atoms";
import { findPaneByThread, type SplitLayout } from "@/lib/split-layout";
import type { SplitDragConfig } from "@/lib/split-drag";

const beginSplitDragMock = vi.hoisted(() =>
  vi.fn<(config: SplitDragConfig) => void>(),
);

vi.mock("@/lib/split-drag", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/split-drag")>();
  return {
    ...actual,
    beginSplitDrag: beginSplitDragMock,
  };
});

import { beginSidebarPaneContentSplitDrag } from "./usePaneContentSplitDrag";

function pinnedSplitLayout(): SplitLayout {
  return {
    root: {
      type: "split",
      dir: "row",
      sizes: [0.5, 0.5],
      children: [
        {
          type: "pane",
          paneId: "pane-1",
          content: {
            kind: "thread",
            projectId: "proj-1",
            threadId: "thr-1",
          },
          pinned: true,
        },
        {
          type: "pane",
          paneId: "pane-2",
          content: {
            kind: "thread",
            projectId: "proj-1",
            threadId: "thr-2",
          },
        },
      ],
    },
    focusedPaneId: "pane-1",
  };
}

function fakePointerEvent(): ReactPointerEvent<HTMLElement> {
  const element = document.createElement("div");
  element.getBoundingClientRect = () => new DOMRect(0, 0, 200, 32);
  return {
    button: 0,
    clientX: 100,
    clientY: 16,
    currentTarget: element,
  } as unknown as ReactPointerEvent<HTMLElement>;
}

describe("beginSidebarPaneContentSplitDrag with pinned panes", () => {
  beforeEach(() => {
    beginSplitDragMock.mockReset();
  });

  it("blocks center replacement on a pinned pane while still allowing edge splits and already-open focus", () => {
    const store = createStore();
    const initial = pinnedSplitLayout();
    store.set(splitLayoutAtom, initial);
    const navigate = vi.fn();

    beginSidebarPaneContentSplitDrag({
      event: fakePointerEvent(),
      store,
      navigate,
      content: { kind: "thread", projectId: "proj-1", threadId: "thr-3" },
      label: "Thread 3",
    });

    const config = beginSplitDragMock.mock.calls[0]?.[0];
    if (config === undefined) {
      throw new Error("Expected beginSplitDrag to be called");
    }

    expect(config.decide("pane-1", "center")).toBeNull();
    expect(config.decide("pane-2", "center")).toEqual({
      zone: "center",
      label: "Replace this chat",
    });
    expect(config.decide("pane-1", "right")).toEqual({
      zone: "right",
      label: "Split right",
    });

    config.onDrop({ paneId: "pane-1", zone: "center" });
    expect(store.get(splitLayoutAtom)).toBe(initial);
    expect(navigate).not.toHaveBeenCalled();

    config.onDrop({ paneId: "pane-1", zone: "right" });
    const afterEdgeDrop = store.get(splitLayoutAtom)!;
    expect(
      findPaneByThread(afterEdgeDrop.root, "proj-1", "thr-1")?.paneId,
    ).toBe("pane-1");
    expect(
      findPaneByThread(afterEdgeDrop.root, "proj-1", "thr-3")?.paneId,
    ).toBe("pane-3");
    expect(navigate).toHaveBeenCalledWith(
      "/projects/proj-1/threads/thr-3",
      undefined,
    );
  });

  it("still focuses an already-open thread when dropped onto a pinned pane", () => {
    const store = createStore();
    store.set(splitLayoutAtom, pinnedSplitLayout());
    const navigate = vi.fn();

    beginSidebarPaneContentSplitDrag({
      event: fakePointerEvent(),
      store,
      navigate,
      content: { kind: "thread", projectId: "proj-1", threadId: "thr-2" },
      label: "Thread 2",
    });

    const config = beginSplitDragMock.mock.calls[0]?.[0];
    if (config === undefined) {
      throw new Error("Expected beginSplitDrag to be called");
    }

    expect(config.decide("pane-1", "center")).toEqual({
      zone: "center",
      label: "Already open — focus pane",
    });

    config.onDrop({ paneId: "pane-1", zone: "center" });
    expect(store.get(splitLayoutAtom)?.focusedPaneId).toBe("pane-2");
    expect(navigate).toHaveBeenCalledWith("/projects/proj-1/threads/thr-2", {
      replace: true,
    });
  });
});
