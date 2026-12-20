// @ts-nocheck
import { describe, expect, test } from "bun:test";
import { Translator } from "../../src/conversation/translator";
import type { StepRow } from "../../src/types";

function mockStep(
  idx: number,
  stepType: number,
  payloadObj: any = {},
  status = 0,
): StepRow {
  return {
    idx,
    stepType,
    status,
    stepPayload: payloadObj,
    error: null,
    permission: null,
    task: null,
  } as any;
}

function mockRunCommandStep(
  idx: number,
  callId: string,
  status: number,
): StepRow {
  return mockStep(
    idx,
    21,
    {
      toolRun: {
        call: {
          callId,
          namePrimary: "run_command",
          rawInputJson: '{"CommandLine":"echo hi","Cwd":"/tmp"}',
        },
        titlePrimary: "Run echo hi",
      },
    },
    status,
  );
}

describe("conversation/translator", () => {
  describe("stream mode", () => {
    test("emits text deltas incrementally", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: false,
      });

      const updates1 = translator.translate([
        mockStep(1, 15, { agentText: { text: "hello" } }),
      ]);
      expect(updates1.length).toBe(1);
      expect((updates1[0] as any).content.text).toBe("hello");

      const updates2 = translator.translate([
        mockStep(1, 15, { agentText: { text: "hello world" } }),
      ]);
      expect(updates2.length).toBe(1);
      expect((updates2[0] as any).content.text).toBe(" world");
    });

    test("deduplicates tool steps by idx", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: false,
      });

      const updates1 = translator.translate([
        mockStep(2, 8, { toolRun: { call: { namePrimary: "view_file" } } }),
      ]);
      expect(updates1.length).toBe(1);

      const updates2 = translator.translate([
        mockStep(2, 8, { toolRun: { call: { namePrimary: "view_file" } } }),
      ]);
      expect(updates2.length).toBe(0);
    });

    test("closes an in-flight tool call once agy reports completion", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: false,
      });

      const updates1 = translator.translate([
        mockRunCommandStep(3, "call_1", 2),
      ]);
      expect(updates1.length).toBe(1);
      expect(updates1[0].sessionUpdate).toBe("tool_call");
      expect((updates1[0] as any).status).toBe("in_progress");
      expect((updates1[0] as any).toolCallId).toBe("call_1");

      const updates2 = translator.translate([
        mockRunCommandStep(3, "call_1", 3),
      ]);
      expect(updates2.length).toBe(1);
      expect(updates2[0].sessionUpdate).toBe("tool_call_update");
      expect((updates2[0] as any).status).toBe("completed");
      expect((updates2[0] as any).toolCallId).toBe("call_1");

      const updates3 = translator.translate([
        mockRunCommandStep(3, "call_1", 3),
      ]);
      expect(updates3.length).toBe(0);
    });

    test("closes an in-flight tool call that agy reports as failed", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: false,
      });

      translator.translate([mockRunCommandStep(4, "call_2", 2)]);
      const updates = translator.translate([
        mockRunCommandStep(4, "call_2", 7),
      ]);
      expect(updates.length).toBe(1);
      expect(updates[0].sessionUpdate).toBe("tool_call_update");
      expect((updates[0] as any).status).toBe("failed");
    });

    test("stays silent while an in-flight tool call is still running", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: false,
      });

      translator.translate([mockRunCommandStep(5, "call_3", 2)]);
      const updates = translator.translate([
        mockRunCommandStep(5, "call_3", 2),
      ]);
      expect(updates.length).toBe(0);
    });

    test("filters narration in stream mode", () => {
      const translator = new Translator({
        mode: "stream",
        skipNarration: true,
      });

      const _updates = translator.translate([
        mockStep(1, 15, { agentText: { text: "I will now do this" } }),
      ]);
    });
  });

  describe("replay mode", () => {
    test("buffers agent text and flushes at boundaries within a batch", () => {
      const translator = new Translator({
        mode: "replay",
        skipNarration: false,
      });

      const updates = translator.translate([
        mockStep(1, 15, { agentText: { text: "part1" } }),
        mockStep(2, 15, { agentText: { text: "part2" } }),
        mockStep(3, 8, { toolRun: { call: { namePrimary: "view_file" } } }),
      ]);

      expect(updates.length).toBe(2);
      expect((updates[0] as any).content.text).toBe("part1\npart2");
      expect(updates[1].sessionUpdate).toBe("tool_call");
    });

    test("flushes user prompt (14) at boundary", () => {
      const translator = new Translator({
        mode: "replay",
        skipNarration: false,
      });

      const updates = translator.translate([
        mockStep(1, 15, { agentText: { text: "agent stuff" } }),
        mockStep(2, 14, { userPrompt: { text: "user stuff" } }),
      ]);

      expect(updates.length).toBe(2);
      expect((updates[0] as any).content.text).toBe("agent stuff");
      expect(updates[1].sessionUpdate).toBe("user_message_chunk");
    });
  });
});
