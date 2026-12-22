import { it, expect, vi } from "vitest";
import { workBuddyDialect as dialect } from "./index.js";
import type { AcpToolCallUpdateEvent } from "@get-bb/plugin-sdk/provider-bridge/acp";
const toolCall = (
  fields: Partial<AcpToolCallUpdateEvent>,
): AcpToolCallUpdateEvent => ({
  sessionUpdate: "tool_call",
  toolCallId: "call-1",
  ...fields,
});
it("reads per-model reasoning efforts from session/new availableModels _meta", () => {
  const support = dialect.modelSupportFromSessionModels?.({
    availableModels: [
      {
        modelId: "hy3-preview-ioa",
        _meta: {
          supportsReasoning: true,
          effortOptions: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
            { value: "high", name: "High" },
            { value: "xhigh", name: "X-High" },
          ],
        },
      },
      {
        modelId: "custom-local:hy4",
        _meta: {
          supportsReasoning: true,
          effortOptions: [{ value: "max", name: "Max" }],
        },
      },
      {
        modelId: "fast-no-thinking",
        _meta: { supportsReasoning: false },
      },
    ],
  });

  expect(support?.get("hy3-preview-ioa")).toEqual({
    reasoningDiscovery: "known",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [
      { reasoningEffort: "low", label: "Low", description: "Low" },
      { reasoningEffort: "medium", label: "Medium", description: "Medium" },
      { reasoningEffort: "high", label: "High", description: "High" },
      { reasoningEffort: "xhigh", label: "X-High", description: "X-High" },
    ],
    supportedServiceTiers: [],
  });
  expect(support?.get("custom-local:hy4")).toEqual({
    reasoningDiscovery: "known",
    defaultReasoningEffort: "max",
    supportedReasoningEfforts: [
      { reasoningEffort: "max", label: "Max", description: "Max" },
    ],
    supportedServiceTiers: [],
  });
  expect(support?.get("fast-no-thinking")).toEqual({
    reasoningDiscovery: "known",
    defaultReasoningEffort: "medium",
    supportedReasoningEfforts: [],
    supportedServiceTiers: [],
  });
});

it("extracts actionable error text from codebuddy.ai/errorMessage on refusal", () => {
  expect(
    dialect.promptResultError?.({
      stopReason: "refusal",
      _meta: {
        "codebuddy.ai/errorMessage": JSON.stringify({
          code: -32000,
          message: "Authentication required",
          data: {
            details:
              "Authentication required. Please use /login command to sign in to your account",
            category: "auth",
          },
        }),
      },
    }),
  ).toBe(
    "Authentication required. Please use /login command to sign in to your account",
  );
  expect(
    dialect.promptResultError?.({
      stopReason: "refusal",
      _meta: {
        "codebuddy.ai/errorMessage": "Upstream quota exceeded",
      },
    }),
  ).toBe("Upstream quota exceeded");
  expect(
    dialect.promptResultError?.({ stopReason: "end_turn" }),
  ).toBeUndefined();
});

it("maps codebuddy.ai/toolName metadata to ACP tool identities", () => {
  expect(
    dialect.toolIdentity?.(
      toolCall({ _meta: { "codebuddy.ai/toolName": "Bash" } }),
    ),
  ).toEqual({ name: "Bash", kind: "execute" });
  expect(
    dialect.toolIdentity?.(
      toolCall({ _meta: { "codebuddy.ai/toolName": "WebSearch" } }),
    ),
  ).toEqual({ name: "WebSearch", kind: "search" });
  expect(
    dialect.toolIdentity?.(
      toolCall({ _meta: { "codebuddy.ai/toolName": "CustomMcpTool" } }),
    ),
  ).toEqual({ name: "CustomMcpTool" });
  expect(dialect.toolIdentity?.(toolCall({}))).toBeUndefined();
});

it("classifies subagent delegations, AskUserQuestion, and WebSearch calls", () => {
  expect(
    dialect.classifyToolCall?.(
      toolCall({
        toolCallId: "sub-1",
        kind: "other",
        title: "@researcher",
        _meta: {
          "codebuddy.ai/toolName": "Agent",
          "codebuddy.ai/isSubagent": true,
          "codebuddy.ai/subagentType": "Explore",
          "codebuddy.ai/memberName": "researcher",
          "codebuddy.ai/description": "Inspect provider hooks",
          "codebuddy.ai/isBackground": true,
        },
      }),
    ),
  ).toEqual({
    item: {
      type: "delegation",
      childRef: "sub-1",
      label: "Inspect provider hooks",
      background: true,
    },
    presentation: {
      icon: { glyph: "UserRound" },
      label: { pending: "Running subagent", completed: "Subagent finished" },
      title: "Inspect provider hooks",
      detail: "@researcher · Explore",
    },
  });

  expect(
    dialect.classifyToolCall?.(
      toolCall({
        _meta: { "codebuddy.ai/toolName": "AskUserQuestion" },
        rawInput: {
          questions: [{ question: "Which target branch should I use?" }],
        },
      }),
    ),
  ).toMatchObject({
    item: { type: "tool", tool: "AskUserQuestion" },
    presentation: {
      icon: { glyph: "MessageQuestion" },
      title: "Which target branch should I use?",
    },
  });

  expect(
    dialect.classifyToolCall?.(
      toolCall({
        kind: "fetch",
        _meta: { "codebuddy.ai/toolName": "WebSearch" },
        rawInput: { query: "agent client protocol spec" },
      }),
    ),
  ).toMatchObject({
    item: {
      type: "search",
      mode: "content",
      query: "agent client protocol spec",
    },
  });

  expect(
    dialect.classifyToolCall?.(
      toolCall({
        kind: "execute",
        _meta: { "codebuddy.ai/toolName": "Bash" },
        rawInput: { command: "ls" },
      }),
    ),
  ).toBeUndefined();
});
it("steers active turns via session/steer and rejects slash commands", async () => {
  const steering = dialect.steering();
  expect(steering.takes([{ type: "text", text: "focus on tests" }])).toBe(true);
  expect(
    steering.takes([{ type: "image", data: "abc", mimeType: "image/png" }]),
  ).toBe(true);
  expect(steering.takes([{ type: "text", text: "  /compact" }])).toBe(false);
  expect(steering.takes([{ type: "text", text: "   " }])).toBe(false);

  const request = vi.fn();
  const agent = {
    sessionId: "sess-1",
    request,
  };
  const prompt = [{ type: "text", text: "switch to vitest" }];

  request.mockResolvedValueOnce({ steered: true, ownerRequestId: "req-1" });
  await expect(
    steering.send(agent, { prompt, accept: () => {} }),
  ).resolves.toBe("injected");
  expect(request).toHaveBeenLastCalledWith(
    "session/steer",
    { sessionId: "sess-1", contentBlocks: prompt },
    expect.anything(),
  );

  request.mockResolvedValueOnce({ steered: false, reason: "idle" });
  await expect(
    steering.send(agent, { prompt, accept: () => {} }),
  ).resolves.toBe("promptRequired");

  request.mockResolvedValueOnce({ steered: false, reason: "stale" });
  await expect(
    steering.send(agent, { prompt, accept: () => {} }),
  ).resolves.toBe("promptRequired");

  request.mockResolvedValueOnce({ steered: false });
  await expect(
    steering.send(agent, { prompt, accept: () => {} }),
  ).resolves.toBe("refused");

  request.mockRejectedValueOnce(new Error("Method not found"));
  await expect(
    steering.send(agent, { prompt, accept: () => {} }),
  ).resolves.toBe("refused");
});
it("reports skipped compression and lets the bridge handle ordinary completions", () => {
  expect(
    dialect.compactionOutcome({
      _meta: { compact: { status: "skipped", message: "Already compact" } },
    }),
  ).toEqual({ status: "skipped", detail: "Already compact" });
  expect(dialect.compactionOutcome({ stopReason: "end_turn" })).toBeUndefined();
});
it("does not request a second native question tool when the plugin has injected one", () => {
  expect(
    dialect.clientCapabilitiesMeta({ hasInjectedUserQuestion: true }),
  ).toEqual({ "codebuddy.ai": { terminalOutput: true } });
});

it("reports compact failures instead of showing success", () => {
  expect(
    dialect.compactionOutcome({
      _meta: { compact: { status: "failed", message: "Too large" } },
    }),
  ).toEqual({ status: "failed", error: "Too large" });
});

it.each([
  [0, "completed"],
  [2, "failed"],
] as const)("converts terminal exit %i to %s", (exitCode, status) => {
  expect(
    dialect.backgroundTaskEvent({
      sessionUpdate: "terminal_update",
      terminalId: "t",
      exitStatus: { exitCode },
    }),
  ).toMatchObject({ familyId: "t", kind: "completed", taskStatus: status });
});

it.each(["interruption_request", "session_info_update"])(
  "handles multiple questions from %s",
  (sessionUpdate) => {
    const request = {
      interruptionId: "ir-task",
      toolName: "AskUserQuestion",
      toolInput: {
        questions: [
          { question: "Database?", options: ["SQLite", "Postgres"] },
          { question: "Name?" },
        ],
      },
    };
    const match = dialect.interruptionQuestion.fromSessionUpdate?.(
      sessionUpdate === "interruption_request"
        ? { sessionUpdate, ...request }
        : {
            sessionUpdate,
            _meta: { "codebuddy.ai/interruptionRequest": request },
          },
    );
    if (match?.kind !== "question") throw new Error("Expected a question");
    expect(match.plan.toolCallId).toBe("task");
    expect(
      match.plan.mapResolution({
        kind: "user_answer",
        answers: {
          q_0: { selected: ["SQLite"] },
          q_1: { selected: [], freeText: "staging" },
        },
      }),
    ).toEqual({
      kind: "answered",
      answers: { "Database?": "SQLite", "Name?": "staging" },
    });
  },
);

it.each([
  ["cancelled", "stopped"],
  ["already_exited", "already_exited"],
  ["not_found", "not_found"],
  ["cancel_failed", "failed"],
])("maps a %s stop response to %s", async (outcome, expected) => {
  const result = await dialect.stopBackgroundTask(
    {
      sessionId: "session-1",
      async request(method, params, schema) {
        expect(method).toBe("_codebuddy.ai/session/cancelBackgroundTask");
        expect(params).toEqual({
          sessionId: "session-1",
          terminalId: "terminal-1",
        });
        return schema.parse({ outcome, terminalId: "terminal-1" });
      },
    },
    "terminal-1",
  );
  expect(result.outcome).toBe(expected);
});
