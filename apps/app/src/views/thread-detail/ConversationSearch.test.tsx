// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, fireEvent, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { TabVisibleContext } from "@/components/secondary-panel/tab-visibility";
import { sdk } from "@/lib/sdk";
import ConversationSearch from "./ConversationSearch";
import { SearchButton } from "./thread-search";
import { TimelineViewportProvider } from "@/lib/timeline-viewport";
import { SelectableMessageProse } from "@/components/thread/timeline/SelectableMessageProse";

const reveal = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plugin-sdk-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  experimental_useAppPanel: () => ({}),
}));
vi.mock("@/lib/plugin-navigation-hooks", () => ({
  useBbNavigate: () => ({ toThread: reveal }),
}));
it("wraps backwards to the last page, shows message time and reveals the exact sequence", async () => {
  const search = vi
    .spyOn(sdk.threads, "experimental_searchMessages")
    .mockImplementation(async ({ offset }) => ({
      total: 26,
      matches: [
        {
          sourceKind: "user_message",
          sourceSeq: offset === 25 ? 6 : 70,
          text: "A café",
          timestamp: 1000,
          highlightRanges: [{ start: 2, end: 6 }],
        },
      ],
    }));
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <TabVisibleContext.Provider value>
        <ConversationSearch threadId="thr_a" />
      </TabVisibleContext.Provider>
    </QueryClientProvider>,
  );
  try {
    const field = view.getByRole("searchbox");
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "cafe" } });
    const mark = await view.findByText("café");
    expect(mark.tagName).toBe("MARK");
    expect(mark.className).toContain("bg-primary/20");
    expect(mark.className).toContain("text-foreground");
    expect(view.getByText("1–25 of 26")).toBeTruthy();
    expect(view.container.querySelector("time")?.dateTime).toBe(
      "1970-01-01T00:00:01.000Z",
    );
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    await waitFor(() =>
      expect(reveal).toHaveBeenCalledWith("thr_a", { messageSeq: 6 }),
    );
    expect(search).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: "cafe", offset: 25, limit: 25 }),
    );
    search.mockResolvedValueOnce({
      total: 26,
      matches: [
        {
          sourceKind: "assistant_message",
          sourceSeq: 7,
          timestamp: null,
          text: "café",
          highlightRanges: [{ start: 0, end: 4 }],
        },
      ],
    });
    fireEvent.click(view.getByText("Refresh"));
    await waitFor(() =>
      expect(reveal).toHaveBeenLastCalledWith("thr_a", { messageSeq: 7 }),
    );
  } finally {
    view.unmount();
    client.clear();
    search.mockRestore();
  }
});

it("highlights inline markdown in older messages as they mount and clears on close", async () => {
  const registry = new Map<string, Set<Range>>();
  vi.stubGlobal("Highlight", Set);
  vi.stubGlobal("CSS", { ...CSS, highlights: registry });
  const client = new QueryClient();
  const search = vi
    .spyOn(sdk.threads, "experimental_searchMessages")
    .mockResolvedValue({ total: 0, matches: [] });
  function tree(open: boolean, loaded: boolean) {
    return (
      <QueryClientProvider client={client}>
        <TabVisibleContext.Provider value>
          {open && <ConversationSearch threadId="thr_a" />}
        </TabVisibleContext.Provider>
        <TimelineViewportProvider threadId="thr_a" messageIds={new Set()}>
          {loaded && (
            <SelectableMessageProse searchable>
              old ca<strong>fé</strong>
            </SelectableMessageProse>
          )}
        </TimelineViewportProvider>
      </QueryClientProvider>
    );
  }
  const view = render(tree(true, false));
  try {
    fireEvent.change(view.getByRole("searchbox"), {
      target: { value: "cafe" },
    });
    await view.findByText("No matching messages");
    view.rerender(tree(true, true));
    expect(
      [...registry.values()].flatMap((set) => Array.from(set, String)),
    ).toEqual(["café"]);
    view.rerender(tree(false, true));
    expect(
      [...registry.values()].flatMap((set) => Array.from(set, String)),
    ).toEqual([]);
  } finally {
    view.unmount();
    client.clear();
    search.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("renders SearchButton using shared header icon button chrome tokens", () => {
  const openTab = vi.fn(() => true);
  const view = render(
    <SearchButton
      threadId="thr_a"
      panel={{
        openTab,
        selectTab: vi.fn(() => true),
        toggleTab: vi.fn(() => true),
        closeTab: vi.fn(() => true),
        close: vi.fn(() => true),
        getTabs: vi.fn(() => ({ open: false, selectedKey: null, tabs: [] })),
      }}
    />,
  );
  try {
    const button = view.getByRole("button", { name: "Find in conversation" });
    expect(button.className).toContain("h-[28px]");
    expect(button.className).toContain("max-md:pointer-coarse:h-[36px]");
    expect(button.className).toContain("[&_[data-icon-root]]:size-[16px]");
    expect(button.className).toContain(
      "max-md:pointer-coarse:[&_[data-icon-root]]:size-[20px]",
    );
    expect(button.className).toContain("text-subtle-foreground/75");
    const icon = button.querySelector("[data-icon-root]");
    expect(icon?.getAttribute("class")).toContain("size-4");
    expect(icon?.getAttribute("class")).toContain(
      "max-md:pointer-coarse:size-5",
    );
  } finally {
    view.unmount();
  }
});

it("selects existing query text when reactivated and preserves total across page fetches", async () => {
  let resolvePage2!: (value: {
    total: number;
    matches: {
      sourceKind: "user_message";
      sourceSeq: number;
      text: string;
      timestamp: number;
      highlightRanges: { start: number; end: number }[];
    }[];
  }) => void;
  const search = vi
    .spyOn(sdk.threads, "experimental_searchMessages")
    .mockImplementation(({ offset }) => {
      if (offset === 25) {
        return new Promise((resolve) => {
          resolvePage2 = resolve;
        });
      }
      return Promise.resolve({
        total: 30,
        matches: [
          {
            sourceKind: "user_message",
            sourceSeq: 100,
            text: "hello world",
            timestamp: 1000,
            highlightRanges: [{ start: 0, end: 5 }],
          },
        ],
      });
    });
  const client = new QueryClient();
  const tree = (visible: boolean) => (
    <QueryClientProvider client={client}>
      <TabVisibleContext.Provider value={visible}>
        <ConversationSearch threadId="thr_a" />
      </TabVisibleContext.Provider>
    </QueryClientProvider>
  );
  const view = render(tree(true));
  try {
    const field = view.getByRole("searchbox") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "hello" } });
    await view.findByText("1–25 of 30");

    view.rerender(tree(false));
    const selectSpy = vi.spyOn(field, "select");
    view.rerender(tree(true));
    expect(selectSpy).toHaveBeenCalled();

    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    await waitFor(() => expect(resolvePage2).toBeTypeOf("function"));
    fireEvent.keyDown(field, { key: "Enter" });
    resolvePage2({
      total: 30,
      matches: [
        {
          sourceKind: "user_message",
          sourceSeq: 50,
          text: "hello page 2",
          timestamp: 2000,
          highlightRanges: [{ start: 0, end: 5 }],
        },
      ],
    });
    await waitFor(() =>
      expect(search).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: "hello", offset: 0, limit: 25 }),
      ),
    );
  } finally {
    view.unmount();
    client.clear();
    search.mockRestore();
  }
});
