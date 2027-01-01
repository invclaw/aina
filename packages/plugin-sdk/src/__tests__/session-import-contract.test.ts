import { describe, expect, it } from "vitest";
import {
  experimental_fitNativeSessionTranscript,
  experimental_nativeSessionTranscriptSchema,
  type ExperimentalNativeSessionTranscript,
} from "../host.js";

describe("experimental_fitNativeSessionTranscript", () => {
  it("keeps transcripts under the budget untouched", () => {
    const transcript: ExperimentalNativeSessionTranscript = {
      sessionId: "sess-small",
      cwd: "/Users/dev/project",
      title: "Small chat",
      createdAt: "2026-04-02T10:00:00.000Z",
      updatedAt: "2026-04-02T10:01:00.000Z",
      turns: [
        {
          id: "turn_1",
          status: "completed",
          startedAtMs: 1_700_000_000_000,
          completedAtMs: 1_700_000_010_000,
          items: [
            {
              type: "userMessage",
              id: "u1",
              content: [{ type: "text", text: "Hello" }],
            },
            { type: "agentMessage", id: "a1", text: "World" },
          ],
        },
      ],
    };

    const fitted = experimental_fitNativeSessionTranscript(transcript, 10_000);
    expect(fitted).toBe(transcript);
  });

  it("compacts oversized tool outputs while preserving user and assistant messages and staying under maxBytes", () => {
    const bigBlob = "x".repeat(20_000);
    const transcript: ExperimentalNativeSessionTranscript = {
      sessionId: "sess-large",
      cwd: "/Users/dev/project",
      title: "Huge chat",
      createdAt: "2026-04-02T10:00:00.000Z",
      updatedAt: "2026-04-02T10:01:00.000Z",
      turns: Array.from({ length: 15 }, (_, index) => ({
        id: `turn_${index + 1}`,
        status: "completed" as const,
        startedAtMs: 1_700_000_000_000 + index * 1000,
        completedAtMs: 1_700_000_000_500 + index * 1000,
        items: [
          {
            type: "userMessage" as const,
            id: `u_${index}`,
            content: [{ type: "text" as const, text: `Question ${index + 1}` }],
          },
          {
            type: "commandExecution" as const,
            id: `cmd_${index}`,
            command: "cat big.log",
            cwd: "/Users/dev/project",
            status: "completed" as const,
            exitCode: 0,
            aggregatedOutput: bigBlob,
          },
          {
            type: "toolCall" as const,
            id: `tool_${index}`,
            tool: "read_file",
            arguments: { Path: "/Users/dev/project/big.ts", Content: bigBlob },
            status: "completed" as const,
            result: bigBlob,
          },
          {
            type: "agentMessage" as const,
            id: `a_${index}`,
            text: `Answer ${index + 1}`,
          },
        ],
      })),
    };

    const maxBytes = 64 * 1024;
    const fitted = experimental_fitNativeSessionTranscript(
      transcript,
      maxBytes,
    );
    const bytes = new TextEncoder().encode(JSON.stringify(fitted)).byteLength;

    expect(bytes).toBeLessThanOrEqual(maxBytes);
    expect(() =>
      experimental_nativeSessionTranscriptSchema.parse(fitted),
    ).not.toThrow();
    expect(fitted.turns).toHaveLength(15);
    expect(fitted.turns[0]?.items[0]).toEqual({
      type: "userMessage",
      id: "u_0",
      content: [{ type: "text", text: "Question 1" }],
    });
    expect(fitted.turns[14]?.items[3]).toEqual({
      type: "agentMessage",
      id: "a_14",
      text: "Answer 15",
    });
  });
});
