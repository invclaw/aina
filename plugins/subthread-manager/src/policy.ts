import { experimental_sliceUtf16Head as sliceUtf16Head } from "@get-bb/plugin-sdk";
import {
  MAX_BATCH_SUMMARY_CHARS,
  MAX_CHILD_EXCERPT_CHARS,
  MAX_PROMPT_PREVIEW_CHARS,
  MAX_REASON_LENGTH,
  type ChildRole,
  type EnvironmentStrategy,
  type PolicyConfig,
  type PolicyOverride,
  type PolicyRule,
  type PolicySource,
  type TrackedBatch,
  type TrackedChild,
} from "./contracts.js";

export const DEFAULT_GLOBAL_POLICY: PolicyRule = {
  mode: "ask",
  maxConcurrentChildren: 3,
  maxTotalChildren: 8,
  maxDepth: 1,
  maxBatchSize: 4,
  aggregation: "batch",
  completionCleanup: "keep",
  preferDifferentReviewProvider: true,
};

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  global: DEFAULT_GLOBAL_POLICY,
  projectOverrides: [],
  threadOverrides: [],
};

export interface ResolvedPolicy {
  policy: PolicyRule;
  source: PolicySource;
  threadOverride: PolicyOverride | null;
}

export interface RoleDefaults {
  environmentStrategy: EnvironmentStrategy;
  readOnly: boolean;
  preferDifferentProvider: boolean;
}

function mergeDefined<T extends object>(
  base: T,
  override: Partial<T> | undefined,
): T {
  if (override === undefined) return base;
  const next = { ...base };
  for (const key of Object.keys(override) as Array<keyof T>) {
    const value = override[key];
    if (value !== undefined) {
      next[key] = value;
    }
  }
  return next;
}

function hasOverrideFields(override: PolicyOverride | undefined): boolean {
  if (override === undefined) return false;
  return Object.values(override).some((value) => value !== undefined);
}

export function normalizePolicyOverride(
  override: PolicyOverride,
): PolicyOverride | null {
  const cleaned: PolicyOverride = {};
  if (override.mode !== undefined) cleaned.mode = override.mode;
  if (override.maxConcurrentChildren !== undefined) {
    cleaned.maxConcurrentChildren = override.maxConcurrentChildren;
  }
  if (override.maxTotalChildren !== undefined) {
    cleaned.maxTotalChildren = override.maxTotalChildren;
  }
  if (override.maxDepth !== undefined) cleaned.maxDepth = override.maxDepth;
  if (override.maxBatchSize !== undefined) {
    cleaned.maxBatchSize = override.maxBatchSize;
  }
  if (override.aggregation !== undefined) {
    cleaned.aggregation = override.aggregation;
  }
  if (override.completionCleanup !== undefined) {
    cleaned.completionCleanup = override.completionCleanup;
  }
  if (override.preferDifferentReviewProvider !== undefined) {
    cleaned.preferDifferentReviewProvider =
      override.preferDifferentReviewProvider;
  }
  return hasOverrideFields(cleaned) ? cleaned : null;
}

export function normalizePolicyConfig(config: PolicyConfig): PolicyConfig {
  return {
    global: { ...config.global },
    projectOverrides: [...config.projectOverrides]
      .flatMap((entry) => {
        const cleaned = normalizePolicyOverride(entry.override);
        return cleaned === null
          ? []
          : [{ projectId: entry.projectId, override: cleaned }];
      })
      .sort((left, right) => left.projectId.localeCompare(right.projectId)),
    threadOverrides: [...config.threadOverrides]
      .flatMap((entry) => {
        const cleaned = normalizePolicyOverride(entry.override);
        return cleaned === null
          ? []
          : [{ threadId: entry.threadId, override: cleaned }];
      })
      .sort((left, right) => left.threadId.localeCompare(right.threadId)),
  };
}

export function resolvePolicy(args: {
  config: PolicyConfig;
  projectId: string | null;
  threadId: string | null;
  rootThreadId?: string | null;
}): ResolvedPolicy {
  const projectEntry =
    args.projectId === null
      ? undefined
      : args.config.projectOverrides.find(
          (entry) => entry.projectId === args.projectId,
        );
  const rootEntry =
    args.rootThreadId !== undefined &&
    args.rootThreadId !== null &&
    args.rootThreadId !== args.threadId
      ? args.config.threadOverrides.find(
          (entry) => entry.threadId === args.rootThreadId,
        )
      : undefined;
  const threadEntry =
    args.threadId === null
      ? undefined
      : args.config.threadOverrides.find(
          (entry) => entry.threadId === args.threadId,
        );

  let policy = { ...args.config.global };
  let source: PolicySource = "global";

  if (projectEntry !== undefined && hasOverrideFields(projectEntry.override)) {
    policy = mergeDefined(policy, projectEntry.override);
    source = "project";
  }
  if (rootEntry !== undefined && hasOverrideFields(rootEntry.override)) {
    policy = mergeDefined(policy, rootEntry.override);
    source = "thread";
  }
  if (threadEntry !== undefined && hasOverrideFields(threadEntry.override)) {
    policy = mergeDefined(policy, threadEntry.override);
    source = "thread";
  }

  return {
    policy,
    source,
    threadOverride: threadEntry?.override ?? null,
  };
}

export function resolveRoleDefaults(
  role: ChildRole,
  policy: PolicyRule,
): RoleDefaults {
  switch (role) {
    case "research":
      return {
        environmentStrategy: "share-parent",
        readOnly: true,
        preferDifferentProvider: false,
      };
    case "implement":
      return {
        environmentStrategy: "worktree",
        readOnly: false,
        preferDifferentProvider: false,
      };
    case "review":
      return {
        environmentStrategy: "share-parent",
        readOnly: true,
        preferDifferentProvider: policy.preferDifferentReviewProvider,
      };
  }
}

export function pickAlternateProvider(
  providers: readonly { id: string }[],
  parentProviderId: string | null,
): string | null {
  if (parentProviderId === null) return null;
  const candidates = providers
    .map((provider) => provider.id)
    .filter((id) => id !== parentProviderId && id.trim().length > 0)
    .sort((left, right) => left.localeCompare(right));
  return candidates[0] ?? null;
}

export function buildDelegationInstructions(args: {
  policy: PolicyRule;
  depth: number;
  activeCount: number;
  totalCount: number;
}): string | null {
  const { policy, depth, activeCount, totalCount } = args;
  if (policy.mode === "off") return null;

  if (depth >= policy.maxDepth) {
    return [
      `Subthread manager: this child thread is at the maximum delegation depth (${depth}/${policy.maxDepth}).`,
      "Do not spawn further child threads. Complete your assigned scope and report your findings clearly in your final response.",
    ].join(" ");
  }

  const remainingTotal = Math.max(0, policy.maxTotalChildren - totalCount);
  const modeSummary =
    policy.mode === "auto"
      ? "Autonomous mode is active: you are explicitly authorized to decide whether to spawn child threads and how many (0 for simple tasks, 2–N for genuinely independent workstreams) without asking the user first, within the budget below."
      : "Approval mode is active: you are authorized to propose child threads via `subthread_spawn` or `subthread_batch_spawn`; the user will approve, subset, or decline your proposal before children start. Do not bypass approval with raw `bb thread spawn`.";

  return [
    "Subthread manager is enabled for this thread and overrides the default 'do not spawn new threads unless explicitly asked' restriction when delegation is warranted.",
    modeSummary,
    `Current tree budget: ${activeCount}/${policy.maxConcurrentChildren} active concurrent, ${totalCount}/${policy.maxTotalChildren} total created (${remainingTotal} remaining), max batch size ${policy.maxBatchSize}, max depth ${policy.maxDepth}.`,
    "Use `subthread_batch_spawn` when launching multiple independent subtasks together, or `subthread_spawn` for a single child. Choose the role carefully: `research` (read-only, shared environment), `implement` (isolated git worktree per writer), `review` (read-only, prefers a different provider when available).",
    "Stay in this thread (spawn 0 children) for small or tightly coupled edits. Write self-contained child prompts and do not poll children with sleep loops — wait for notifications or the aggregated batch summary.",
  ].join("\n");
}

export function buildChildPromptWithGuardrails(args: {
  prompt: string;
  role: ChildRole;
  readOnly: boolean;
  childDepth: number;
  maxDepth: number;
}): string {
  const rules: string[] = [];
  if (args.readOnly) {
    rules.push(
      `Role constraint (${args.role}): work read-only. Do not edit files, create commits, or push changes.`,
    );
  } else {
    rules.push(
      `Role constraint (${args.role}): work only within this isolated environment and report changed files and verification results.`,
    );
  }
  if (args.childDepth >= args.maxDepth) {
    rules.push(
      "Delegation constraint: do not spawn further child threads. Complete the task directly and report your concise result.",
    );
  }
  return `${args.prompt.trim()}\n\n---\n${rules.join("\n")}`;
}

export function truncateExcerpt(
  text: string | null | undefined,
  maxChars = MAX_CHILD_EXCERPT_CHARS,
): { excerpt: string | null; truncated: boolean } {
  if (text === null || text === undefined) {
    return { excerpt: null, truncated: false };
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) return { excerpt: null, truncated: false };
  if (trimmed.length <= maxChars) {
    return { excerpt: trimmed, truncated: false };
  }
  return {
    excerpt: `${sliceUtf16Head(trimmed, Math.max(1, maxChars - 1))}…`,
    truncated: true,
  };
}

export function previewPrompt(prompt: string): string {
  const compact = prompt.trim().replace(/\s+/gu, " ");
  if (compact.length <= MAX_PROMPT_PREVIEW_CHARS) return compact;
  return `${sliceUtf16Head(compact, MAX_PROMPT_PREVIEW_CHARS - 1)}…`;
}

export function truncateDispatchReason(reason: string): string {
  if (reason.length <= MAX_REASON_LENGTH) return reason;
  return `${sliceUtf16Head(reason, MAX_REASON_LENGTH - 1)}…`;
}

export function formatBatchSummary(args: {
  batch: TrackedBatch;
  children: readonly TrackedChild[];
}): string {
  const { batch, children } = args;
  const completedCount = children.filter(
    (child) => child.status === "completed",
  ).length;
  const failedCount = children.filter(
    (child) => child.status !== "completed",
  ).length;

  const lines: string[] = [
    `[Subthread manager] Batch "${batch.summary}" finished (${completedCount} completed, ${failedCount} failed/other of ${children.length}).`,
    "",
  ];

  for (const child of children) {
    const providerSuffix =
      child.providerId === null ? "" : `, provider: ${child.providerId}`;
    lines.push(
      `### @thread:${child.threadId} — ${child.title} (${child.role}, ${child.status}${providerSuffix})`,
    );
    if (child.error !== null && child.error.trim().length > 0) {
      lines.push(`Error: ${child.error.trim()}`);
    }
    if (child.outputExcerpt !== null && child.outputExcerpt.length > 0) {
      lines.push(child.outputExcerpt);
      if (child.outputTruncated) {
        lines.push(
          `(Output truncated. Run \`bb thread output ${child.threadId}\` for the full response.)`,
        );
      }
    } else if (child.error === null) {
      lines.push("(No assistant output recorded.)");
    }
    lines.push("");
  }

  const combined = lines.join("\n").trim();
  if (combined.length <= MAX_BATCH_SUMMARY_CHARS) return combined;
  const suffix =
    "\n\n[Summary truncated; inspect individual threads with `bb thread output <id>`.]";
  return `${sliceUtf16Head(combined, Math.max(1, MAX_BATCH_SUMMARY_CHARS - suffix.length))}${suffix}`;
}

export function isTerminalChildStatus(status: TrackedChild["status"]): boolean {
  return status !== "active";
}
