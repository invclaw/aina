// @vitest-environment jsdom

import { getLocalePreference, setPreferredLocale } from "@/hooks/useAppLocale";
import { settleLazyModules } from "@/test/lazy-modules";
import { loadCoreLocaleBundle } from "@/lib/i18n/i18next";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PluginTimelineRendererProps } from "@get-bb/plugin-sdk";
import {
  ECHO_RECEIPT_PRESENTATION,
  commandRow,
  conversationRow,
  fileChangeRow,
  fileReadRow,
  systemRow,
  turnRow,
  extensionRow,
  toolRow,
} from "@/test/fixtures/thread-timeline-rows";
import {
  resetPluginSlotStoreForTest,
  setPluginSlotRegistrations,
} from "@/lib/plugin-slots";
import { resetPluginLogoStoreForTest } from "@/lib/plugin-logos";
import { resetAllCrashedPluginSlotsForTest } from "../../plugin/PluginSlotMount";
import { ThreadProviderContext } from "../thread-provider-context";
import { ThreadTimelineRows } from "./ThreadTimelineRows";
import { makePluginRegistrationSet as registrationSet } from "@/test/fixtures/plugins";

const toMarkup = (ui: ReactElement) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );

function renderRows(
  ui: ReactElement,
  provider: { providerId: string | null; pluginId: string | null } = {
    providerId: "echo-agent",
    pluginId: "echo-provider",
  },
) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ThreadProviderContext.Provider value={provider}>
          {ui}
        </ThreadProviderContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  resetPluginSlotStoreForTest();
  resetPluginLogoStoreForTest();
  resetAllCrashedPluginSlotsForTest();
});

describe("presentation-driven timeline rows", () => {
  it("updates completed turn, activity and summary titles in place when the language changes", async () => {
    const original = getLocalePreference();
    const command = commandRow({ command: "git status" });
    const file = fileChangeRow({ path: "user-agents.md" });
    try {
      setPreferredLocale("en");
      const { container } = renderRows(
        <ThreadTimelineRows
          threadId="thr_main"
          threadRuntimeDisplayStatus="idle"
          initialExpanded={new Set(["turn"])}
          timelineRows={[
            turnRow({
              id: "turn",
              durationMs: 50_000,
              children: [command, file],
            }),
          ]}
        />,
      );
      expect(container.textContent).toContain("Worked for");
      act(() => {
        setPreferredLocale("zh-CN");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
      const text = container.textContent?.replaceAll(/\s/gu, "");
      expect(text).toContain("工作了50秒");
      fireEvent.click(screen.getByText("执行了 1 条命令，已编辑 1 个文件"));
      expect(await screen.findByText("执行了")).toBeTruthy();
      expect(await screen.findByText("git status")).toBeTruthy();
      expect(screen.getByText("已编辑")).toBeTruthy();
      expect(screen.getByText("user-agents.md")).toBeTruthy();

      act(() => {
        setPreferredLocale("zh-TW");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
      expect(screen.getByText("執行了 1 條命令，已編輯 1 個檔案")).toBeTruthy();
      expect(screen.getByText("執行了")).toBeTruthy();
      expect(screen.getByText("已編輯")).toBeTruthy();
    } finally {
      act(() => {
        setPreferredLocale(original);
      });
    }
  });

  it("updates provisioning title, detail transcript and unread divider when the language changes", async () => {
    const original = getLocalePreference();
    const provisioning = systemRow({
      id: "prov-1",
      operationKind: "thread-provisioning",
      title: "Provisioned thread",
      detail: [
        "Preparing Project checkout…",
        "Using folder: /home/mason/code/roka",
        "Using branch: main (013285d)",
      ].join("\n"),
      startedAt: 1_000,
      createdAt: 1_000,
    });
    const reply = conversationRow({
      id: "reply-1",
      role: "assistant",
      text: "Hello",
      startedAt: 5_000,
      createdAt: 5_000,
    });
    try {
      setPreferredLocale("en");
      renderRows(
        <ThreadTimelineRows
          threadId="thr_main"
          threadRuntimeDisplayStatus="idle"
          initialExpanded={new Set([provisioning.id])}
          unreadDividerPlacement={{
            cutoffAt: 3_000,
          }}
          timelineRows={[provisioning, reply]}
        />,
      );
      expect(screen.getByText("Provisioned thread")).toBeTruthy();
      expect(screen.getByText(/Preparing Project checkout…/u)).toBeTruthy();
      expect(
        screen.getByText(/Using folder: \/home\/mason\/code\/roka/u),
      ).toBeTruthy();
      expect(screen.getByText(/Using branch: main \(013285d\)/u)).toBeTruthy();
      expect(
        screen.getByTestId("thread-unread-divider").getAttribute("aria-label"),
      ).toBe("New messages");
      expect(screen.getByTestId("thread-unread-divider").textContent).toBe(
        "New",
      );

      act(() => {
        setPreferredLocale("zh-CN");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
      expect(screen.getByText("已准备会话环境")).toBeTruthy();
      expect(screen.getByText(/正在准备项目检出目录…/u)).toBeTruthy();
      expect(
        screen.getByText(/使用文件夹：\/home\/mason\/code\/roka/u),
      ).toBeTruthy();
      expect(screen.getByText(/使用分支：main \(013285d\)/u)).toBeTruthy();
      expect(
        screen.getByTestId("thread-unread-divider").getAttribute("aria-label"),
      ).toBe("新消息");
      expect(screen.getByTestId("thread-unread-divider").textContent).toBe(
        "新消息",
      );

      act(() => {
        setPreferredLocale("zh-TW");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
      expect(screen.getByText("已準備會話環境")).toBeTruthy();
      expect(screen.getByText(/正在準備專案檢出目錄…/u)).toBeTruthy();
      expect(
        screen.getByText(/使用資料夾：\/home\/mason\/code\/roka/u),
      ).toBeTruthy();
      expect(screen.getByText(/使用分支：main \(013285d\)/u)).toBeTruthy();
      expect(
        screen.getByTestId("thread-unread-divider").getAttribute("aria-label"),
      ).toBe("新訊息");
      expect(screen.getByTestId("thread-unread-divider").textContent).toBe(
        "新訊息",
      );
    } finally {
      act(() => {
        setPreferredLocale(original);
      });
    }
  });

  it("updates presented work labels and system operation titles in place when the language changes", async () => {
    const original = getLocalePreference();
    const read = fileReadRow({
      id: "read-1",
      path: "read_file",
      presentation: {
        label: { pending: "Reading file", completed: "Read file" },
        icon: { glyph: "FileText" },
      },
    });
    const tool = toolRow({
      id: "tool-1",
      toolName: "update_steps",
      presentation: {
        label: { pending: "Running tool", completed: "Ran tool" },
        icon: { glyph: "Toolbox" },
        title: "update_steps",
      },
    });
    const compacted = systemRow({
      id: "sys-compact",
      operationKind: "compaction",
      title: "Context compacted",
      detail: null,
    });
    const stopped = systemRow({
      id: "sys-stop",
      operationKind: "thread-interrupted",
      title: "Stopped manually",
      detail: null,
      status: "interrupted",
    });
    try {
      setPreferredLocale("en");
      renderRows(
        <ThreadTimelineRows
          threadId="thr_main"
          threadRuntimeDisplayStatus="idle"
          timelineRows={[read, tool, compacted, stopped]}
        />,
      );
      expect(screen.getByText("Read file")).toBeTruthy();
      expect(screen.getByText("Ran tool")).toBeTruthy();
      expect(screen.getByText("Context compacted")).toBeTruthy();
      expect(screen.getByText("Stopped manually")).toBeTruthy();

      act(() => {
        setPreferredLocale("zh-CN");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
      expect(screen.getByText("已读取文件")).toBeTruthy();
      expect(screen.getByText("已调用工具")).toBeTruthy();
      expect(screen.getByText("已压缩上下文")).toBeTruthy();
      expect(screen.getByText("已手动停止")).toBeTruthy();

      act(() => {
        setPreferredLocale("zh-TW");
      });
      await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
      expect(screen.getByText("已讀取檔案")).toBeTruthy();
      expect(screen.getByText("已呼叫工具")).toBeTruthy();
      expect(screen.getByText("已壓縮上下文")).toBeTruthy();
      expect(screen.getByText("已手動停止")).toBeTruthy();
    } finally {
      act(() => {
        setPreferredLocale(original);
      });
    }
  });

  it("falls back to the per-kind glyph when the presentation names an unknown glyph", () => {
    const markup = toMarkup(
      <ThreadTimelineRows
        threadId="thr_main"
        threadRuntimeDisplayStatus="idle"
        timelineRows={[
          extensionRow({
            presentation: {
              ...ECHO_RECEIPT_PRESENTATION,
              icon: { glyph: "NotARealGlyph" },
              tint: { light: "url(javascript:1)", dark: "#fff" },
            },
          }),
        ]}
      />,
    );
    expect(markup).toContain('data-icon="Puzzle"');
    expect(markup).not.toContain("url(javascript");
  });
});

describe("plugin timeline renderers", () => {
  function ReceiptRenderer({
    row,
    payload,
    presentation,
    thread,
    Original,
  }: PluginTimelineRendererProps) {
    const receipt = payload as { prompt: string; itemCount: number };
    return (
      <div data-testid="receipt-renderer">
        <span>
          {row.kind} · {receipt.prompt} · {receipt.itemCount} items ·{" "}
          {presentation?.label.completed} · {thread.providerId}
        </span>
        <Original />
      </div>
    );
  }

  it("renders a plugin's own extension kind through its registered component, with Original", () => {
    setPluginSlotRegistrations(
      "echo-provider",
      registrationSet({
        timelineRenderers: [
          { kind: "echo-provider/receipt", component: ReceiptRenderer },
        ],
      }),
    );
    const row = extensionRow();
    renderRows(
      <ThreadTimelineRows
        threadId="thr_main"
        threadRuntimeDisplayStatus="idle"
        timelineRows={[row]}
        initialExpanded={new Set([row.id])}
      />,
    );
    const rendered = screen.getByTestId("receipt-renderer");
    expect(rendered.textContent).toContain(
      "echo-provider/receipt · hello world · 2 items · Wrote receipt · echo-agent",
    );
    expect(rendered.textContent).toContain("Echoed 2 items");
  });

  it("lets a provider plugin render its own providers' generic tool rows, and only those", () => {
    function ToolRenderer({ row }: PluginTimelineRendererProps) {
      return <div data-testid="tool-renderer">{row.toolName}</div>;
    }
    setPluginSlotRegistrations(
      "echo-provider",
      registrationSet({
        timelineRenderers: [{ kind: "tool", component: ToolRenderer }],
      }),
    );
    const row = toolRow({ id: "tool_stamp", toolName: "echo_stamp" });

    renderRows(
      <ThreadTimelineRows
        threadId="thr_main"
        threadRuntimeDisplayStatus="idle"
        timelineRows={[row]}
        initialExpanded={new Set([row.id])}
      />,
    );
    expect(screen.getByTestId("tool-renderer").textContent).toBe("echo_stamp");
    cleanup();

    renderRows(
      <ThreadTimelineRows
        threadId="thr_main"
        threadRuntimeDisplayStatus="idle"
        timelineRows={[row]}
        initialExpanded={new Set([row.id])}
      />,
      { providerId: "codex", pluginId: "provider-codex" },
    );
    expect(screen.queryByTestId("tool-renderer")).toBeNull();
  });

  it("contains a crashing renderer to its row and shows the declarative base instead", () => {
    function Boom(): never {
      throw new Error("renderer exploded");
    }
    setPluginSlotRegistrations(
      "echo-provider",
      registrationSet({
        timelineRenderers: [{ kind: "echo-provider/receipt", component: Boom }],
      }),
    );
    const row = extensionRow();
    renderRows(
      <ThreadTimelineRows
        threadId="thr_main"
        threadRuntimeDisplayStatus="idle"
        timelineRows={[row]}
        initialExpanded={new Set([row.id])}
      />,
    );
    expect(screen.getByText("Wrote receipt")).toBeTruthy();
    expect(screen.getByText("Echoed", { exact: false })).toBeTruthy();
  });
});
