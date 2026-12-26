// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExperimentalThreadRowMetadataDataInput,
  ExperimentalThreadRowMetadataProps,
} from "@get-bb/plugin-sdk";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import { resetAllCrashedPluginSlotsForTest } from "@/components/plugin/PluginSlotMount";
import {
  removePluginSlotRegistrations,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import { toPluginSidebarThread } from "@/lib/plugin-sidebar-threads";
import { makePluginRegistrationSet } from "@/test/fixtures/plugins";
import { ThreadRowMetadata } from "./ThreadRowMetadata";
import { ThreadRowMetadataCollectorsView } from "./ThreadRowMetadataCollectorsView";

const thread = toPluginSidebarThread(makeThreadListEntry({ id: "thr_row" }));
const otherThread = toPluginSidebarThread(
  makeThreadListEntry({ id: "thr_other" }),
);

vi.mock("@/lib/plugin-sidebar-hooks", () => ({
  useSidebarThreads: () => ({ threads: [thread, otherThread] }),
}));

const archivedThread = toPluginSidebarThread(
  makeThreadListEntry({ id: "thr_archived" }),
);

function item(label: string) {
  return function Item({
    thread,
  }: ExperimentalThreadRowMetadataProps<unknown>) {
    return <span data-testid={label}>{thread.id}</span>;
  };
}

function Crashes(): never {
  throw new Error("row metadata crashed");
}

function renderRow() {
  const view = render(
    <div data-testid="row">
      <ThreadRowMetadata thread={thread} />
    </div>,
  );
  return { ...view, row: screen.getByTestId("row") };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  removePluginSlotRegistrations("demo");
  resetAllCrashedPluginSlotsForTest();
  vi.useRealTimers();
});

describe("thread row metadata", () => {
  it("mounts every row's items at once, whether or not the row is on screen", () => {
    setPluginSlotRegistrations(
      "demo",
      makePluginRegistrationSet({
        threadRowMetadata: [{ id: "badge", component: item("badge") }],
      }),
    );
    render(
      <>
        <ThreadRowMetadata thread={thread} />
        <ThreadRowMetadata thread={otherThread} />
      </>,
    );
    expect(
      screen.getAllByTestId("badge").map((badge) => badge.textContent),
    ).toEqual([thread.id, otherThread.id]);
  });

  it("runs useData once for every listable thread while a line is mounted, and draws rows from its result", async () => {
    const calls: string[][] = [];
    function useData({ threads }: ExperimentalThreadRowMetadataDataInput) {
      calls.push(threads.map((listed) => listed.id));
      return new Map(threads.map((listed) => [listed.id, `pr:${listed.id}`]));
    }
    function Badge({
      thread,
      data,
    }: ExperimentalThreadRowMetadataProps<unknown>) {
      const label = data instanceof Map ? data.get(thread.id) : undefined;
      return <span data-testid="badge">{String(label)}</span>;
    }
    setPluginSlotRegistrations(
      "demo",
      makePluginRegistrationSet({
        threadRowMetadata: [{ id: "badge", useData, component: Badge }],
      }),
    );
    render(<ThreadRowMetadataCollectorsView />);
    await act(async () => {});
    expect(calls).toEqual([]);

    const line = render(<ThreadRowMetadata thread={archivedThread} />);
    expect(screen.queryByTestId("badge")).toBeNull();
    await act(async () => {});
    expect(calls.at(-1)).toEqual([
      thread.id,
      otherThread.id,
      archivedThread.id,
    ]);
    expect(screen.getByTestId("badge").textContent).toBe("pr:thr_archived");

    line.unmount();
    await act(async () => {});
    const settled = calls.length;
    render(<ThreadRowMetadata thread={thread} />);
    await act(async () => {});
    expect(calls.slice(settled).at(-1)).toEqual([thread.id, otherThread.id]);
  });

  it("shows the metadata line only while one of them draws something, including updates the item makes itself", async () => {
    function Late() {
      const [ready, setReady] = useState(false);
      useEffect(() => {
        const timer = setTimeout(() => setReady(true), 50);
        return () => clearTimeout(timer);
      }, []);
      return ready ? <span data-testid="late">late</span> : null;
    }
    setPluginSlotRegistrations(
      "demo",
      makePluginRegistrationSet({
        threadRowMetadata: [{ id: "late", component: Late }],
      }),
    );
    const { row } = renderRow();
    const container = row.querySelector("[data-thread-row-metadata]")!;
    expect(container.hasAttribute("data-has-items")).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.getByTestId("late")).toBeTruthy();
    expect(container.hasAttribute("data-has-items")).toBe(true);
  });

  it("orders items, renders nothing without contributions, and drops only a crashing item", () => {
    const empty = renderRow();
    expect(empty.row.querySelector("[data-thread-row-metadata]")).toBeNull();
    empty.unmount();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    setPluginSlotRegistrations(
      "demo",
      makePluginRegistrationSet({
        threadRowMetadata: [
          { id: "unordered", component: item("unordered") },
          { id: "crash", order: 1, component: Crashes },
          { id: "second", order: 2, component: item("second") },
          { id: "first", order: 0, component: item("first") },
        ],
      }),
    );
    const { row } = renderRow();
    expect(
      [...row.querySelectorAll("[data-testid]")].map((element) =>
        element.getAttribute("data-testid"),
      ),
    ).toEqual(["first", "second", "unordered"]);
  });

  it.each(["before-title", "before-project"] as const)(
    "isolates %s placement collectors and DOM from metadata line slots",
    async (placement) => {
      const metadataDataCalls: string[][] = [];
      const inlineDataCalls: string[][] = [];
      setPluginSlotRegistrations(
        "demo",
        makePluginRegistrationSet({
          threadRowMetadata: [
            {
              id: "pr",
              placement: "metadata",
              useData({ threads }: ExperimentalThreadRowMetadataDataInput) {
                metadataDataCalls.push(threads.map((listed) => listed.id));
                return "pr-data";
              },
              component: item("pr-badge"),
            },
            {
              id: "alarm",
              placement,
              useData({ threads }: ExperimentalThreadRowMetadataDataInput) {
                inlineDataCalls.push(threads.map((listed) => listed.id));
                return "alarm-data";
              },
              component: item("alarm-badge"),
            },
          ],
        }),
      );

      render(<ThreadRowMetadataCollectorsView />);
      const observeSpy = vi.spyOn(MutationObserver.prototype, "observe");
      const inline = render(
        <div data-testid="row-before">
          <ThreadRowMetadata thread={thread} placement={placement} />
        </div>,
      );
      await act(async () => {});

      expect(observeSpy).not.toHaveBeenCalled();
      observeSpy.mockRestore();
      expect(inlineDataCalls.at(-1)).toEqual([thread.id, otherThread.id]);
      expect(metadataDataCalls).toEqual([]);
      const container = screen
        .getByTestId("row-before")
        .querySelector(`[data-thread-row-${placement}]`);
      expect(container).not.toBeNull();
      expect(container?.className).toContain(
        "has-[>_[data-bb-plugin-root]:not(:empty)]:inline-flex",
      );
      expect(
        screen
          .getByTestId("row-before")
          .querySelector("[data-thread-row-metadata]"),
      ).toBeNull();
      expect(screen.getByTestId("alarm-badge").textContent).toBe(thread.id);
      expect(screen.queryByTestId("pr-badge")).toBeNull();
      inline.unmount();
    },
  );
});
