import { describe, expect, it } from "vitest";
import type {
  TimelineActivityIntent,
  TimelineCommandWorkRow,
  TimelineFileChangeWorkRow,
  TimelineFileReadWorkRow,
  TimelineParentChange,
  TimelineRowBase,
  TimelineRowStatus,
  TimelineSystemRow,
  TimelineWebFetchWorkRow,
  TimelineWebSearchWorkRow,
} from "@bb/server-contract";
import {
  EN_TIMELINE_TEXT,
  buildTimelineActivityIntentTitles,
  buildTimelineRowTitle,
  formatTimelineProvisioningDetail,
  type BuildTimelineRowTitleOptions,
  type TimelineTextKey,
  type TimelineTextTranslate,
  type TimelineViewWorkRow,
} from "../src/index.js";
import { formatTimelineDecorationText } from "../src/timeline-row-title.js";
import type { TimelineWorkSummaryRow } from "../src/timeline-view.js";

const DEFAULT_OPTIONS: BuildTimelineRowTitleOptions = {
  summaryStyle: "bundle",
  workStyle: "default",
};

describe("the title of a call that went on as a background script", () => {
  type CallRow = Extract<TimelineViewWorkRow, { workKind: "delegation" }>;

  function callRow(backgroundScript: CallRow["backgroundScript"]): CallRow {
    return {
      id: "call-1",
      threadId: "thread-1",
      turnId: "turn-1",
      sourceSeqStart: 1,
      sourceSeqEnd: 2,
      startedAt: 1_000,
      createdAt: 1_000,
      kind: "work",
      workKind: "delegation",
      status: "completed",
      callId: "call-1",
      toolName: "codemode",
      childRef: null,
      background: false,
      subagentType: null,
      description: null,
      toolArgs: { code: "await tools.bash({})" },
      output: "Script still running",
      completedAt: 1_400,
      backgroundScript,
      childRows: [],
      presentation: {
        label: { pending: "Running script:", completed: "Ran script:" },
        icon: { glyph: "Code" },
        title: "Running the integration suite",
      },
    };
  }

  function text(row: TimelineViewWorkRow): string {
    return buildTimelineRowTitle(row, DEFAULT_OPTIONS)
      .segments.map((part) => part.text)
      .join(" ");
  }

  it("reads as running in the background, with the time since the call began, while the script runs", () => {
    const title = buildTimelineRowTitle(
      callRow({
        itemId: "job-1",
        jobId: "j_1",
        status: "pending",
        completedAt: null,
      }),
      DEFAULT_OPTIONS,
    );
    expect(title.segments).toMatchObject([
      { text: "Running in background:", shimmer: true },
      { text: "Running the integration suite" },
    ]);
    expect(title.decorations).toEqual([
      { kind: "duration", startedAt: 1_000, completedAt: null, em: false },
    ]);
  });

  it("reads as the call would have, with the script's own end, once the script ended", () => {
    const done = callRow({
      itemId: "job-1",
      jobId: "j_1",
      status: "completed",
      completedAt: 152_000,
    });
    expect(text(done)).toBe("Ran script: Running the integration suite");
    expect(
      buildTimelineRowTitle(done, DEFAULT_OPTIONS).decorations,
    ).toMatchObject([
      { kind: "duration", startedAt: 1_000, completedAt: 152_000 },
    ]);

    const failed = callRow({
      itemId: "job-1",
      jobId: "j_1",
      status: "error",
      completedAt: 152_000,
    });
    expect(
      buildTimelineRowTitle(failed, DEFAULT_OPTIONS).decorations,
    ).toMatchObject([{ kind: "status", status: "error", durationMs: 151_000 }]);
  });

  it("names the script by its presenter's label when the presenter gives no title", () => {
    const labelled = (status: "pending" | "completed"): CallRow => ({
      ...callRow({
        itemId: "job-1",
        jobId: "j_1",
        status,
        completedAt: status === "pending" ? null : 152_000,
      }),
      presentation: {
        label: {
          pending: "Running the integration suite",
          completed: "Running the integration suite",
        },
        icon: { glyph: "Code" },
      },
    });
    expect(text(labelled("pending"))).toBe(
      "Running in background: Running the integration suite",
    );
    expect(text(labelled("completed"))).toBe("Running the integration suite");
  });

  it("reads as any other call when there is no background script", () => {
    expect(text(callRow(null))).toBe(
      "Ran script: Running the integration suite",
    );
  });
});

interface ParentChangeSystemRowArgs {
  parentChange: TimelineParentChange;
  status?: TimelineRowStatus;
  threadName?: string;
  threadId?: string;
}

const PARENT_CHANGE_VERB: Record<TimelineParentChange["action"], string> = {
  assign: "assigned to",
  release: "released from",
  transfer: "transferred to",
};

function parentChangeFlatTitle(
  parentChange: TimelineParentChange,
  threadName: string,
): string {
  const verb = PARENT_CHANGE_VERB[parentChange.action];
  const parentTitle =
    parentChange.action === "release"
      ? parentChange.previousParentThreadTitle
      : parentChange.nextParentThreadTitle;
  const parent =
    parentTitle !== null && parentTitle.trim().length > 0
      ? parentTitle.trim()
      : "parent";
  return `${threadName} ${verb} ${parent}`;
}

function baseRow(id: string): TimelineRowBase {
  return {
    id,
    threadId: "thread-1",
    turnId: "turn-1",
    sourceSeqStart: 1,
    sourceSeqEnd: 1,
    startedAt: 1,
    createdAt: 1,
  };
}

function commandRow(): TimelineCommandWorkRow {
  return {
    ...baseRow("command-1"),
    kind: "work",
    workKind: "command",
    status: "completed",
    callId: "call-1",
    command: "pnpm exec turbo run test --filter=@bb/app",
    cwd: null,
    description: null,
    source: null,
    output: "",
    exitCode: 0,
    completedAt: 2_101,
    approvalStatus: null,
    activityIntents: [],
  };
}

function fileReadRow(path: string): TimelineFileReadWorkRow {
  return {
    ...baseRow("file-read-1"),
    kind: "work",
    workKind: "file-read",
    status: "completed",
    callId: "file-read-call-1",
    path,
    cmd: null,
    completedAt: 2_101,
  };
}

function readIntent(path: string): TimelineActivityIntent {
  return {
    type: "read",
    command: `cat ${path}`,
    name: path.split("/").pop() ?? path,
    path,
  };
}

function searchIntent(query: string, path: string): TimelineActivityIntent {
  return {
    type: "search",
    command: `rg ${query} ${path}`,
    query,
    path,
  };
}

function deletedFileRow(): TimelineFileChangeWorkRow {
  return {
    ...baseRow("file-1"),
    kind: "work",
    workKind: "file-change",
    status: "completed",
    callId: "file-call-1",
    change: {
      path: "docs/react-perf-audit.md",
      kind: "delete",
      movePath: null,
      diff: "-line 1\n-line 2",
      diffStats: {
        added: 0,
        removed: 2,
      },
    },
    stdout: null,
    stderr: null,
    approvalStatus: null,
  };
}

function createdFileRow(): TimelineFileChangeWorkRow {
  return {
    ...baseRow("file-created-1"),
    kind: "work",
    workKind: "file-change",
    status: "completed",
    callId: "file-call-2",
    change: {
      path: "src/new-file.ts",
      kind: "add",
      movePath: null,
      diff: "first\nsecond\n",
      diffStats: {
        added: 2,
        removed: 0,
      },
    },
    stdout: null,
    stderr: null,
    approvalStatus: null,
  };
}

function editedFileRow(): TimelineFileChangeWorkRow {
  return {
    ...baseRow("file-edited-1"),
    kind: "work",
    workKind: "file-change",
    status: "completed",
    callId: "file-call-3",
    change: {
      path: "src/existing-file.ts",
      kind: "update",
      movePath: null,
      diff: "-before\n+after",
      diffStats: {
        added: 1,
        removed: 1,
      },
    },
    stdout: null,
    stderr: null,
    approvalStatus: null,
  };
}

function webSearchRow(): TimelineWebSearchWorkRow {
  return {
    ...baseRow("web-search-1"),
    kind: "work",
    workKind: "web-search",
    status: "completed",
    callId: "web-search-call-1",
    queries: ["timeline renderer"],
    completedAt: null,
  };
}

function webFetchRow(): TimelineWebFetchWorkRow {
  return {
    ...baseRow("web-fetch-1"),
    kind: "work",
    workKind: "web-fetch",
    status: "completed",
    callId: "web-fetch-call-1",
    url: "https://example.com/thread-view",
    prompt: null,
    pattern: null,
    completedAt: null,
  };
}

function parentChangeSystemRow({
  parentChange,
  status = "completed",
  threadName = "Worker 3",
  threadId,
}: ParentChangeSystemRowArgs): TimelineSystemRow {
  const base = baseRow(`system-parent-${parentChange.action}`);
  return {
    ...base,
    ...(threadId !== undefined ? { threadId } : {}),
    kind: "system",
    systemKind: "operation",
    operationKind: "parent-change",
    parentChange,
    title: parentChangeFlatTitle(parentChange, threadName),
    detail: null,
    status,
    completedAt: 1,
  };
}

function workSummaryRow(
  children: TimelineViewWorkRow[],
  kind: TimelineWorkSummaryRow["kind"] = "step-summary",
): TimelineWorkSummaryRow {
  return {
    ...baseRow("summary-1"),
    kind,
    status: "completed",
    children,
  };
}

describe("buildTimelineRowTitle", () => {
  it.each([
    {
      action: "assign",
      parentChange: {
        action: "assign" as const,
        previousParentThreadId: null,
        previousParentThreadTitle: null,
        nextParentThreadId: "thr_next",
        nextParentThreadTitle: "Frontend Parent",
      },
      expectedPlain: "Worker 3 assigned to Frontend Parent",
      expectedSegments: ["Worker 3", "assigned to", "Frontend Parent"],
      expectedParentLinkThreadId: "thr_next",
    },
    {
      action: "release",
      parentChange: {
        action: "release" as const,
        previousParentThreadId: "thr_prev",
        previousParentThreadTitle: "Frontend Parent",
        nextParentThreadId: null,
        nextParentThreadTitle: null,
      },
      expectedPlain: "Worker 3 released from Frontend Parent",
      expectedSegments: ["Worker 3", "released from", "Frontend Parent"],
      expectedParentLinkThreadId: "thr_prev",
    },
    {
      action: "transfer",
      parentChange: {
        action: "transfer" as const,
        previousParentThreadId: "thr_prev",
        previousParentThreadTitle: "Frontend Parent",
        nextParentThreadId: "thr_next",
        nextParentThreadTitle: "Backend Parent",
      },
      expectedPlain: "Worker 3 transferred to Backend Parent",
      expectedSegments: ["Worker 3", "transferred to", "Backend Parent"],
      expectedParentLinkThreadId: "thr_next",
    },
  ] satisfies Array<{
    action: TimelineParentChange["action"];
    parentChange: TimelineParentChange;
    expectedPlain: string;
    expectedSegments: string[];
    expectedParentLinkThreadId: string;
  }>)(
    "renders parent change action $action as [thread] verb [parent]",
    ({
      parentChange,
      expectedPlain,
      expectedSegments,
      expectedParentLinkThreadId,
    }) => {
      const title = buildTimelineRowTitle(
        parentChangeSystemRow({ parentChange }),
        DEFAULT_OPTIONS,
      );

      expect(title.plain).toBe(expectedPlain);
      expect(title.segments.map((s) => s.text)).toEqual(expectedSegments);

      const threadSegment = title.segments[0];
      expect(threadSegment?.em).toBe(true);
      expect(threadSegment?.link).toEqual({
        kind: "thread",
        threadId: "thread-1",
      });

      expect(title.segments[1]?.link).toBeUndefined();
      expect(title.segments[1]?.accent).toBe("muted");

      const parentSegment = title.segments[2];
      expect(parentSegment?.em).toBe(true);
      expect(parentSegment?.link).toEqual({
        kind: "thread",
        threadId: expectedParentLinkThreadId,
      });
    },
  );

  it("renders the thread name unlinked when the row carries no thread id", () => {
    const title = buildTimelineRowTitle(
      parentChangeSystemRow({
        threadId: "",
        threadName: "Worker 3",
        parentChange: {
          action: "assign",
          previousParentThreadId: null,
          previousParentThreadTitle: null,
          nextParentThreadId: "thr_next",
          nextParentThreadTitle: "Frontend Parent",
        },
      }),
      DEFAULT_OPTIONS,
    );

    expect(title.plain).toBe("Worker 3 assigned to Frontend Parent");
    expect(title.segments[0]?.text).toBe("Worker 3");
    expect(title.segments[0]?.em).toBe(true);
    expect(title.segments[0]?.link).toBeUndefined();
  });

  it.each([
    {
      action: "assign",
      threadName: "Cleanup assigned to Sam",
      parentChange: {
        action: "assign" as const,
        previousParentThreadId: null,
        previousParentThreadTitle: null,
        nextParentThreadId: "thr_next",
        nextParentThreadTitle: "Frontend Parent",
      },
      expectedSegments: [
        "Cleanup assigned to Sam",
        "assigned to",
        "Frontend Parent",
      ],
    },
    {
      action: "release",
      threadName: "Cleanup released from Sam",
      parentChange: {
        action: "release" as const,
        previousParentThreadId: "thr_prev",
        previousParentThreadTitle: "Frontend Parent",
        nextParentThreadId: null,
        nextParentThreadTitle: null,
      },
      expectedSegments: [
        "Cleanup released from Sam",
        "released from",
        "Frontend Parent",
      ],
    },
    {
      action: "transfer",
      threadName: "Cleanup transferred to Sam",
      parentChange: {
        action: "transfer" as const,
        previousParentThreadId: "thr_prev",
        previousParentThreadTitle: "Frontend Parent",
        nextParentThreadId: "thr_next",
        nextParentThreadTitle: "Backend Parent",
      },
      expectedSegments: [
        "Cleanup transferred to Sam",
        "transferred to",
        "Backend Parent",
      ],
    },
  ] satisfies Array<{
    action: TimelineParentChange["action"];
    expectedSegments: string[];
    parentChange: TimelineParentChange;
    threadName: string;
  }>)(
    "preserves parent-change thread names containing the $action verb phrase",
    ({ expectedSegments, parentChange, threadName }) => {
      const title = buildTimelineRowTitle(
        parentChangeSystemRow({ parentChange, threadName }),
        DEFAULT_OPTIONS,
      );

      expect(title.segments.map((s) => s.text)).toEqual(expectedSegments);
      expect(title.segments[0]?.link).toEqual({
        kind: "thread",
        threadId: "thread-1",
      });
    },
  );

  it("falls back to an unlinked 'parent' segment when the parent title is null", () => {
    const title = buildTimelineRowTitle(
      parentChangeSystemRow({
        threadName: "Worker 3",
        parentChange: {
          action: "assign",
          previousParentThreadId: null,
          previousParentThreadTitle: null,
          nextParentThreadId: null,
          nextParentThreadTitle: null,
        },
      }),
      DEFAULT_OPTIONS,
    );

    expect(title.plain).toBe("Worker 3 assigned to parent");
    expect(title.segments.map((s) => s.text)).toEqual([
      "Worker 3",
      "assigned to",
      "parent",
    ]);
    expect(title.segments[2]?.link).toBeUndefined();
  });

  it("links the parent by id when the parent title is null but the id is present", () => {
    const title = buildTimelineRowTitle(
      parentChangeSystemRow({
        threadName: "Worker 3",
        parentChange: {
          action: "assign",
          previousParentThreadId: null,
          previousParentThreadTitle: null,
          nextParentThreadId: "thr_xyz",
          nextParentThreadTitle: null,
        },
      }),
      DEFAULT_OPTIONS,
    );

    expect(title.segments[2]?.text).toBe("thr_xyz");
    expect(title.segments[2]?.link).toEqual({
      kind: "thread",
      threadId: "thr_xyz",
    });
  });

  it("declares an open-file-diff action on file-change titles using the canonical path", () => {
    const editTitle = buildTimelineRowTitle(editedFileRow(), DEFAULT_OPTIONS);
    expect(editTitle.action).toEqual({
      kind: "open-file-diff",
      path: "src/existing-file.ts",
    });

    const createTitle = buildTimelineRowTitle(
      createdFileRow(),
      DEFAULT_OPTIONS,
    );
    expect(createTitle.action).toEqual({
      kind: "open-file-diff",
      path: "src/new-file.ts",
    });
  });

  it("uses the rename destination as the open-file-diff path", () => {
    const renamedRow: TimelineFileChangeWorkRow = {
      ...editedFileRow(),
      change: {
        path: "src/old-name.ts",
        kind: "update",
        movePath: "src/new-name.ts",
        diff: "-before\n+after",
        diffStats: {
          added: 1,
          removed: 1,
        },
      },
    };

    const title = buildTimelineRowTitle(renamedRow, DEFAULT_OPTIONS);

    expect(title.action).toEqual({
      kind: "open-file-diff",
      path: "src/new-name.ts",
    });
  });

  it("opens files outside the workspace as local files instead of diffs", () => {
    const outsideRow: TimelineFileChangeWorkRow = {
      ...editedFileRow(),
      change: {
        ...editedFileRow().change,
        path: "/Users/me/.bb/thread-storage/thr_1/notes.md",
      },
    };

    expect(buildTimelineRowTitle(outsideRow, DEFAULT_OPTIONS).action).toEqual({
      kind: "open-local-file",
      path: "/Users/me/.bb/thread-storage/thr_1/notes.md",
    });
  });

  it("can render step summaries as bundle titles or muted background summaries", () => {
    const row = workSummaryRow([webSearchRow(), webFetchRow()]);

    const bundleTitle = buildTimelineRowTitle(row, DEFAULT_OPTIONS);
    const backgroundTitle = buildTimelineRowTitle(row, {
      summaryStyle: "background",
      workStyle: "default",
    });

    expect(bundleTitle.plain).toBe("Researched 1 search query, 1 web page");
    expect(bundleTitle.segments[0]?.text).toBe("Researched");
    expect(bundleTitle.segments[1]?.text).toBe("1 search query, 1 web page");
    expect(backgroundTitle.plain).toBe("Researched 1 search query, 1 web page");
    expect(backgroundTitle.segments).toEqual([
      {
        text: "Researched 1 search query, 1 web page",
        em: false,
        shimmer: false,
        truncate: true,
      },
    ]);
    expect(backgroundTitle.tone).toBe("summary");
  });

  it("summarizes file changes by action", () => {
    const title = buildTimelineRowTitle(
      workSummaryRow([createdFileRow(), deletedFileRow(), editedFileRow()]),
      DEFAULT_OPTIONS,
    );

    expect(title.plain).toBe("Edited 3 files");
  });

  it("counts repeat changes once per action and keeps the summary verb in sentence case", () => {
    const created = createdFileRow();
    const repeated = { ...created, id: "second-create", callId: "second-call" };
    const deleted = deletedFileRow();
    deleted.change.path = created.change.path;

    expect(
      buildTimelineRowTitle(
        workSummaryRow([created, repeated, commandRow()]),
        DEFAULT_OPTIONS,
      ).plain,
    ).toBe("Created 1 file, ran 1 command");
    expect(
      buildTimelineRowTitle(
        workSummaryRow([commandRow(), created, repeated, deleted]),
        DEFAULT_OPTIONS,
      ).plain,
    ).toBe("Ran 1 command, edited 2 files");
  });

  it("counts distinct rename destinations in active and completed summaries", () => {
    const rename = (from: string, to: string) => {
      const row = editedFileRow();
      return {
        ...row,
        id: from,
        callId: from,
        change: {
          ...row.change,
          path: from,
          movePath: to,
          diff: "",
          diffStats: { added: 0, removed: 0 },
        },
      };
    };
    const row = workSummaryRow(
      [
        commandRow(),
        rename("old.ts", "new.ts"),
        rename("other.ts", "new.ts"),
        rename("before.ts", "after.ts"),
      ],
      "bundle-summary",
    );
    expect(buildTimelineRowTitle(row, DEFAULT_OPTIONS).plain).toBe(
      "Ran 1 command, renamed 2 files",
    );
    expect(
      buildTimelineRowTitle(row, {
        ...DEFAULT_OPTIONS,
        isActiveLatestBundle: true,
      }).plain,
    ).toBe("Running 1 command, renaming 2 files");
  });

  it("does not relabel completed summaries as active", () => {
    const title = buildTimelineRowTitle(workSummaryRow([webSearchRow()]), {
      summaryStyle: "bundle",
      workStyle: "default",
    });

    expect(title.plain).toBe("Researched 1 search query");
    expect(title.segments.every((s) => !s.shimmer)).toBe(true);
  });

  it("keeps non-success summary status visible without destructive tone", () => {
    const row = {
      ...workSummaryRow([
        {
          ...commandRow(),
          status: "error",
        },
      ]),
      status: "error",
    } satisfies TimelineWorkSummaryRow;

    const title = buildTimelineRowTitle(row, {
      summaryStyle: "background",
      workStyle: "default",
    });

    expect(title.plain).toBe("Ran 1 command (1 error)");
    expect(title.decorations).toEqual([
      { kind: "summary-status", errorCount: 1, interruptedCount: 0 },
    ]);
    expect(title.tone).toBe("summary");
  });

  it("uses semantic active wording for mixed bundle summaries", () => {
    const row = {
      ...workSummaryRow(
        [
          {
            ...fileReadRow("/repo/src/app.ts"),
            status: "pending",
          },
          {
            ...commandRow(),
            status: "pending",
          },
        ],
        "bundle-summary",
      ),
      status: "pending",
    } satisfies TimelineWorkSummaryRow;
    const title = buildTimelineRowTitle(row, {
      summaryStyle: "bundle",
      workStyle: "default",
      isActiveLatestBundle: true,
    });

    expect(title.plain).toBe("Exploring 1 file, running 1 command");
    expect(title.segments.some((s) => s.shimmer)).toBe(true);
  });

  it("builds compact exploration intent titles with read de-duping", () => {
    const row = {
      ...commandRow(),
      activityIntents: [
        readIntent("src/app.ts"),
        readIntent("src/app.ts"),
        searchIntent("TODO", "src"),
      ],
    } satisfies TimelineCommandWorkRow;

    const titles = buildTimelineActivityIntentTitles(row);

    expect(titles.map((entry) => entry.title.plain)).toEqual([
      "Read src/app.ts",
      "Searched for TODO in src",
    ]);
    expect(titles[0]?.title.segments[0]?.text).toBe("Read");
    expect(titles[0]?.title.segments[1]?.text).toBe("app.ts");
    expect(
      titles.every((entry) => entry.title.segments.every((s) => !s.em)),
    ).toBe(true);
  });

  it("titles a described command with only its description outside approval states", () => {
    const presentation = {
      label: { pending: "Running command", completed: "Ran command" },
      icon: { glyph: "Terminal" },
      title: "pnpm exec turbo run test --filter=@bb/app",
    };
    const describedRow = (
      overrides: Partial<TimelineCommandWorkRow>,
    ): TimelineCommandWorkRow => ({
      ...commandRow(),
      startedAt: 100,
      description: "Run the app tests",
      presentation,
      ...overrides,
    });

    const cases: [Partial<TimelineCommandWorkRow>, string][] = [
      [{}, "Run the app tests (2s)"],
      [
        { status: "pending", completedAt: null, exitCode: null },
        "Run the app tests",
      ],
      [{ status: "error", exitCode: 127 }, "Run the app tests (2s, error)"],
      [
        { status: "interrupted", exitCode: null },
        "Run the app tests (2s, interrupted)",
      ],
      [
        {
          status: "pending",
          approvalStatus: "waiting_for_approval",
          completedAt: null,
          exitCode: null,
        },
        "Waiting for approval to run pnpm exec turbo run test --filter=@bb/app",
      ],
      [
        { status: "interrupted", approvalStatus: "denied", exitCode: null },
        "Permission denied: pnpm exec turbo run test --filter=@bb/app (2s)",
      ],
      [
        { description: null },
        "Ran pnpm exec turbo run test --filter=@bb/app (2s)",
      ],
      [
        { activityIntents: [searchIntent("TODO", "src")] },
        "Searched for TODO in src",
      ],
    ];
    for (const [overrides, expected] of cases) {
      expect(
        buildTimelineRowTitle(describedRow(overrides), DEFAULT_OPTIONS).plain,
      ).toBe(expected);
    }
    expect(
      buildTimelineRowTitle(
        describedRow({ status: "pending", completedAt: null, exitCode: null }),
        DEFAULT_OPTIONS,
      ).segments,
    ).toEqual([
      expect.objectContaining({ text: "Run the app tests", shimmer: true }),
    ]);
  });
});

type QuestionViewRow = Extract<TimelineViewWorkRow, { workKind: "question" }>;

function questionRow(args: {
  lifecycle: QuestionViewRow["lifecycle"];
  questions: QuestionViewRow["questions"];
  answers?: QuestionViewRow["answers"];
}): QuestionViewRow {
  return {
    ...baseRow("question-1"),
    kind: "work",
    workKind: "question",
    status: "pending",
    interactionId: "pi-1",
    lifecycle: args.lifecycle,
    questions: args.questions,
    answers: args.answers ?? null,
    statusReason: null,
  };
}

const branchQuestion = {
  id: "branch",
  prompt: "Which branch should I update?",
  shortLabel: "Branch",
  multiSelect: false,
  allowFreeText: true,
  required: true,
  options: [
    { value: "main", label: "main" },
    { value: "release", label: "release/1.0" },
  ],
};

const testsQuestion = {
  id: "tests",
  prompt: "Should I run the tests?",
  shortLabel: "Tests",
  multiSelect: false,
  allowFreeText: true,
  required: true,
  options: [
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ],
};

describe("buildTimelineRowTitle question rows", () => {
  it("appends the chosen answer for a single answered question", () => {
    const title = buildTimelineRowTitle(
      questionRow({
        lifecycle: "answered",
        questions: [branchQuestion],
        answers: { branch: { selected: ["main"] } },
      }),
      DEFAULT_OPTIONS,
    );

    expect(title.plain).toBe("Answered Which branch should I update? — main");
  });

  it("summarizes the count for multiple questions instead of only the first", () => {
    const pending = buildTimelineRowTitle(
      questionRow({
        lifecycle: "pending",
        questions: [branchQuestion, testsQuestion],
      }),
      DEFAULT_OPTIONS,
    );

    expect(pending.plain).toBe("Waiting for answers to 2 questions");
    expect(pending.plain).not.toContain("Which branch");

    const answered = buildTimelineRowTitle(
      questionRow({
        lifecycle: "answered",
        questions: [branchQuestion, testsQuestion],
        answers: {
          branch: { selected: ["main"] },
          tests: { selected: ["yes"] },
        },
      }),
      DEFAULT_OPTIONS,
    );

    expect(answered.plain).toBe("Answered 2 questions");
  });
});

describe("buildTimelineRowTitle reasoning rows", () => {
  it("uses the latest thinking heading while pending and falls back to Thinking… when empty", () => {
    const pendingWithHeading = buildTimelineRowTitle(
      {
        ...baseRow("reasoning-1"),
        kind: "system",
        systemKind: "operation",
        operationKind: "reasoning",
        title: "Thinking",
        detail: "**Step one**\n\nDetails.\n\n**Step two**\n\nMore details.",
        status: "pending",
        completedAt: null,
      },
      DEFAULT_OPTIONS,
    );
    expect(pendingWithHeading.plain).toBe("Thinking · Step two");
    expect(pendingWithHeading.segments).toMatchObject([
      { text: "Thinking", shimmer: true, truncate: false },
      { text: "·", shimmer: false, truncate: false, accent: "subtle" },
      { text: "Step two", shimmer: false, truncate: true },
    ]);

    const pendingEmpty = buildTimelineRowTitle(
      {
        ...baseRow("reasoning-2"),
        kind: "system",
        systemKind: "operation",
        operationKind: "reasoning",
        title: "Thinking",
        detail: null,
        status: "pending",
        completedAt: null,
      },
      DEFAULT_OPTIONS,
    );
    expect(pendingEmpty.plain).toBe("Thinking…");

    const completed = buildTimelineRowTitle(
      {
        ...baseRow("reasoning-3"),
        kind: "system",
        systemKind: "operation",
        operationKind: "reasoning",
        title: "Thought",
        detail: "**Step two**",
        status: "completed",
        startedAt: 1_000,
        completedAt: 4_000,
      },
      DEFAULT_OPTIONS,
    );
    expect(completed.plain).toBe("Thought (3s)");
  });
});

describe("localized timeline titles", () => {
  function translator(
    overrides: Partial<Record<TimelineTextKey, string>>,
  ): TimelineTextTranslate {
    return (key, params) => {
      const template = overrides[key] ?? EN_TIMELINE_TEXT[key];
      return template.replaceAll(/\{([A-Za-z0-9_]+)\}/g, (match, name) => {
        const value = params?.[name];
        return value === undefined ? match : String(value);
      });
    };
  }

  it("uses the supplied translator for work summary verbs, counts, and joiners", () => {
    const translate = translator({
      "execution.command.completed": "执行了",
      "count.command.other": "{count} 条命令",
    });

    const title = buildTimelineRowTitle(
      workSummaryRow([
        commandRow(),
        { ...commandRow(), id: "command-2", callId: "call-2" },
      ]),
      { ...DEFAULT_OPTIONS, translate },
    );

    expect(title.segments.map((part) => part.text)).toEqual([
      "执行了",
      "2 条命令",
    ]);
    expect(title.plain).toBe("执行了 2 条命令");
  });

  it("uses the supplied translator for execution labels and plain-text decorations", () => {
    const translate = translator({
      "execution.command.completed": "执行了",
      "duration.second": "{count}秒",
      "decoration.parenthesized": "（{text}）",
    });

    const title = buildTimelineRowTitle(commandRow(), {
      ...DEFAULT_OPTIONS,
      translate,
    });

    expect(title.segments[0]?.text).toBe("执行了");
    expect(title.plain).toBe(
      "执行了 pnpm exec turbo run test --filter=@bb/app （2秒）",
    );
  });

  it("uses the supplied translator for compact exploration activity titles", () => {
    const translate = translator({
      "activity.read.completed": "已读取",
      "status.error": "错误",
      "status.decoration.statusOnly": "（{status}）",
    });
    const row = {
      ...commandRow(),
      status: "error",
      activityIntents: [readIntent("src/app.ts")],
    } satisfies TimelineCommandWorkRow;

    const titles = buildTimelineActivityIntentTitles(row, { translate });

    expect(titles[0]?.title.segments[0]?.text).toBe("已读取");
    expect(titles[0]?.title.plain).toContain("（错误）");
  });

  it("uses the supplied translator for status decoration text", () => {
    const translate = translator({
      "status.denied": "已拒绝",
    });

    expect(
      formatTimelineDecorationText(
        {
          kind: "status",
          status: "denied",
          durationMs: null,
          emphasis: false,
        },
        translate,
      ),
    ).toBe("(已拒绝)");
  });

  it("uses the supplied translator for turn labels and duration text", () => {
    const translate = translator({
      "turn.workedFor": "工作了",
      "duration.second": "{count}秒",
      "decoration.parenthesized": "（{text}）",
    });

    const title = buildTimelineRowTitle(
      {
        ...baseRow("turn-1"),
        kind: "turn",
        turnId: "turn-1",
        status: "completed",
        summaryCount: 1,
        children: null,
        completedAt: 4_000,
      },
      { ...DEFAULT_OPTIONS, translate },
    );

    expect(title.segments[0]?.text).toBe("工作了");
    expect(title.plain).toBe("工作了 （4秒）");
  });

  it("uses the supplied translator for thread provisioning titles across statuses", () => {
    const translate = translator({
      "provisioning.pending": "正在准备会话环境",
      "provisioning.completed": "已准备会话环境",
      "provisioning.error": "准备会话环境失败",
      "provisioning.interrupted": "准备会话环境已中断",
      "status.error": "错误",
      "status.decoration.statusOnly": "（{status}）",
    });

    const provisioningRow = (status: TimelineRowStatus): TimelineSystemRow => ({
      ...baseRow(`prov-${status}`),
      kind: "system",
      systemKind: "operation",
      operationKind: "thread-provisioning",
      title: "Provisioned thread",
      detail: null,
      status,
      completedAt: status === "pending" ? null : 2_000,
    });

    expect(
      buildTimelineRowTitle(provisioningRow("pending"), {
        ...DEFAULT_OPTIONS,
        translate,
      }).plain,
    ).toBe("正在准备会话环境");
    expect(
      buildTimelineRowTitle(provisioningRow("completed"), {
        ...DEFAULT_OPTIONS,
        translate,
      }).plain,
    ).toBe("已准备会话环境");
    expect(
      buildTimelineRowTitle(provisioningRow("error"), {
        ...DEFAULT_OPTIONS,
        translate,
      }).plain,
    ).toBe("准备会话环境失败 （错误）");
    expect(
      buildTimelineRowTitle(provisioningRow("interrupted"), {
        ...DEFAULT_OPTIONS,
        translate,
      }).plain,
    ).toBe("准备会话环境已中断");
  });

  it("translates known provisioning transcript lines and preserves raw output", () => {
    const translate = translator({
      "duration.millisecond": "{count}毫秒",
      "duration.minute": "{count}分钟",
      "duration.second": "{count}秒",
      "provisioning.completed": "已准备会话环境",
      "provisioning.provider.projectCheckout": "项目检出目录",
      "provisioning.step.createdWorktree": "已创建工作树",
      "provisioning.step.fetchedBranch": "已拉取 {branch}",
      "provisioning.step.preparingProvider": "正在准备{name}…",
      "provisioning.step.runningScript": "正在运行 {script}",
      "provisioning.step.scriptFinished": "{script} 已完成",
      "provisioning.step.usingBranch": "使用分支：{branch}",
      "provisioning.step.usingFolder": "使用文件夹：{path}",
      "provisioning.withDuration": "{text}（{duration}）",
    });

    const raw = [
      "Preparing Project checkout...",
      "Using folder: /home/mason/code/roka",
      "Using branch: main (013285d)",
      "Fetched main (1m 5s)",
      "frontend: Created worktree (450ms)",
      "Running .bb-env-setup.sh",
      ".bb-env-setup.sh finished (2s)",
      "npm ERR! raw hook output",
      "Provisioned thread (8.7s)",
    ].join("\n");

    expect(formatTimelineProvisioningDetail(raw, translate)).toBe(
      [
        "正在准备项目检出目录…",
        "使用文件夹：/home/mason/code/roka",
        "使用分支：main (013285d)",
        "已拉取 main（1分钟 5秒）",
        "frontend: 已创建工作树（450毫秒）",
        "正在运行 .bb-env-setup.sh",
        ".bb-env-setup.sh 已完成（2秒）",
        "npm ERR! raw hook output",
        "已准备会话环境（8.7秒）",
      ].join("\n"),
    );

    expect(formatTimelineProvisioningDetail(raw)).toBe(
      [
        "Preparing Project checkout…",
        "Using folder: /home/mason/code/roka",
        "Using branch: main (013285d)",
        "Fetched main (1m 5s)",
        "frontend: Created worktree (450ms)",
        "Running .bb-env-setup.sh",
        ".bb-env-setup.sh finished (2s)",
        "npm ERR! raw hook output",
        "Provisioned thread (8.7s)",
      ].join("\n"),
    );
  });

  it("translates presented work row labels, badges, form labels, and preserves custom third-party labels", () => {
    const translate = translator({
      "execution.tool.completed": "已调用工具",
      "presentation.badge.outsideSandbox": "沙箱外执行",
      "presentation.readFile": "已读取文件",
      "presentation.runningTool": "正在调用工具",
      "presentation.tpl.provided": "已提供 {names}",
      "presentation.tpl.ranTool": "已运行 {tool}",
      "presentation.tpl.waitingForSignIn": "等待登录 {name}",
      "decoration.parenthesized": "（{text}）",
    });

    const readTitle = buildTimelineRowTitle(
      {
        ...baseRow("read-1"),
        kind: "work",
        workKind: "file-read",
        callId: "c1",
        status: "completed",
        path: "src/index.ts",
        cmd: null,
        completedAt: null,
        presentation: {
          label: { pending: "Reading file", completed: "Read file" },
          icon: { glyph: "FileText" },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(readTitle.plain).toBe("已读取文件 src/index.ts");

    const toolTitle = buildTimelineRowTitle(
      {
        ...baseRow("tool-1"),
        kind: "work",
        workKind: "tool",
        callId: "c2",
        status: "completed",
        toolName: "update_steps",
        toolArgs: {},
        output: "",
        approvalStatus: null,
        completedAt: null,
        presentation: {
          label: { pending: "Running tool", completed: "Ran tool" },
          icon: { glyph: "Toolbox" },
          title: "update_steps",
          badge: {
            glyph: "SquareUnlock02",
            label: "Outside of sandbox",
            hint: "Outside of sandbox",
            tone: "destructive",
          },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(toolTitle.plain).toBe("已调用工具 update_steps （沙箱外执行）");
    expect(toolTitle.decorations[0]).toMatchObject({
      kind: "badge",
      label: "沙箱外执行",
      hint: "沙箱外执行",
    });

    const dynamicToolTitle = buildTimelineRowTitle(
      {
        ...baseRow("tool-2"),
        kind: "work",
        workKind: "tool",
        callId: "c3",
        status: "completed",
        toolName: "custom_tool",
        toolArgs: {},
        output: "",
        approvalStatus: null,
        completedAt: null,
        presentation: {
          label: {
            pending: "Running custom_tool",
            completed: "Ran custom_tool",
          },
          icon: { glyph: "Toolbox" },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(dynamicToolTitle.plain).toBe("已运行 custom_tool");

    const thirdPartyTitle = buildTimelineRowTitle(
      {
        ...baseRow("ext-1"),
        kind: "work",
        workKind: "extension",
        callId: "c4",
        extensionKind: "echo/receipt",
        payload: {},
        status: "completed",
        completedAt: null,
        presentation: {
          label: { pending: "Writing receipt", completed: "Wrote receipt" },
          icon: { glyph: "Puzzle" },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(thirdPartyTitle.plain).toBe("Wrote receipt");

    const formPending = buildTimelineRowTitle(
      {
        ...baseRow("form-1"),
        kind: "work",
        workKind: "form",
        interactionId: "int-1",
        status: "pending",
        lifecycle: "pending",
        pluginId: "mcp-gateway",
        rendererId: "sign-in",
        title: "GitHub sign-in",
        statusReason: null,
        payload: {},
        presentation: {
          label: {
            pending: "Waiting for a sign-in to GitHub",
            completed: "Signed in to GitHub",
          },
          icon: { glyph: "Lock" },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(formPending.plain).toBe("等待登录 GitHub");

    const formSubmitted = buildTimelineRowTitle(
      {
        ...baseRow("form-2"),
        kind: "work",
        workKind: "form",
        interactionId: "int-2",
        status: "completed",
        lifecycle: "submitted",
        pluginId: "secrets",
        rendererId: "secret-request",
        title: "API_KEY",
        statusReason: null,
        payload: {},
        presentation: {
          label: {
            pending: "Requesting API_KEY",
            completed: "Requested API_KEY",
          },
          title: "Provided API_KEY",
          icon: { glyph: "Lock" },
        },
      },
      { ...DEFAULT_OPTIONS, translate },
    );
    expect(formSubmitted.plain).toBe("已提供 API_KEY");
  });

  it("translates system operation, error, reconnect, and warning titles", () => {
    const translate = translator({
      "system.compaction.pending": "正在压缩上下文",
      "system.compaction.completed": "已压缩上下文",
      "system.contextClear.completed": "已清空上下文",
      "system.interrupted.manual": "已手动停止",
      "system.error.rateLimit": "已达到提供方速率限制",
      "system.reconnect.progress": "正在重新连接… {attempt}/{total}",
      "system.warning.modelFallback": "模型回退：{from} → {to}",
      "status.error": "错误",
      "status.decoration.statusOnly": "（{status}）",
    });

    const compactionPending: TimelineSystemRow = {
      ...baseRow("sys-1"),
      kind: "system",
      systemKind: "operation",
      operationKind: "compaction",
      title: "Compacting context",
      detail: null,
      status: "pending",
      completedAt: null,
    };
    expect(
      buildTimelineRowTitle(compactionPending, {
        ...DEFAULT_OPTIONS,
        translate,
      }).plain,
    ).toBe("正在压缩上下文…");

    const contextCleared: TimelineSystemRow = {
      ...baseRow("sys-2"),
      kind: "system",
      systemKind: "operation",
      operationKind: "context-clear",
      title: "Context cleared",
      detail: null,
      status: "completed",
      completedAt: 2_000,
    };
    expect(
      buildTimelineRowTitle(contextCleared, { ...DEFAULT_OPTIONS, translate })
        .plain,
    ).toBe("已清空上下文");

    const interrupted: TimelineSystemRow = {
      ...baseRow("sys-3"),
      kind: "system",
      systemKind: "operation",
      operationKind: "thread-interrupted",
      title: "Stopped manually",
      detail: null,
      status: "interrupted",
      completedAt: 2_000,
    };
    expect(
      buildTimelineRowTitle(interrupted, { ...DEFAULT_OPTIONS, translate })
        .plain,
    ).toBe("已手动停止");

    const rateLimitError: TimelineSystemRow = {
      ...baseRow("sys-4"),
      kind: "system",
      systemKind: "error",
      title: "Provider rate limit reached",
      detail: null,
      status: "error",
    };
    expect(
      buildTimelineRowTitle(rateLimitError, { ...DEFAULT_OPTIONS, translate })
        .plain,
    ).toBe("已达到提供方速率限制 （错误）");

    const reconnect: TimelineSystemRow = {
      ...baseRow("sys-5"),
      kind: "system",
      systemKind: "reconnect",
      title: "Reconnecting... 2/5",
      detail: null,
      status: null,
    };
    expect(
      buildTimelineRowTitle(reconnect, { ...DEFAULT_OPTIONS, translate }).plain,
    ).toBe("正在重新连接… 2/5");

    const fallback: TimelineSystemRow = {
      ...baseRow("sys-6"),
      kind: "system",
      systemKind: "operation",
      operationKind: "warning",
      title: "Model fallback: gpt-5 → gpt-4",
      detail: null,
      status: "completed",
      completedAt: 2_000,
    };
    expect(
      buildTimelineRowTitle(fallback, { ...DEFAULT_OPTIONS, translate }).plain,
    ).toBe("模型回退：gpt-5 → gpt-4");
  });
});
