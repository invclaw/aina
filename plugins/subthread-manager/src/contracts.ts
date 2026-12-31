import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const PLUGIN_ID = "bb--subthread-manager";
export const APPROVAL_RENDERER_ID = "delegation-approval";
export const STATE_CHANGED_CHANNEL = "subthread-manager-changed";

export const MIN_CONCURRENT_CHILDREN = 1;
export const MAX_CONCURRENT_CHILDREN = 20;
export const MIN_TOTAL_CHILDREN = 1;
export const MAX_TOTAL_CHILDREN = 50;
export const MIN_DEPTH = 1;
export const MAX_DEPTH = 3;
export const MIN_BATCH_SIZE = 1;
export const MAX_BATCH_SIZE = 10;

export const MAX_PROJECT_OVERRIDES = 128;
export const MAX_THREAD_OVERRIDES = 256;
export const MAX_TRACKED_CHILDREN = 300;
export const MAX_TRACKED_BATCHES = 80;
export const MAX_APPROVED_IDS = 400;

export const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
export const MAX_REASON_LENGTH = 200;
export const MAX_CHILD_EXCERPT_CHARS = 2_000;
export const MAX_BATCH_SUMMARY_CHARS = 10_000;
export const MAX_PROMPT_PREVIEW_CHARS = 400;

export const delegationModeSchema = z.enum(["off", "ask", "auto"]);
export type DelegationMode = z.infer<typeof delegationModeSchema>;

export const childRoleSchema = z.enum(["research", "implement", "review"]);
export type ChildRole = z.infer<typeof childRoleSchema>;

export const environmentStrategySchema = z.enum(["share-parent", "worktree"]);
export type EnvironmentStrategy = z.infer<typeof environmentStrategySchema>;

export const aggregationModeSchema = z.enum(["batch", "individual"]);
export type AggregationMode = z.infer<typeof aggregationModeSchema>;

export const completionCleanupSchema = z.enum(["keep", "stop", "archive"]);
export type CompletionCleanup = z.infer<typeof completionCleanupSchema>;

export const policyRuleSchema = z
  .object({
    mode: delegationModeSchema,
    maxConcurrentChildren: z
      .number()
      .int()
      .min(MIN_CONCURRENT_CHILDREN)
      .max(MAX_CONCURRENT_CHILDREN),
    maxTotalChildren: z
      .number()
      .int()
      .min(MIN_TOTAL_CHILDREN)
      .max(MAX_TOTAL_CHILDREN),
    maxDepth: z.number().int().min(MIN_DEPTH).max(MAX_DEPTH),
    maxBatchSize: z.number().int().min(MIN_BATCH_SIZE).max(MAX_BATCH_SIZE),
    aggregation: aggregationModeSchema,
    completionCleanup: completionCleanupSchema,
    preferDifferentReviewProvider: z.boolean(),
  })
  .strict();
export type PolicyRule = z.infer<typeof policyRuleSchema>;

export const policyOverrideSchema = policyRuleSchema.partial().strict();
export type PolicyOverride = z.infer<typeof policyOverrideSchema>;

export const projectOverrideEntrySchema = z
  .object({
    projectId: z.string().min(1).max(256),
    override: policyOverrideSchema,
  })
  .strict();
export type ProjectOverrideEntry = z.infer<typeof projectOverrideEntrySchema>;

export const threadOverrideEntrySchema = z
  .object({
    threadId: z.string().min(1).max(256),
    override: policyOverrideSchema,
  })
  .strict();
export type ThreadOverrideEntry = z.infer<typeof threadOverrideEntrySchema>;

export const policyConfigSchema = z
  .object({
    global: policyRuleSchema,
    projectOverrides: z
      .array(projectOverrideEntrySchema)
      .max(MAX_PROJECT_OVERRIDES),
    threadOverrides: z
      .array(threadOverrideEntrySchema)
      .max(MAX_THREAD_OVERRIDES),
  })
  .strict();
export type PolicyConfig = z.infer<typeof policyConfigSchema>;

export const trackedChildStatusSchema = z.enum([
  "active",
  "completed",
  "failed",
  "archived",
  "deleted",
  "cancelled",
]);
export type TrackedChildStatus = z.infer<typeof trackedChildStatusSchema>;

export const trackedChildSchema = z
  .object({
    threadId: z.string().min(1),
    parentThreadId: z.string().min(1),
    rootThreadId: z.string().min(1),
    projectId: z.string().min(1),
    depth: z.number().int().min(1),
    title: z.string(),
    role: childRoleSchema,
    environmentStrategy: environmentStrategySchema,
    providerId: z.string().nullable(),
    model: z.string().nullable(),
    batchId: z.string().nullable(),
    managedByPlugin: z.boolean(),
    status: trackedChildStatusSchema,
    createdAt: z.number().int().nonnegative(),
    settledAt: z.number().int().nonnegative().nullable(),
    outputExcerpt: z.string().nullable(),
    outputTruncated: z.boolean(),
    error: z.string().nullable(),
  })
  .strict();
export type TrackedChild = z.infer<typeof trackedChildSchema>;

export const trackedBatchSchema = z
  .object({
    id: z.string().min(1),
    parentThreadId: z.string().min(1),
    rootThreadId: z.string().min(1),
    projectId: z.string().min(1),
    summary: z.string(),
    aggregation: aggregationModeSchema,
    childThreadIds: z.array(z.string().min(1)),
    createdAt: z.number().int().nonnegative(),
    completedAt: z.number().int().nonnegative().nullable(),
    summaryDelivered: z.boolean(),
  })
  .strict();
export type TrackedBatch = z.infer<typeof trackedBatchSchema>;

export const ledgerStateSchema = z
  .object({
    children: z.array(trackedChildSchema).max(MAX_TRACKED_CHILDREN),
    batches: z.array(trackedBatchSchema).max(MAX_TRACKED_BATCHES),
    approvedThreadIds: z.array(z.string().min(1)).max(MAX_APPROVED_IDS),
  })
  .strict();
export type LedgerState = z.infer<typeof ledgerStateSchema>;

export const approvalTaskPreviewSchema = z
  .object({
    index: z.number().int().min(0),
    title: z.string().min(1),
    role: childRoleSchema,
    environmentStrategy: environmentStrategySchema,
    providerLabel: z.string().nullable(),
    promptPreview: z.string(),
  })
  .strict();
export type ApprovalTaskPreview = z.infer<typeof approvalTaskPreviewSchema>;

export const approvalPayloadSchema = z
  .object({
    parentThreadId: z.string().min(1),
    summary: z.string(),
    aggregation: aggregationModeSchema,
    currentTotal: z.number().int().nonnegative(),
    maxTotal: z.number().int().positive(),
    maxConcurrent: z.number().int().positive(),
    tasks: z.array(approvalTaskPreviewSchema).min(1).max(MAX_BATCH_SIZE),
  })
  .strict();
export type ApprovalPayload = z.infer<typeof approvalPayloadSchema>;

export const approvalResponseSchema = z
  .object({
    decision: z.enum(["approve", "decline"]),
    approvedIndices: z.array(z.number().int().min(0)).optional(),
  })
  .strict();
export type ApprovalResponse = z.infer<typeof approvalResponseSchema>;

export const childTaskSpecSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(32_000),
    role: childRoleSchema.default("research"),
    environmentStrategy: environmentStrategySchema.optional(),
    providerId: z.string().trim().min(1).max(128).optional(),
    model: z.string().trim().min(1).max(256).optional(),
    reasoningLevel: z.string().trim().min(1).max(64).optional(),
    baseBranch: z.string().trim().min(1).max(256).optional(),
  })
  .strict();
export type ChildTaskSpec = z.infer<typeof childTaskSpecSchema>;

export const spawnToolInputSchema = childTaskSpecSchema
  .extend({
    aggregation: aggregationModeSchema.optional(),
  })
  .strict();
export type SpawnToolInput = z.infer<typeof spawnToolInputSchema>;

export const batchSpawnToolInputSchema = z
  .object({
    summary: z.string().trim().min(1).max(300),
    aggregation: aggregationModeSchema.optional(),
    tasks: z.array(childTaskSpecSchema).min(1).max(MAX_BATCH_SIZE),
  })
  .strict();
export type BatchSpawnToolInput = z.infer<typeof batchSpawnToolInputSchema>;

export const statusToolInputSchema = z.object({}).strict();

export const stopToolInputSchema = z
  .object({
    childThreadId: z.string().trim().min(1).max(256).optional(),
    all: z.boolean().optional(),
    archive: z.boolean().optional(),
  })
  .strict();
export type StopToolInput = z.infer<typeof stopToolInputSchema>;

export const policySourceSchema = z.enum(["global", "project", "thread"]);
export type PolicySource = z.infer<typeof policySourceSchema>;

export const projectSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
  })
  .strict();

export const configurationViewSchema = z
  .object({
    config: policyConfigSchema,
    projects: z.array(projectSummarySchema),
  })
  .strict();
export type ConfigurationView = z.infer<typeof configurationViewSchema>;

export const threadOverviewSchema = z
  .object({
    threadId: z.string().min(1),
    rootThreadId: z.string().min(1),
    projectId: z.string().min(1),
    depth: z.number().int().nonnegative(),
    effectivePolicy: policyRuleSchema,
    policySource: policySourceSchema,
    threadOverride: policyOverrideSchema.nullable(),
    activeCount: z.number().int().nonnegative(),
    totalCount: z.number().int().nonnegative(),
    children: z.array(trackedChildSchema),
    batches: z.array(trackedBatchSchema),
  })
  .strict();
export type ThreadOverview = z.infer<typeof threadOverviewSchema>;

export const subthreadManagerRpcContract = defineRpcContract({
  getConfiguration: {
    input: z.null(),
    output: configurationViewSchema,
  },
  setGlobalPolicy: {
    input: policyRuleSchema,
    output: configurationViewSchema,
  },
  setProjectOverride: {
    input: z
      .object({
        projectId: z.string().min(1).max(256),
        override: policyOverrideSchema.nullable(),
      })
      .strict(),
    output: configurationViewSchema,
  },
  getThreadOverview: {
    input: z.object({ threadId: z.string().min(1).max(256) }).strict(),
    output: threadOverviewSchema,
  },
  setThreadOverride: {
    input: z
      .object({
        threadId: z.string().min(1).max(256),
        override: policyOverrideSchema.nullable(),
      })
      .strict(),
    output: threadOverviewSchema,
  },
  stopChild: {
    input: z
      .object({
        parentThreadId: z.string().min(1).max(256),
        childThreadId: z.string().min(1).max(256),
        archive: z.boolean().optional(),
      })
      .strict(),
    output: threadOverviewSchema,
  },
  stopAllChildren: {
    input: z
      .object({
        parentThreadId: z.string().min(1).max(256),
        archive: z.boolean().optional(),
      })
      .strict(),
    output: threadOverviewSchema,
  },
  archiveCompletedChildren: {
    input: z
      .object({
        parentThreadId: z.string().min(1).max(256),
      })
      .strict(),
    output: threadOverviewSchema,
  },
});

export interface ApprovalSubmissionToken {
  approvalNonce: string;
}

export function isApprovalSubmissionToken(
  value: unknown,
): value is ApprovalSubmissionToken {
  return (
    typeof value === "object" &&
    value !== null &&
    "approvalNonce" in value &&
    typeof (value as { approvalNonce?: unknown }).approvalNonce === "string" &&
    (value as { approvalNonce: string }).approvalNonce.length > 0
  );
}
