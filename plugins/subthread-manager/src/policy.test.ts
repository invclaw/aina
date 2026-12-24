import { describe, expect, it } from "vitest";
import {
  MAX_BATCH_SUMMARY_CHARS,
  MAX_CHILD_EXCERPT_CHARS,
  type PolicyConfig,
  type TrackedBatch,
  type TrackedChild,
} from "./contracts.js";
import {
  buildChildPromptWithGuardrails,
  buildDelegationInstructions,
  DEFAULT_GLOBAL_POLICY,
  DEFAULT_POLICY_CONFIG,
  formatBatchSummary,
  pickAlternateProvider,
  resolvePolicy,
  resolveRoleDefaults,
  truncateExcerpt,
} from "./policy.js";

describe("policy resolution", () => {
  const config: PolicyConfig = {
    global: { ...DEFAULT_GLOBAL_POLICY, mode: "ask", maxConcurrentChildren: 3 },
    projectOverrides: [
      {
        projectId: "proj_a",
        override: { mode: "auto", maxConcurrentChildren: 4 },
      },
    ],
    threadOverrides: [
      {
        threadId: "thr_root",
        override: { maxConcurrentChildren: 2, maxTotalChildren: 5 },
      },
      {
        threadId: "thr_child",
        override: { mode: "off" },
      },
    ],
  };

  it("falls back to global policy when no override matches", () => {
    const resolved = resolvePolicy({
      config: DEFAULT_POLICY_CONFIG,
      projectId: "proj_other",
      threadId: "thr_other",
    });
    expect(resolved.source).toBe("global");
    expect(resolved.policy).toEqual(DEFAULT_GLOBAL_POLICY);
    expect(resolved.threadOverride).toBeNull();
  });

  it("cascades project override over global and root/thread overrides over project", () => {
    const projectResolved = resolvePolicy({
      config,
      projectId: "proj_a",
      threadId: "thr_plain",
    });
    expect(projectResolved.source).toBe("project");
    expect(projectResolved.policy.mode).toBe("auto");
    expect(projectResolved.policy.maxConcurrentChildren).toBe(4);

    const rootResolved = resolvePolicy({
      config,
      projectId: "proj_a",
      threadId: "thr_root",
      rootThreadId: "thr_root",
    });
    expect(rootResolved.source).toBe("thread");
    expect(rootResolved.policy.mode).toBe("auto");
    expect(rootResolved.policy.maxConcurrentChildren).toBe(2);
    expect(rootResolved.policy.maxTotalChildren).toBe(5);

    const childResolved = resolvePolicy({
      config,
      projectId: "proj_a",
      threadId: "thr_child",
      rootThreadId: "thr_root",
    });
    expect(childResolved.source).toBe("thread");
    expect(childResolved.policy.mode).toBe("off");
    expect(childResolved.policy.maxConcurrentChildren).toBe(2);
  });
});

describe("role presets and provider routing", () => {
  it("applies read-only shared env to research/review and worktree to implement", () => {
    expect(resolveRoleDefaults("research", DEFAULT_GLOBAL_POLICY)).toEqual({
      environmentStrategy: "share-parent",
      readOnly: true,
      preferDifferentProvider: false,
    });
    expect(resolveRoleDefaults("implement", DEFAULT_GLOBAL_POLICY)).toEqual({
      environmentStrategy: "worktree",
      readOnly: false,
      preferDifferentProvider: false,
    });
    expect(resolveRoleDefaults("review", DEFAULT_GLOBAL_POLICY)).toEqual({
      environmentStrategy: "share-parent",
      readOnly: true,
      preferDifferentProvider: true,
    });
    expect(
      resolveRoleDefaults("review", {
        ...DEFAULT_GLOBAL_POLICY,
        preferDifferentReviewProvider: false,
      }).preferDifferentProvider,
    ).toBe(false);
  });

  it("picks an alternate enabled provider deterministically and returns null when none exists", () => {
    expect(
      pickAlternateProvider(
        [{ id: "provider-codex" }, { id: "provider-claude-code" }],
        "provider-claude-code",
      ),
    ).toBe("provider-codex");
    expect(
      pickAlternateProvider(
        [{ id: "provider-claude-code" }],
        "provider-claude-code",
      ),
    ).toBeNull();
  });
});

describe("instructions, guardrails, and bounded summaries", () => {
  it("returns null when mode is off and anti-recursion text at maxDepth", () => {
    expect(
      buildDelegationInstructions({
        policy: { ...DEFAULT_GLOBAL_POLICY, mode: "off" },
        depth: 0,
        activeCount: 0,
        totalCount: 0,
      }),
    ).toBeNull();

    const capped = buildDelegationInstructions({
      policy: { ...DEFAULT_GLOBAL_POLICY, mode: "auto", maxDepth: 1 },
      depth: 1,
      activeCount: 1,
      totalCount: 1,
    });
    expect(capped).toContain("maximum delegation depth (1/1)");
    expect(capped).toContain("Do not spawn further child threads");
  });

  it("appends read-only and recursion constraints to child prompts", () => {
    const prompt = buildChildPromptWithGuardrails({
      prompt: "Inspect auth middleware.",
      role: "review",
      readOnly: true,
      childDepth: 1,
      maxDepth: 1,
    });
    expect(prompt).toContain("Inspect auth middleware.");
    expect(prompt).toContain("work read-only");
    expect(prompt).toContain("do not spawn further child threads");
  });

  it("caps individual excerpts and overall batch summaries cleanly", () => {
    const huge = "x".repeat(MAX_CHILD_EXCERPT_CHARS + 500);
    const clipped = truncateExcerpt(huge);
    expect(clipped.truncated).toBe(true);
    expect(clipped.excerpt?.length).toBeLessThanOrEqual(
      MAX_CHILD_EXCERPT_CHARS,
    );

    const batch: TrackedBatch = {
      id: "stb_1",
      parentThreadId: "thr_root",
      rootThreadId: "thr_root",
      projectId: "proj_1",
      summary: "Parallel audit",
      aggregation: "batch",
      childThreadIds: ["thr_c1", "thr_c2"],
      createdAt: 1000,
      completedAt: null,
      summaryDelivered: false,
    };
    const makeChild = (id: string, excerpt: string): TrackedChild => ({
      threadId: id,
      parentThreadId: "thr_root",
      rootThreadId: "thr_root",
      projectId: "proj_1",
      depth: 1,
      title: `Audit ${id}`,
      role: "research",
      environmentStrategy: "share-parent",
      providerId: "provider-codex",
      model: null,
      batchId: "stb_1",
      managedByPlugin: true,
      status: "completed",
      createdAt: 1000,
      settledAt: 2000,
      outputExcerpt: excerpt,
      outputTruncated: true,
      error: null,
    });
    const summary = formatBatchSummary({
      batch,
      children: [
        makeChild("thr_c1", "a".repeat(7_000)),
        makeChild("thr_c2", "b".repeat(7_000)),
      ],
    });
    expect(summary).toContain("@thread:thr_c1");
    expect(summary.length).toBeLessThanOrEqual(MAX_BATCH_SUMMARY_CHARS);
  });
});
