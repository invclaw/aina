// @vitest-environment jsdom

import { writeFileSync } from "node:fs";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState, useSyncExternalStore } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createStore, Provider as JotaiProvider } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ThreadSearchResponse } from "@bb/server-contract";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { makeThreadListEntry } from "@bb/test-helpers/domain-fixtures";
import { paletteThreadLifecyclesAtom } from "@/lib/command-palette/palette-preferences";
import { ThreadSearchPaletteMode } from "./ThreadSearchPaletteMode";

const BENCH_ENABLED = process.env.BB_PALETTE_BENCH === "1";
const RESULT_COUNTS = (process.env.BB_PALETTE_BENCH_RESULTS ?? "20,50")
  .split(",")
  .map(Number);
const WARMUP = 5;
const ITERATIONS = 40;
const ARROW_PRESSES = 20;
const QUERY = "matching";
const NOW = Date.now();

const search = vi.hoisted(() => ({
  response: undefined as ThreadSearchResponse | undefined,
  listeners: new Set<() => void>(),
}));

function subscribe(listener: () => void) {
  search.listeners.add(listener);
  return () => search.listeners.delete(listener);
}

function publish(response: ThreadSearchResponse | undefined) {
  search.response = response;
  for (const listener of search.listeners) listener();
}

vi.mock("@/hooks/queries/sidebar-navigation-query", () => ({
  useSidebarNavigation: () => ({
    data: {
      projects: [{ id: "proj_bench", name: "Bench project", threads: [] }],
      personalProject: { id: "proj_personal", name: "Personal", threads: [] },
    },
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/hooks/queries/palette-thread-queries", () => ({
  usePaletteRecentArchivedThreads: () => ({
    data: [],
    isLoading: false,
    isError: false,
  }),
}));

vi.mock("@/hooks/queries/thread-search-queries", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/hooks/queries/thread-search-queries")
  >()),
  useThreadSearch: ({ query }: { query: string }) => ({
    data: useSyncExternalStore(subscribe, () => search.response),
    debouncedQuery: query.trim(),
    hasSearchableQuery: query.trim().length >= 2,
    isDebouncing: false,
    isError: false,
    isFetching: false,
    isLoading: false,
  }),
}));

vi.mock("@/components/ui/app-route-anchor", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/components/ui/app-route-anchor")
  >()),
  useRouteNavigate: () => () => {},
}));

function searchResponse(count: number): ThreadSearchResponse {
  const group = (prefix: string, archived: boolean) => ({
    total: count,
    totalCapped: false,
    results: Array.from({ length: count }, (_, index) => ({
      thread: makeThreadListEntry({
        id: `thr_${prefix}_${index}`,
        projectId: "proj_bench",
        title: `Thread ${prefix} ${index} about the deploy pipeline rollout`,
        titleFallback: null,
        status: index % 3 === 0 ? "active" : "idle",
        runtime: { displayStatus: index % 3 === 0 ? "active" : "idle" },
        archivedAt: archived ? NOW - index : null,
        updatedAt: NOW - index * 60_000,
      }),
      matches: [
        {
          sourceKind: "assistant_message" as const,
          text: `...先看卡住的站点能不能自己继续完成发布，${QUERY} 再逐台恢复 ${index}...`,
          sourceSeq: index + 1,
          highlightRanges: [{ start: 22, end: 22 + QUERY.length }],
        },
      ],
    })),
  });
  return { active: group("a", false), archived: group("r", true) };
}

function Harness() {
  const [query, setQuery] = useState("");
  return (
    <ThreadSearchPaletteMode
      query={query}
      onQueryChange={setQuery}
      onExit={() => {}}
      runAfterClose={() => {}}
    />
  );
}

function renderPalette() {
  const store = createStore();
  store.set(paletteThreadLifecyclesAtom, ["active", "archived"]);
  render(
    <JotaiProvider store={store}>
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <TooltipProvider>
            <Harness />
          </TooltipProvider>
        </QueryClientProvider>
      </MemoryRouter>
    </JotaiProvider>,
  );
}

function timed(run: () => void): number {
  const start = performance.now();
  act(run);
  return performance.now() - start;
}

function percentile(samples: number[], fraction: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const value =
    sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
  return Math.round((value ?? 0) * 1000) / 1000;
}

function summarize(samples: number[]) {
  return {
    samples: samples.length,
    median: percentile(samples, 0.5),
    p10: percentile(samples, 0.1),
    p90: percentile(samples, 0.9),
  };
}

afterEach(() => {
  cleanup();
  search.response = undefined;
  window.localStorage.clear();
});

describe.skipIf(!BENCH_ENABLED)("thread search palette benchmark", () => {
  const collected: Record<string, unknown>[] = [];

  it.each(RESULT_COUNTS)(
    "renders, expands and navigates %i results per group",
    { timeout: 300_000 },
    (count) => {
      const response = searchResponse(count);
      const resultsMs: number[] = [];
      const expandMs: number[] = [];
      const arrowKeyMs: number[] = [];
      let domNodesPerRow = 0;
      let rowsAfterExpand = 0;
      for (let iteration = 0; iteration < WARMUP + ITERATIONS; iteration++) {
        renderPalette();
        const input = screen.getByRole("combobox");
        fireEvent.change(input, { target: { value: QUERY } });
        const results = timed(() => publish(response));
        const [showMore] = screen.getAllByRole("option", {
          name: /show more/i,
        });
        expect(showMore).toBeTruthy();
        const expand = timed(() => fireEvent.click(showMore!));
        const arrows =
          timed(() => {
            for (let press = 0; press < ARROW_PRESSES; press++) {
              fireEvent.keyDown(input, { key: "ArrowDown" });
            }
          }) / ARROW_PRESSES;
        const options = screen.getAllByRole("option");
        rowsAfterExpand = options.length;
        domNodesPerRow = options[0]!.querySelectorAll("*").length;
        if (iteration >= WARMUP) {
          resultsMs.push(results);
          expandMs.push(expand);
          arrowKeyMs.push(arrows);
        }
        cleanup();
        search.response = undefined;
        window.localStorage.clear();
      }
      expect(rowsAfterExpand).toBeGreaterThanOrEqual(count);
      const result = {
        resultsPerGroup: count,
        resultsMs: summarize(resultsMs),
        expandMs: summarize(expandMs),
        arrowKeyMs: summarize(arrowKeyMs),
        domNodesPerRow,
      };
      process.stdout.write(`PALETTE_BENCH ${JSON.stringify(result)}\n`);
      collected.push(result);
    },
  );

  it("writes the comparison", () => {
    const out = process.env.BB_PALETTE_BENCH_OUT;
    if (out) writeFileSync(out, `${JSON.stringify(collected, null, 2)}\n`);
  });
});
