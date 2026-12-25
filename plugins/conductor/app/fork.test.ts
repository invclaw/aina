import {
  experimental_makeActionContext,
  experimental_makePanelController,
} from "@get-bb/plugin-sdk/testing";
import { loadPluginApp } from "@get-bb/plugin-sdk/testing/app";
import { describe, expect, it, vi } from "vitest";

const app = await loadPluginApp(() => import("../app"));

describe("fork-to-new-workspace message action", () => {
  it("requires a completed assistant turn, composer, and forkable thread", () => {
    const slot = app.messageActions.find(
      (action) => action.id === "fork-to-new-workspace",
    );
    expect(slot).toBeDefined();

    const baseMessage = {
      id: "msg_1",
      threadId: "thr_src",
      role: "assistant" as const,
      text: "Done.",
      sourceSeqEnd: 12,
      experimental_messageSeq: 12,
      experimental_settled: true,
      experimental_turnCompleted: true as boolean | null,
      experimental_attachments: [],
      experimental_imageUrls: [],
    };
    const composer = {
      replace: vi.fn(),
      focus: vi.fn(),
      insertText: vi.fn(),
    };
    const baseInput = {
      ...experimental_makeActionContext({
        panel: experimental_makePanelController(),
      }),
      composer: composer as never,
      requestEdit: null,
      data: true,
    };

    expect(
      slot!.experimental_item!({
        ...baseInput,
        message: { ...baseMessage, experimental_turnCompleted: false },
      }),
    ).toBeNull();
    expect(
      slot!.experimental_item!({
        ...baseInput,
        message: {
          ...baseMessage,
          role: "user",
          experimental_turnCompleted: null,
        },
      }),
    ).toBeNull();
    expect(
      slot!.experimental_item!({
        ...baseInput,
        data: false,
        message: baseMessage,
      }),
    ).toBeNull();
    expect(
      slot!.experimental_item!({
        ...baseInput,
        message: baseMessage,
      }),
    ).toMatchObject({ label: "Fork to new workspace" });
  });
});
