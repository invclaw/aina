import {
  experimental_makeActionContext,
  experimental_makePanelController,
} from "@get-bb/plugin-sdk/testing";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { expect, test, vi } from "vitest";

test("saving a selection uses the message anchor and opens the pinned tab", async () => {
  const app = await loadPluginApp(() => import("./app.js"));
  const openTab = vi.fn(() => true);
  const context = experimental_makeActionContext({
    panel: experimental_makePanelController({ openTab }),
  });
  const record = vi.fn();
  const callRpc: typeof context.sdk.plugins.callRpc = async (args) => {
    record(args);
    return args.outputSchema.parse({
      id: "saved",
      threadId: "thread",
      threadTitle: "Thread",
      messageSeq: 42,
      text: "part",
      note: "",
      projectId: "project",
      projectName: "Project",
      createdAt: "2026-01-01",
    });
  };
  const threadId = "thread";
  await app.messageActions[0].run?.({
    ...context,
    sdk: { ...context.sdk, plugins: { ...context.sdk.plugins, callRpc } },
    threadId,
    selectedText: "part",
    message: {
      id: "message",
      threadId,
      role: "assistant",
      text: "whole part",
      sourceSeqEnd: 99,
      experimental_messageSeq: 42,
      experimental_settled: true,
      experimental_turnCompleted: true,
      experimental_attachments: [],
      experimental_imageUrls: [],
    },
  });
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({
      pluginId: "bookmarks",
      method: "add",
      input: { threadId, messageSeq: 42, text: "part" },
    }),
  );
  expect(app.threadPanelActions).toMatchObject([
    { id: "bookmarks", experimental_pinned: true },
  ]);
  expect(openTab).toHaveBeenCalledWith({
    tab: {
      id: "bookmarks",
      availability: "action",
      context: { kind: "thread" },
    },
  });
});
