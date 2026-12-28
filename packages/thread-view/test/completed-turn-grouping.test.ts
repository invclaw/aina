import { turnScope } from "@bb/domain";
import { describe, expect, it } from "vitest";
import {
  groupCompletedTurnMessages,
  isSubstantiveAssistantResponseText,
} from "../src/completed-turn-grouping.js";
import type { CompletedTurnMessageGroups } from "../src/completed-turn-grouping.js";
import type {
  EventProjectionAssistantTextMessage,
  EventProjectionCommandMessage,
  EventProjectionMessage,
  EventProjectionOperationMessage,
  EventProjectionTurnRequest,
  EventProjectionTurn,
  EventProjectionUserMessage,
} from "../src/event-projection-types.js";

interface MessageBaseArgs {
  id: string;
  seq: number;
}

function messageBase({ id, seq }: MessageBaseArgs) {
  return {
    id,
    threadId: "thread-1",
    sourceEvent: { seq, part: 0 },
    sourceSeqStart: seq,
    sourceSeqEnd: seq,
    createdAt: seq,
    startedAt: seq,
    scope: turnScope("turn-1"),
  };
}

function assistantMessage(
  args: MessageBaseArgs & { text?: string },
): EventProjectionAssistantTextMessage {
  return {
    ...messageBase(args),
    kind: "assistant-text",
    text: args.text ?? args.id,
    status: "completed",
  };
}

function commandMessage(args: MessageBaseArgs): EventProjectionCommandMessage {
  return {
    ...messageBase(args),
    kind: "command",
    callId: args.id,
    command: "pnpm test",
    cwd: "/repo",
    parsedIntents: [],
    description: null,
    source: null,
    output: "",
    exitCode: 0,
    completedAt: args.seq,
    approvalStatus: null,
    status: "completed",
  };
}

interface UserMessageArgs extends MessageBaseArgs {
  initiator?: EventProjectionUserMessage["initiator"];
  turnRequest?: EventProjectionTurnRequest;
}

function userMessage(args: UserMessageArgs): EventProjectionUserMessage {
  return {
    ...messageBase(args),
    kind: "user",
    messageSeq: args.seq,
    initiator: args.initiator ?? "user",
    senderThreadId: null,
    systemMessageKind: "unlabeled",
    systemMessageSubject: null,
    turnRequest: args.turnRequest ?? {
      isGrouped: false,
      kind: "message",
      status: "accepted",
    },
    text: args.id,
    mentions: [],
  };
}

function legacyUserMessage(
  args: MessageBaseArgs,
): EventProjectionAssistantTextMessage {
  return {
    ...assistantMessage(args),
    isLegacyUserMessage: true,
  };
}

function compactionMessage(
  args: MessageBaseArgs,
): EventProjectionOperationMessage {
  return {
    ...messageBase(args),
    kind: "operation",
    opType: "compaction",
    title: "Context compacted",
    status: "completed",
    completedAt: args.seq,
  };
}

function completedTurn(
  messages: EventProjectionMessage[],
  terminalMessage: EventProjectionMessage | undefined,
  summaryCount = messages.length,
): EventProjectionTurn {
  return {
    turnId: "turn-1",
    threadId: "thread-1",
    sourceSeqStart: 1,
    sourceSeqEnd: messages.length,
    startedAt: 1,
    createdAt: messages.length,
    completedAt: messages.length,
    status: "completed",
    summaryCount,
    messages,
    ...(terminalMessage ? { terminalMessage } : {}),
  };
}

function summarySourceMessageIds(
  groups: CompletedTurnMessageGroups,
): string[][] {
  return groups.summaryItems.flatMap((item) =>
    item.kind === "summary"
      ? [item.sourceMessages.map((message) => message.id)]
      : [],
  );
}

describe("groupCompletedTurnMessages", () => {
  it("keeps a bb thread tell command out of the summary", () => {
    const before = commandMessage({ id: "command-1", seq: 1 });
    const sent = {
      ...commandMessage({ id: "sent", seq: 2 }),
      command: 'bb thread tell thr_wrkr234567 "Is it ready?"',
    };
    const after = commandMessage({ id: "command-2", seq: 3 });
    const groups = groupCompletedTurnMessages(
      completedTurn([before, sent, after], undefined),
    );

    expect(summarySourceMessageIds(groups)).toEqual([
      ["command-1"],
      ["command-2"],
    ]);
    expect(groups.summaryItems).toContainEqual({
      kind: "ungrouped-message",
      message: sent,
    });
  });

  it("unwraps a singleton compaction group after a user message", () => {
    const user = userMessage({ id: "compact-request", seq: 1 });
    const compaction = compactionMessage({ id: "compaction", seq: 2 });
    const turn = completedTurn([user, compaction], undefined);
    turn.externalUserBoundarySeqs = [0];
    const groups = groupCompletedTurnMessages(turn);

    expect(groups.summaryItems).toEqual([
      { kind: "ungrouped-message", message: user },
      { kind: "ungrouped-message", message: compaction },
    ]);
    expect(groups.terminalMessages).toEqual([]);
    expect(groups.trailingMessages).toEqual([]);
  });

  it("uses one summary group when no messages are ungroupable", () => {
    const messages = [
      assistantMessage({ id: "assistant-1", seq: 1 }),
      commandMessage({ id: "command-1", seq: 2 }),
    ];
    const groups = groupCompletedTurnMessages(
      completedTurn(messages, undefined),
    );

    expect(groups.summaryItems).toMatchObject([
      {
        kind: "summary",
        startedAt: 1,
        completedAt: 2,
        segmentIndex: null,
        summaryCount: 2,
      },
    ]);
    expect(summarySourceMessageIds(groups)).toEqual([
      ["assistant-1", "command-1"],
    ]);
  });

  it("folds narration that precedes work and keeps the response that precedes the terminal text", () => {
    const narration = assistantMessage({ id: "narration", seq: 1 });
    const command = commandMessage({ id: "command", seq: 2 });
    const answer = assistantMessage({ id: "answer", seq: 3 });
    const hookReply = assistantMessage({ id: "hook-reply", seq: 4 });
    const groups = groupCompletedTurnMessages(
      completedTurn([narration, command, answer, hookReply], hookReply),
    );

    expect(groups.summaryItems).toMatchObject([
      {
        kind: "summary",
        startedAt: 1,
        completedAt: 4,
        segmentIndex: 0,
        sourceMessages: [{ id: "narration" }, { id: "command" }],
        summaryCount: 2,
      },
      { kind: "ungrouped-message", message: { id: "answer" } },
    ]);
    expect(groups.terminalMessages).toEqual([hookReply]);
  });

  it("keeps every response in a run of adjacent assistant texts", () => {
    const first = assistantMessage({ id: "first", seq: 1 });
    const second = assistantMessage({ id: "second", seq: 2 });
    const command = commandMessage({ id: "command", seq: 3 });
    const terminal = assistantMessage({ id: "terminal", seq: 4 });
    const groups = groupCompletedTurnMessages(
      completedTurn([first, second, command, terminal], terminal),
    );

    expect(groups.summaryItems).toMatchObject([
      { kind: "ungrouped-message", message: { id: "first" } },
      {
        kind: "summary",
        sourceMessages: [{ id: "second" }, { id: "command" }],
      },
    ]);
    expect(groups.terminalMessages).toEqual([terminal]);
  });

  it("preserves the last assistant message before an ungroupable user message", () => {
    const assistantBefore = assistantMessage({
      id: "assistant-before",
      seq: 1,
    });
    const assistantAfter = assistantMessage({
      id: "assistant-after",
      seq: 3,
    });
    const turn = completedTurn(
      [assistantBefore, userMessage({ id: "user", seq: 2 }), assistantAfter],
      assistantAfter,
    );
    const groups = groupCompletedTurnMessages(turn);

    expect(groups.summaryItems).toMatchObject([
      {
        kind: "ungrouped-message",
        message: {
          id: "assistant-before",
        },
      },
      {
        kind: "ungrouped-message",
        message: {
          id: "user",
        },
      },
    ]);
    expect(summarySourceMessageIds(groups)).toEqual([]);
    expect(groups.terminalMessages.map((message) => message.id)).toEqual([
      "assistant-after",
    ]);
  });

  it("segments summary groups around converted legacy user messages", () => {
    const turn = completedTurn(
      [
        assistantMessage({ id: "assistant-before", seq: 1 }),
        legacyUserMessage({ id: "legacy-user-message", seq: 2 }),
        assistantMessage({ id: "assistant-after", seq: 3 }),
      ],
      undefined,
    );
    const groups = groupCompletedTurnMessages(turn);

    expect(groups.summaryItems).toMatchObject([
      {
        kind: "summary",
        startedAt: 1,
        completedAt: null,
        segmentIndex: 0,
        summaryCount: 1,
      },
      {
        kind: "ungrouped-message",
        message: {
          id: "legacy-user-message",
        },
      },
      {
        kind: "summary",
        startedAt: 3,
        completedAt: null,
        segmentIndex: 1,
        summaryCount: 1,
      },
    ]);
    expect(summarySourceMessageIds(groups)).toEqual([
      ["assistant-before"],
      ["assistant-after"],
    ]);
  });

  it("slices terminal and trailing messages out of the summary groups", () => {
    const before = commandMessage({ id: "before", seq: 1 });
    const terminal = assistantMessage({ id: "terminal", seq: 2 });
    const trailing = assistantMessage({ id: "trailing", seq: 3 });
    const groups = groupCompletedTurnMessages(
      completedTurn([before, terminal, trailing], terminal),
    );

    expect(summarySourceMessageIds(groups)).toEqual([["before"]]);
    expect(groups.summaryItems).toMatchObject([
      {
        kind: "summary",
        sourceMessages: [{ id: "before" }],
      },
    ]);
    expect(groups.terminalMessages.map((message) => message.id)).toEqual([
      "terminal",
    ]);
    expect(groups.trailingMessages.map((message) => message.id)).toEqual([
      "trailing",
    ]);
  });

  it("keeps a substantive mid-turn summary visible when a follow-up command runs before the final reply", () => {
    const narration = assistantMessage({
      id: "narration",
      seq: 1,
      text: "Let me check all multi-model provider paths.",
    });
    const initialWork = commandMessage({ id: "initial-work", seq: 2 });
    const summaryReply = assistantMessage({
      id: "summary-reply",
      seq: 3,
      text: [
        "已完成通用修复并补齐 4 个边界情况（`6f72440`）：",
        "",
        "1. 带默认品牌映射的多模型 Provider 不再在冷打开时先闪错误品牌。",
        "2. 会话内跨 Provider 切换写入短期交接缓存，首帧无缝衔接。",
        "3. 结合 `thread.createdAt` 避免 15 秒内误借旧会话模型。",
        "4. 将慢速 ACP 目录水合宽限期放宽到 1200ms。",
        "",
        "已推送到远端，正在等 CI 和 CodeQL 跑完，有结果马上同步你。",
      ].join("\n"),
    });
    const ciPoll = commandMessage({ id: "ci-poll", seq: 4 });
    const finalReply = assistantMessage({
      id: "final-reply",
      seq: 5,
      text: "CI 和 CodeQL 均已通过，可以刷新验证。",
    });
    const groups = groupCompletedTurnMessages(
      completedTurn(
        [narration, initialWork, summaryReply, ciPoll, finalReply],
        finalReply,
      ),
    );

    expect(groups.summaryItems).toMatchObject([
      {
        kind: "summary",
        segmentIndex: 0,
        sourceMessages: [{ id: "narration" }, { id: "initial-work" }],
      },
      { kind: "ungrouped-message", message: { id: "summary-reply" } },
      {
        kind: "summary",
        segmentIndex: 1,
        sourceMessages: [{ id: "ci-poll" }],
      },
    ]);
    expect(groups.terminalMessages).toEqual([finalReply]);
  });

  it("distinguishes short tool narration from substantive mid-turn responses", () => {
    const foldedNarrations = [
      "Let me check the pruning code.",
      "Good catch — I'll inspect `completed-turn-grouping.ts` and run the `@bb/thread-view` tests to verify.",
      "好的，我先看一下 `completed-turn-grouping.ts` 和相关单测，确认消息为什么会被折叠。",
      "Found the issue.\n\nLet me run the test suite now.",
      "I'll check:\n- a.ts\n- b.ts\n- c.ts",
    ];
    for (const text of foldedNarrations) {
      expect(isSubstantiveAssistantResponseText(text)).toBe(false);
    }

    const visibleResponses = [
      "## Summary\n\nUpdated completed-turn grouping so mid-turn summaries stay visible when a follow-up tool runs.",
      "Here is the patch I pushed:\n\n```ts\nexport const ok = true;\n```",
      "| Check | Status |\n| --- | --- |\n| CI | running |",
      "Fixed two issues:\n1. Preserved provider handoff state across multi-model switches.\n2. Avoided reusing cached models on historical threads opened within 15s.",
      "已完成修复并推送到 `invclaw/bb-plugins@main`（`6f72440`），本机 154/154 单测与 Safari 校验均已通过。\n\n正在等 GitHub Actions CI 与 CodeQL 跑完，有结果马上同步你。",
      "The cache invalidation bug came from two separate paths mutating the shared timeline window key without clearing the previous completed-turn display entry, so switching a provider between collapsed and flat mode left stale older pages mounted until a full reload. I unified the surface key derivation and added regression coverage across both cached and uncached loads before starting the final CI poll.",
    ];
    for (const text of visibleResponses) {
      expect(isSubstantiveAssistantResponseText(text)).toBe(true);
    }
  });
});
