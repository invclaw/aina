import type { TimelineRow } from "@bb/server-contract";
import { describe, expect, it } from "vitest";
import { buildThreadTimelineTurnDetailsFromEvents } from "../src/index.js";
import {
  createTimelineEventFactory,
  fromRows,
  renderTimelineFixture,
} from "./timeline-test-harness.js";
import type { TimelineEventFactory } from "./timeline-test-harness.js";

type TimelineFixtureEvent = ReturnType<
  TimelineEventFactory[keyof TimelineEventFactory]
>;
type TimelineTurnRow = Extract<TimelineRow, { kind: "turn" }>;
type TimelineWorkRow = Extract<TimelineRow, { kind: "work" }>;

interface RenderCompletedTimelineArgs {
  events: TimelineFixtureEvent[];
}

function renderCompletedTimeline(args: RenderCompletedTimelineArgs) {
  return renderTimelineFixture({
    events: args.events,
    projectionOptions: {
      threadStatus: "idle",
      turnMessageDetail: "summary",
    },
  });
}

function rowSignature(row: TimelineRow): string {
  if (row.kind === "conversation") {
    return `conversation:${row.role}`;
  }
  if (row.kind === "system") {
    return `system:${row.systemKind}`;
  }
  if (row.kind === "work") {
    return `work:${row.workKind}`;
  }
  return `turn:${row.sourceSeqStart}-${row.sourceSeqEnd}`;
}

function rowSignatures(rows: readonly TimelineRow[]): string[] {
  return rows.map(rowSignature);
}

function turnRows(rows: readonly TimelineRow[]): TimelineTurnRow[] {
  return rows.filter((row): row is TimelineTurnRow => row.kind === "turn");
}

function topLevelWorkRows(rows: readonly TimelineRow[]): TimelineWorkRow[] {
  return rows.filter((row): row is TimelineWorkRow => row.kind === "work");
}

function requireOnlyTurnRow(rows: readonly TimelineRow[]): TimelineTurnRow {
  const rowsForTurns = turnRows(rows);
  expect(rowsForTurns).toHaveLength(1);
  const row = rowsForTurns[0];
  if (!row) {
    throw new Error("Expected one turn row");
  }
  return row;
}

describe("completed turn summary rendering", () => {
  it("keeps an assistant answer visible when the provider re-queries and the model answers again", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "SQLite vs Postgres for a desktop app? End with a question.",
    });
    const answer =
      "- SQLite is a file, zero ops.\n- Postgres needs a server.\n**Question for you**: multi-user someday?";
    const hookReply =
      "The verify gate is open: no fresh fast-loop verdict for HEAD, nothing actionable this turn.";

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted(),
        event.inputAccepted({ clientRequestId: request.data.requestId }),
        event.assistantCompleted({ itemId: "assistant-1", text: answer }),
        event.assistantCompleted({ itemId: "assistant-2", text: hookReply }),
        event.turnCompleted(),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "conversation:assistant",
      "conversation:assistant",
    ]);
    expect(
      timeline.rows.flatMap((row) =>
        row.kind === "conversation" && row.role === "assistant"
          ? [row.text]
          : [],
      ),
    ).toEqual([answer, hookReply]);
    expect(turnRows(timeline.rows)).toHaveLength(0);
  });

  it("keeps an assistant answer visible when only reasoning separates it from the next answer", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Are the suites done?",
    });
    const progress = "Suites still running; I'll pick up when they finish.";
    const answer = "All suites passed.";

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted(),
        event.inputAccepted({ clientRequestId: request.data.requestId }),
        event.assistantCompleted({ itemId: "progress", text: progress }),
        event.reasoningCompleted({
          itemId: "reasoning-1",
          text: "The suites finished; report the result.",
        }),
        event.assistantCompleted({ itemId: "answer", text: answer }),
        event.turnCompleted(),
      ],
    });

    expect(
      timeline.rows.flatMap((row) =>
        row.kind === "conversation" && row.role === "assistant"
          ? [row.text]
          : [],
      ),
    ).toEqual([progress, answer]);
    expect(
      turnRows(timeline.rows).flatMap((row) =>
        rowSignatures(row.children ?? []),
      ),
    ).toEqual(["system:operation"]);
  });

  it("folds narration before work but keeps the answer that precedes a hook reply", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Is the daemon command blob pruning durable?",
    });

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted(),
        event.inputAccepted({ clientRequestId: request.data.requestId }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Let me check the pruning code.",
        }),
        event.commandCompleted({ itemId: "tool-1", command: "rg prune" }),
        event.assistantCompleted({
          itemId: "assistant-2",
          text: "Yes: pruning runs inside the daemon transaction, so it is durable.",
        }),
        event.assistantCompleted({
          itemId: "assistant-3",
          text: "The verify gate is still open for HEAD.",
        }),
        event.turnCompleted(),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "turn:4-5",
      "conversation:assistant",
      "conversation:assistant",
    ]);
    const turnRow = requireOnlyTurnRow(timeline.rows);
    expect(turnRow).toMatchObject({
      startedAt: 2,
      completedAt: 8,
      summaryCount: 2,
    });
    expect(rowSignatures(turnRow.children ?? [])).toEqual([
      "conversation:assistant",
      "work:command",
    ]);
  });

  it("keeps a substantive mid-turn summary visible when follow-up tool work precedes the final reply", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Can we make this fix work across all providers?",
    });
    const narration = "Let me audit the other provider paths.";
    const midTurnSummary = [
      "Audited all multi-model providers and fixed 4 edge cases (`6f72440`):",
      "",
      "1. Guarded default brand fallback during model hydration.",
      "2. Recorded cross-provider handoff state on thread switch.",
      "3. Checked `thread.createdAt` before applying handoff cache.",
      "4. Extended slow ACP hydration grace window to 1200ms.",
      "",
      "Pushed to main; waiting for CI and CodeQL to finish.",
    ].join("\n");
    const finalReply = "CI and CodeQL are both green; ready to verify.";

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted(),
        event.inputAccepted({ clientRequestId: request.data.requestId }),
        event.assistantCompleted({ itemId: "narration", text: narration }),
        event.commandCompleted({ itemId: "tool-1", command: "pnpm test" }),
        event.assistantCompleted({
          itemId: "mid-turn-summary",
          text: midTurnSummary,
        }),
        event.commandCompleted({
          itemId: "ci-poll",
          command: "gh run watch 52318734297",
        }),
        event.assistantCompleted({ itemId: "final-reply", text: finalReply }),
        event.turnCompleted(),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "turn:4-5",
      "conversation:assistant",
      "turn:7-7",
      "conversation:assistant",
    ]);
    const assistantRows = timeline.rows.filter(
      (
        row,
      ): row is Extract<
        TimelineRow,
        { kind: "conversation"; role: "assistant" }
      > => row.kind === "conversation" && row.role === "assistant",
    );
    expect(assistantRows.map((row) => [row.text, row.phase])).toEqual([
      [midTurnSummary, "commentary"],
      [finalReply, "final"],
    ]);
    const turns = turnRows(timeline.rows);
    expect(turns.map((row) => rowSignatures(row.children ?? []))).toEqual([
      ["conversation:assistant", "work:command"],
      ["work:command"],
    ]);
  });

  it("keeps turn-scoped environment directory update operations inside the completed turn summary", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "move this thread to the new worktree",
    });

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted({ turnId: "turn-env-switch" }),
        event.inputAccepted({
          clientRequestId: request.data.requestId,
          turnId: "turn-env-switch",
        }),
        event.toolCallCompleted({
          itemId: "tool-env-switch",
          tool: "update_environment_directory",
          arguments: {
            path: "/tmp/new-worktree",
          },
          result: "Environment directory updated to /tmp/new-worktree.",
          turnId: "turn-env-switch",
        }),
        event.systemOperation({
          message: "Updated environment directory to /tmp/new-worktree",
          operation: "environment_directory_update",
          operationId: "op-env-switch",
          status: "completed",
          turnId: "turn-env-switch",
        }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Moved the thread to `/tmp/new-worktree`.",
          turnId: "turn-env-switch",
        }),
        event.turnCompleted({ turnId: "turn-env-switch" }),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "turn:4-5",
      "conversation:assistant",
    ]);
    expect(topLevelWorkRows(timeline.rows)).toHaveLength(0);
    expect(timeline.rows.some((row) => row.kind === "system")).toBe(false);

    const turnRow = requireOnlyTurnRow(timeline.rows);
    expect(turnRow.summaryCount).toBe(2);
    expect(rowSignatures(turnRow.children ?? [])).toEqual([
      "work:tool",
      "system:operation",
    ]);
  });

  it("emits summary rows when every completed turn starts from accepted user input", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const firstRequest = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Investigate the timeline behavior",
    });
    const events: TimelineFixtureEvent[] = [
      firstRequest,
      event.turnStarted({ turnId: "turn-1" }),
      event.inputAccepted({
        clientRequestId: firstRequest.data.requestId,
        turnId: "turn-1",
      }),
      event.commandCompleted({
        command: "rg turn-summary packages/thread-view",
        itemId: "tool-1",
        turnId: "turn-1",
      }),
      event.assistantCompleted({
        itemId: "assistant-1",
        text: "The renderer flattens segmented summaries.",
        turnId: "turn-1",
      }),
      event.turnCompleted({ turnId: "turn-1" }),
    ];
    const secondRequest = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Apply the focused fix",
    });
    events.push(
      secondRequest,
      event.turnStarted({ turnId: "turn-2" }),
      event.inputAccepted({
        clientRequestId: secondRequest.data.requestId,
        turnId: "turn-2",
      }),
      event.fileChangeCompleted({
        changes: [
          {
            kind: "update",
            path: "packages/thread-view/src/build-thread-timeline.ts",
          },
        ],
        itemId: "edit-1",
        turnId: "turn-2",
      }),
      event.assistantCompleted({
        itemId: "assistant-2",
        text: "Updated the completed-turn renderer.",
        turnId: "turn-2",
      }),
      event.turnCompleted({ turnId: "turn-2" }),
    );
    const thirdRequest = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Run validation",
    });
    events.push(
      thirdRequest,
      event.turnStarted({ turnId: "turn-3" }),
      event.inputAccepted({
        clientRequestId: thirdRequest.data.requestId,
        turnId: "turn-3",
      }),
      event.commandCompleted({
        command: "pnpm exec turbo run test --filter=@bb/thread-view",
        itemId: "tool-3",
        turnId: "turn-3",
      }),
      event.assistantCompleted({
        itemId: "assistant-3",
        text: "Thread-view validation passed.",
        turnId: "turn-3",
      }),
      event.turnCompleted({ turnId: "turn-3" }),
    );

    const timeline = renderCompletedTimeline({ events });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "turn:4-4",
      "conversation:assistant",
      "conversation:user",
      "turn:10-10",
      "conversation:assistant",
      "conversation:user",
      "turn:16-16",
      "conversation:assistant",
    ]);
    expect(topLevelWorkRows(timeline.rows)).toHaveLength(0);
    expect(turnRows(timeline.rows).map((row) => row.summaryCount)).toEqual([
      1, 1, 1,
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:file-change"], ["work:command"]]);
  });

  it("keeps summary rows on both sides of an accepted in-turn steer", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events: TimelineFixtureEvent[] = [
      event.turnStarted(),
      event.commandCompleted({
        itemId: "tool-before-steer",
        command: "pnpm test",
      }),
    ];
    const steerRequest = event.clientTurnRequested({
      target: { kind: "auto", expectedTurnId: "turn-1" },
      text: "Please account for the restart",
    });
    events.push(
      steerRequest,
      event.inputAccepted({
        clientRequestId: steerRequest.data.requestId,
      }),
      event.commandCompleted({
        itemId: "tool-after-steer",
        command: "sqlite3 ~/.bb-dev/bb.db '.tables'",
      }),
      event.assistantCompleted({
        itemId: "assistant-1",
        text: "Done.",
      }),
      event.turnCompleted(),
    );

    const timeline = renderCompletedTimeline({
      events,
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "turn:2-2",
      "conversation:user",
      "turn:5-5",
      "conversation:assistant",
    ]);
    expect(topLevelWorkRows(timeline.rows)).toHaveLength(0);
    expect(turnRows(timeline.rows).map((row) => row.summaryCount)).toEqual([
      1, 1,
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:command"]]);
  });

  it("keeps the last assistant message visible before an accepted in-turn steer", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events: TimelineFixtureEvent[] = [
      event.turnStarted(),
      event.commandCompleted({
        itemId: "tool-before-steer",
        command: "pnpm test",
      }),
      event.assistantDelta({
        itemId: "assistant-before-steer",
        delta: "The existing server is still running.",
      }),
    ];
    const steerRequest = event.clientTurnRequested({
      target: { kind: "auto", expectedTurnId: "turn-1" },
      text: "Show me the icon",
    });
    events.push(
      steerRequest,
      event.inputAccepted({
        clientRequestId: steerRequest.data.requestId,
      }),
      event.assistantCompleted({
        itemId: "assistant-before-steer",
        text: "The existing server is still running.",
      }),
      event.commandCompleted({
        itemId: "tool-after-steer",
        command: "open icon-nightly.png",
      }),
      event.assistantCompleted({
        itemId: "assistant-final",
        text: "Here is the nightly icon.",
      }),
      event.turnCompleted(),
    );

    const timeline = renderCompletedTimeline({ events });

    expect(rowSignatures(timeline.rows)).toEqual([
      "turn:2-2",
      "conversation:assistant",
      "conversation:user",
      "turn:7-7",
      "conversation:assistant",
    ]);
    expect(
      timeline.rows
        .filter(
          (row): row is Extract<TimelineRow, { kind: "conversation" }> =>
            row.kind === "conversation",
        )
        .map((row) => row.text),
    ).toEqual([
      "The existing server is still running.",
      "Show me the icon",
      "Here is the nightly icon.",
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:command"]]);
  });

  it("anchors a late-confirmed steer at its request position before the final assistant reply", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events: TimelineFixtureEvent[] = [
      event.turnStarted(),
      event.commandCompleted({
        itemId: "tool-before-steer",
        command: "pnpm test",
      }),
    ];
    const steerRequest = event.clientTurnRequested({
      target: { kind: "steer", expectedTurnId: "turn-1" },
      text: "Switch to the faster model.",
    });
    events.push(
      steerRequest,
      event.commandCompleted({
        itemId: "tool-after-steer",
        command: "git status",
      }),
      event.assistantDelta({
        itemId: "assistant-final",
        delta: "Switched and verified.",
      }),
      event.inputAccepted({
        clientRequestId: steerRequest.data.requestId,
      }),
      event.assistantCompleted({
        itemId: "assistant-final",
        text: "Switched and verified.",
      }),
      event.turnCompleted(),
    );

    const timeline = renderCompletedTimeline({ events });

    expect(rowSignatures(timeline.rows)).toEqual([
      "turn:2-2",
      "conversation:user",
      "turn:4-4",
      "conversation:assistant",
    ]);
    const userRow = timeline.rows[1];
    expect(userRow).toMatchObject({
      kind: "conversation",
      role: "user",
      text: "Switch to the faster model.",
      sourceSeqStart: steerRequest.seq,
      sourceSeqEnd: steerRequest.seq,
      createdAt: steerRequest.createdAt,
      turnRequest: { kind: "steer", status: "accepted" },
    });
    expect(turnRows(timeline.rows).map((row) => row.summaryCount)).toEqual([
      1, 1,
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:command"]]);

    for (const [index, summaryRow] of turnRows(timeline.rows).entries()) {
      const details = buildThreadTimelineTurnDetailsFromEvents({
        events: fromRows(events),
        options: {
          completedTurnDisplay: "collapse",
          includeDiagnosticOperations: false,
          sourceSeqStart: summaryRow.sourceSeqStart,
          summarizeShellCommands: true,
          threadName: "",
          threadStatus: "idle",
          turnId: summaryRow.turnId,
          workspaceRoot: null,
        },
      });
      expect(details.kind).toBe("matched");
      if (details.kind !== "matched") {
        throw new Error(`Expected matched turn details, got ${details.kind}`);
      }
      expect(rowSignatures(details.rows)).toEqual(["work:command"]);
      expect(details.rows[0]).toMatchObject({
        kind: "work",
        workKind: "command",
        command: index === 0 ? "pnpm test" : "git status",
      });
    }

    const flatTimeline = renderTimelineFixture({
      completedTurnDisplay: "flat",
      events,
      projectionOptions: {
        threadStatus: "idle",
        turnMessageDetail: "full",
      },
    });
    expect(rowSignatures(flatTimeline.rows)).toEqual([
      "work:command",
      "conversation:user",
      "work:command",
      "conversation:assistant",
    ]);
  });

  it("anchors multiple late-confirmed steers in request order while preserving steers requested after the final reply started", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events: TimelineFixtureEvent[] = [
      event.turnStarted(),
      event.commandCompleted({ itemId: "tool-1", command: "ls" }),
    ];
    const firstSteer = event.clientTurnRequested({
      target: { kind: "steer", expectedTurnId: "turn-1" },
      text: "First steer",
    });
    events.push(
      firstSteer,
      event.commandCompleted({ itemId: "tool-2", command: "pwd" }),
    );
    const secondSteer = event.clientTurnRequested({
      target: { kind: "steer", expectedTurnId: "turn-1" },
      text: "Second steer",
    });
    events.push(
      secondSteer,
      event.commandCompleted({ itemId: "tool-3", command: "whoami" }),
      event.assistantDelta({
        itemId: "assistant-final",
        delta: "All done.",
      }),
    );
    const afterFinalSteer = event.clientTurnRequested({
      target: { kind: "steer", expectedTurnId: "turn-1" },
      text: "Requested after reply started",
    });
    events.push(
      afterFinalSteer,
      event.inputAccepted({ clientRequestId: firstSteer.data.requestId }),
      event.inputAccepted({ clientRequestId: secondSteer.data.requestId }),
      event.inputAccepted({ clientRequestId: afterFinalSteer.data.requestId }),
      event.assistantCompleted({
        itemId: "assistant-final",
        text: "All done.",
      }),
      event.turnCompleted(),
    );

    const timeline = renderCompletedTimeline({ events });

    expect(
      timeline.rows
        .filter(
          (row): row is Extract<TimelineRow, { kind: "conversation" }> =>
            row.kind === "conversation",
        )
        .map((row) => `${row.role}:${row.text}`),
    ).toEqual([
      "user:First steer",
      "user:Second steer",
      "assistant:All done.",
      "user:Requested after reply started",
    ]);
    expect(rowSignatures(timeline.rows)).toEqual([
      "turn:2-2",
      "conversation:user",
      "turn:4-4",
      "conversation:user",
      "turn:6-6",
      "conversation:assistant",
      "conversation:user",
    ]);
  });

  it("keeps a late-confirmed steer at its acceptance position while the turn is still running", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const events: TimelineFixtureEvent[] = [
      event.turnStarted(),
      event.commandCompleted({ itemId: "tool-1", command: "ls" }),
    ];
    const steerRequest = event.clientTurnRequested({
      target: { kind: "steer", expectedTurnId: "turn-1" },
      text: "Keep going",
    });
    events.push(
      steerRequest,
      event.assistantCompleted({
        itemId: "assistant-1",
        text: "Working on it.",
      }),
    );
    const accepted = event.inputAccepted({
      clientRequestId: steerRequest.data.requestId,
    });
    events.push(accepted);

    const timeline = renderTimelineFixture({
      events,
      projectionOptions: {
        threadStatus: "active",
        turnMessageDetail: "full",
      },
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "work:command",
      "conversation:assistant",
      "conversation:user",
    ]);
    expect(timeline.rows[2]).toMatchObject({
      kind: "conversation",
      role: "user",
      sourceSeqStart: accepted.seq,
    });
  });

  it("splits completed turn summaries at external human new-turn boundaries", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const initialRequest = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "start the long turn",
    });
    const events: TimelineFixtureEvent[] = [
      initialRequest,
      event.turnStarted({ turnId: "long-turn" }),
      event.inputAccepted({
        clientRequestId: initialRequest.data.requestId,
        turnId: "long-turn",
      }),
      event.commandCompleted({
        command: "pnpm test",
        itemId: "before-user",
        turnId: "long-turn",
      }),
      event.assistantDelta({
        delta: "The first check passed.",
        itemId: "assistant-before-user",
        turnId: "long-turn",
      }),
    ];
    const followUpRequest = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "new turn while the first turn is still emitting",
    });
    events.push(
      followUpRequest,
      event.assistantCompleted({
        itemId: "assistant-before-user",
        text: "The first check passed.",
        turnId: "long-turn",
      }),
      event.commandCompleted({
        command: "pnpm typecheck",
        itemId: "after-user",
        turnId: "long-turn",
      }),
      event.assistantCompleted({
        itemId: "assistant-1",
        text: "Long turn finished.",
        turnId: "long-turn",
      }),
      event.turnCompleted({ turnId: "long-turn" }),
    );

    const timeline = renderCompletedTimeline({ events });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "turn:4-4",
      "conversation:assistant",
      "conversation:user",
      "turn:8-8",
      "conversation:assistant",
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:command"]]);
  });

  it("keeps provisioning rows before the initial completed turn summary", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "thread-start" },
      text: "start with provisioning",
    });

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.threadProvisioning({
          status: "active",
          entries: [
            {
              type: "step",
              key: "workspace",
              text: "Using workspace",
              status: "started",
            },
          ],
        }),
        event.threadProvisioning({
          status: "completed",
          entries: [],
        }),
        event.turnStarted({ turnId: "turn-1" }),
        event.inputAccepted({
          clientRequestId: request.data.requestId,
          turnId: "turn-1",
        }),
        event.commandCompleted({
          command: "pnpm test",
          itemId: "tool-1",
          turnId: "turn-1",
        }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Done.",
          turnId: "turn-1",
        }),
        event.turnCompleted({ turnId: "turn-1" }),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "system:operation",
      "turn:6-8",
      "conversation:assistant",
    ]);
  });

  it.each([
    {
      initiator: "agent",
      senderThreadId: "thr_parent",
      text: "Please account for the restart",
    },
    {
      initiator: "system",
      senderThreadId: null,
      text: "[bb system] Continue after reconnect.",
    },
  ] as const)(
    "does not split completed turn summaries around accepted $initiator steers",
    ({ initiator, senderThreadId, text }) => {
      const event = createTimelineEventFactory({ threadId: "thread-1" });
      const events: TimelineFixtureEvent[] = [
        event.turnStarted(),
        event.commandCompleted({
          itemId: "tool-before-steer",
          command: "pnpm test",
        }),
      ];
      const steerRequest = event.clientTurnRequested({
        initiator,
        senderThreadId,
        target: { kind: "auto", expectedTurnId: "turn-1" },
        text,
      });
      events.push(
        steerRequest,
        event.inputAccepted({
          clientRequestId: steerRequest.data.requestId,
        }),
        event.commandCompleted({
          itemId: "tool-after-steer",
          command: "sqlite3 ~/.bb-dev/bb.db '.tables'",
        }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Done.",
        }),
        event.turnCompleted(),
      );

      const timeline = renderCompletedTimeline({ events });

      expect(rowSignatures(timeline.rows)).toEqual([
        "turn:2-7",
        "conversation:assistant",
      ]);
      expect(topLevelWorkRows(timeline.rows)).toHaveLength(0);

      const turnRow = requireOnlyTurnRow(timeline.rows);
      expect(turnRow.summaryCount).toBe(3);
      expect(rowSignatures(turnRow.children ?? [])).toEqual([
        "work:command",
        "conversation:user",
        "work:command",
      ]);
    },
  );

  it("splits completed turn summaries around converted legacy user messages", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });

    const timeline = renderCompletedTimeline({
      events: [
        event.turnStarted(),
        event.commandCompleted({
          itemId: "tool-before-message",
          command: "pnpm test",
        }),
        event.legacyUserMessage({
          text: "Visible legacy update",
        }),
        event.commandCompleted({
          itemId: "tool-after-message",
          command: "git status --short",
        }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Done.",
        }),
        event.turnCompleted(),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "turn:2-2",
      "conversation:assistant",
      "turn:4-4",
      "conversation:assistant",
    ]);
    expect(topLevelWorkRows(timeline.rows)).toHaveLength(0);
    expect(turnRows(timeline.rows).map((row) => row.summaryCount)).toEqual([
      1, 1,
    ]);
    expect(
      turnRows(timeline.rows).map((row) => rowSignatures(row.children ?? [])),
    ).toEqual([["work:command"], ["work:command"]]);
  });

  it("does not synthesize empty summary rows for user-only completed turns", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "No work needed",
    });

    const timeline = renderCompletedTimeline({
      events: [
        request,
        event.turnStarted(),
        event.inputAccepted({
          clientRequestId: request.data.requestId,
        }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "Done.",
        }),
        event.turnCompleted(),
      ],
    });

    expect(rowSignatures(timeline.rows)).toEqual([
      "conversation:user",
      "conversation:assistant",
    ]);
    expect(turnRows(timeline.rows)).toHaveLength(0);
  });

  it.each([
    {
      label: "built-in user question",
      interactionEvent: (event: TimelineEventFactory) =>
        event.userQuestionLifecycle(),
      expectedWorkKind: "question" as const,
    },
    {
      label: "plugin question form",
      interactionEvent: (event: TimelineEventFactory) =>
        event.pluginFormLifecycle({
          pluginId: "better-ask",
          rendererId: "better-ask-question",
          title: "Which split?",
        }),
      expectedWorkKind: "form" as const,
    },
  ])(
    "keeps the assistant message before a $label visible when a finished turn collapses",
    ({ interactionEvent, expectedWorkKind }) => {
      const event = createTimelineEventFactory({ threadId: "thread-1" });
      const request = event.clientTurnRequested({
        target: { kind: "new-turn" },
        text: "Explain how you would split this PR, then ask which split I prefer.",
      });
      const narration = "Let me inspect the changed files first.";
      const findings =
        "Option A splits by package; Option B splits by feature.";
      const followUp = "Proceeding with Option A.";

      const timeline = renderCompletedTimeline({
        events: [
          request,
          event.turnStarted(),
          event.inputAccepted({ clientRequestId: request.data.requestId }),
          event.assistantCompleted({ itemId: "narration", text: narration }),
          event.commandCompleted({ itemId: "cmd-1", command: "git status" }),
          event.assistantCompleted({ itemId: "findings", text: findings }),
          event.reasoningCompleted({
            itemId: "reasoning-1",
            text: "Now ask the user to choose.",
          }),
          interactionEvent(event),
          event.assistantCompleted({ itemId: "follow-up", text: followUp }),
          event.turnCompleted(),
        ],
      });

      const signatures = rowSignatures(timeline.rows);
      expect(signatures).toEqual([
        "conversation:user",
        expect.stringMatching(/^turn:/),
        "conversation:assistant",
        expect.stringMatching(/^turn:/),
        "conversation:assistant",
      ]);
      expect(
        timeline.rows.flatMap((row) =>
          row.kind === "conversation" && row.role === "assistant"
            ? [row.text]
            : [],
        ),
      ).toEqual([findings, followUp]);
      const turns = turnRows(timeline.rows);
      expect(turns[0]?.children?.map(rowSignature)).toEqual([
        "conversation:assistant",
        "work:command",
      ]);
      expect(turns[1]?.children?.map(rowSignature)).toEqual([
        "system:operation",
        `work:${expectedWorkKind}`,
      ]);
    },
  );
});

describe("flat completed turn display", () => {
  function narratedTurn() {
    const event = createTimelineEventFactory({ threadId: "thread-1" });
    const request = event.clientTurnRequested({
      target: { kind: "new-turn" },
      text: "Is the daemon command blob pruning durable?",
    });
    const liveEvents = [
      request,
      event.turnStarted(),
      event.inputAccepted({ clientRequestId: request.data.requestId }),
      event.assistantCompleted({
        itemId: "assistant-1",
        text: "Let me check the pruning code.",
      }),
      event.commandCompleted({ itemId: "tool-1", command: "rg prune" }),
      event.assistantCompleted({
        itemId: "assistant-2",
        text: "Yes: pruning runs inside the daemon transaction.",
      }),
    ];
    return {
      liveEvents,
      finishedEvents: [...liveEvents, event.turnCompleted()],
    };
  }

  it("keeps a finished turn's rows exactly as they rendered while it ran", () => {
    const { liveEvents, finishedEvents } = narratedTurn();

    const live = renderTimelineFixture({
      completedTurnDisplay: "flat",
      events: liveEvents,
      includeNestedRows: false,
      projectionOptions: {
        threadStatus: "active",
        turnMessageDetail: "summary",
      },
    });
    const finished = renderTimelineFixture({
      completedTurnDisplay: "flat",
      events: finishedEvents,
      includeNestedRows: false,
      projectionOptions: { threadStatus: "idle", turnMessageDetail: "summary" },
    });

    expect(rowSignatures(finished.rows)).toEqual([
      "conversation:user",
      "conversation:assistant",
      "work:command",
      "conversation:assistant",
    ]);
    expect(finished.rows.map((row) => row.id)).toEqual(
      live.rows.map((row) => row.id),
    );
    expect(turnRows(finished.rows)).toHaveLength(0);
    expect(finished.text).not.toContain("Worked for");
  });

  it("keeps the work of a finished turn that summary detail would drop", () => {
    const event = createTimelineEventFactory({ threadId: "thread-1" });

    const finished = renderTimelineFixture({
      completedTurnDisplay: "flat",
      events: [
        event.turnStarted(),
        event.commandCompleted({ itemId: "tool-1", command: "pnpm test" }),
        event.assistantCompleted({
          itemId: "assistant-1",
          text: "All tests pass.",
        }),
        event.turnCompleted(),
      ],
      includeNestedRows: false,
      projectionOptions: { threadStatus: "idle", turnMessageDetail: "summary" },
    });

    expect(rowSignatures(finished.rows)).toEqual([
      "work:command",
      "conversation:assistant",
    ]);
  });

  it("answers a turn details request with the flat rows instead of a missing match", () => {
    const { finishedEvents } = narratedTurn();
    const events = fromRows(finishedEvents);
    const detailOptions = {
      includeDiagnosticOperations: false,
      sourceSeqStart: 4,
      summarizeShellCommands: true,
      threadName: "",
      threadStatus: "idle" as const,
      turnId: "turn-1",
      workspaceRoot: null,
    };

    const flat = buildThreadTimelineTurnDetailsFromEvents({
      events,
      options: { ...detailOptions, completedTurnDisplay: "flat" },
    });
    const collapsed = buildThreadTimelineTurnDetailsFromEvents({
      events,
      options: { ...detailOptions, completedTurnDisplay: "collapse" },
    });

    expect(flat.kind).toBe("ungrouped");
    expect(flat.kind === "ungrouped" ? rowSignatures(flat.rows) : []).toEqual([
      "conversation:user",
      "conversation:assistant",
      "work:command",
      "conversation:assistant",
    ]);
    expect(collapsed.kind).toBe("matched");
    expect(
      collapsed.kind === "matched" ? rowSignatures(collapsed.rows) : [],
    ).toEqual(["conversation:assistant", "work:command"]);
  });
});
