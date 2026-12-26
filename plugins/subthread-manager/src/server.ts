import { randomUUID } from "node:crypto";
import {
  cliCommand,
  defineCli,
  PluginCliError,
  type BbPluginApi,
  type MessageDispatchHookDecision,
  type PluginAgentToolResult,
} from "@get-bb/plugin-sdk";
import {
  APPROVAL_RENDERER_ID,
  APPROVAL_TIMEOUT_MS,
  approvalResponseSchema,
  batchSpawnToolInputSchema,
  isApprovalSubmissionToken,
  MAX_BATCH_SIZE,
  MAX_CONCURRENT_CHILDREN,
  MAX_DEPTH,
  MAX_TOTAL_CHILDREN,
  MIN_BATCH_SIZE,
  MIN_CONCURRENT_CHILDREN,
  MIN_DEPTH,
  MIN_TOTAL_CHILDREN,
  spawnToolInputSchema,
  STATE_CHANGED_CHANNEL,
  statusToolInputSchema,
  stopToolInputSchema,
  subthreadManagerRpcContract,
  type AggregationMode,
  type ApprovalPayload,
  type ChildTaskSpec,
  type CompletionCleanup,
  type ConfigurationView,
  type DelegationMode,
  type EnvironmentStrategy,
  type PolicyOverride,
  type ThreadOverview,
  type TrackedBatch,
  type TrackedChild,
  type TrackedChildStatus,
} from "./contracts.js";
import {
  buildChildPromptWithGuardrails,
  buildDelegationInstructions,
  formatBatchSummary,
  isTerminalChildStatus,
  pickAlternateProvider,
  previewPrompt,
  resolvePolicy,
  resolveRoleDefaults,
  truncateDispatchReason,
  truncateExcerpt,
} from "./policy.js";
import { createSubthreadStore } from "./store.js";

type ThreadSpawnArgs = Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0];

const SKILL_NAME = "subthread-manager";
const TOOL_SPAWN = "subthread_spawn";
const TOOL_BATCH_SPAWN = "subthread_batch_spawn";
const TOOL_STATUS = "subthread_status";
const TOOL_STOP = "subthread_stop";

const JSON_OPTION = {
  type: "boolean",
  description: "Emit machine-readable JSON",
} as const;

interface AncestryInfo {
  rootThreadId: string;
  depth: number;
  ancestorIds: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function textToolResult(text: string, isError = false): PluginAgentToolResult {
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  };
}

function jsonToolResult(
  payload: unknown,
  isError = false,
): PluginAgentToolResult {
  return textToolResult(JSON.stringify(payload, null, 2), isError);
}

function parseBoundedIntOption(
  raw: string,
  name: string,
  min: number,
  max: number,
): number {
  if (!/^\d+$/u.test(raw)) {
    throw new PluginCliError(
      `${name} must be a whole number between ${min} and ${max}.`,
      { code: "invalid_option" },
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new PluginCliError(
      `${name} must be a whole number between ${min} and ${max}.`,
      { code: "invalid_option" },
    );
  }
  return value;
}

function assertNotAgentPolicyMutation(
  threadId: string | undefined,
  action: string,
): void {
  if (threadId !== undefined) {
    throw new PluginCliError(
      `Cannot run '${action}' from inside an agent thread (${threadId}).`,
      {
        code: "agent_policy_mutation_forbidden",
        hint: "Ask the user to change delegation policy in Settings, the Subthreads panel, or a host terminal.",
      },
    );
  }
}

export default async function subthreadManagerPlugin(
  bb: BbPluginApi,
): Promise<void> {
  const store = await createSubthreadStore(bb);
  const activeApprovalNonces = new Set<string>();
  const inFlightDispatches = new Set<string>();
  const deliveringBatches = new Set<string>();
  let disposed = false;

  bb.onDispose(() => {
    disposed = true;
    activeApprovalNonces.clear();
    inFlightDispatches.clear();
    deliveringBatches.clear();
  });

  function publishChange(threadId?: string): void {
    if (disposed) return;
    bb.realtime.publish(
      STATE_CHANGED_CHANNEL,
      threadId === undefined ? {} : { threadId },
    );
  }

  async function resolveAncestry(
    threadId: string,
    fallbackParentThreadId: string | null = null,
  ): Promise<AncestryInfo> {
    try {
      const response = await bb.sdk.threads.experimental_listAncestors({
        threadIds: [threadId],
      });
      const entry = response.threads.find((item) => item.threadId === threadId);
      if (entry !== undefined) {
        const ancestorIds = entry.ancestorIds;
        const depth = ancestorIds.length;
        const rootThreadId = ancestorIds[ancestorIds.length - 1] ?? threadId;
        store.recordParentLink(threadId, ancestorIds[0] ?? null);
        for (let index = 0; index < ancestorIds.length; index += 1) {
          const ancestor = ancestorIds[index]!;
          const ancestorParent = ancestorIds[index + 1] ?? null;
          store.recordParentLink(ancestor, ancestorParent);
        }
        return { rootThreadId, depth, ancestorIds };
      }
    } catch {}

    if (fallbackParentThreadId !== null) {
      store.recordParentLink(threadId, fallbackParentThreadId);
    }
    const depth = store.getCachedDepth(threadId, fallbackParentThreadId);
    const rootThreadId = store.getCachedRoot(threadId, fallbackParentThreadId);
    return {
      rootThreadId,
      depth,
      ancestorIds:
        fallbackParentThreadId === null ? [] : [fallbackParentThreadId],
    };
  }

  async function readConfigurationView(): Promise<ConfigurationView> {
    let projects: Array<{ id: string; name: string }> = [];
    try {
      const list = await bb.sdk.projects.list();
      projects = list.map((project) => ({
        id: project.id,
        name: project.name,
      }));
    } catch {
      projects = [];
    }
    return {
      config: store.getConfig(),
      projects,
    };
  }

  async function buildThreadOverview(
    threadId: string,
  ): Promise<ThreadOverview> {
    const thread = await bb.sdk.threads.get({ threadId });
    const ancestry = await resolveAncestry(
      thread.id,
      thread.parentThreadId ?? null,
    );
    const resolved = resolvePolicy({
      config: store.getConfig(),
      projectId: thread.projectId,
      threadId: thread.id,
      rootThreadId: ancestry.rootThreadId,
    });
    const children = store.listChildrenForRoot(ancestry.rootThreadId);
    const batches = store.listBatchesForRoot(ancestry.rootThreadId);
    const activeCount = children.filter(
      (child) => !isTerminalChildStatus(child.status),
    ).length;

    return {
      threadId: thread.id,
      rootThreadId: ancestry.rootThreadId,
      projectId: thread.projectId,
      depth: ancestry.depth,
      effectivePolicy: resolved.policy,
      policySource: resolved.source,
      threadOverride: resolved.threadOverride,
      activeCount,
      totalCount: children.length,
      children,
      batches,
    };
  }

  async function resolveChildEnvironment(args: {
    strategy: EnvironmentStrategy;
    parentEnvironmentId: string | null;
    baseBranch?: string;
  }): Promise<ThreadSpawnArgs["environment"]> {
    if (args.strategy === "share-parent") {
      if (args.parentEnvironmentId !== null) {
        return { type: "reuse", environmentId: args.parentEnvironmentId };
      }
      return { type: "project-default" };
    }

    if (args.parentEnvironmentId !== null) {
      try {
        const parentEnvironment = await bb.sdk.environments.get({
          environmentId: args.parentEnvironmentId,
        });
        return {
          type: "host",
          hostId: parentEnvironment.hostId,
          workspace: {
            type: "managed-worktree",
            baseBranch:
              args.baseBranch !== undefined
                ? { kind: "named", name: args.baseBranch }
                : { kind: "default" },
          },
        };
      } catch {}
    }
    return { type: "project-default" };
  }

  async function resolveReviewAlternateProvider(args: {
    parentProviderId: string | null;
    parentEnvironmentId: string | null;
  }): Promise<string | null> {
    try {
      const providers =
        args.parentEnvironmentId !== null
          ? await bb.sdk.providers.list({
              environmentId: args.parentEnvironmentId,
            })
          : await bb.sdk.providers.list();
      return pickAlternateProvider(providers, args.parentProviderId);
    } catch {
      return null;
    }
  }

  async function maybeCleanupCompletedChild(
    child: TrackedChild,
    cleanup: CompletionCleanup,
  ): Promise<void> {
    if (!child.managedByPlugin || child.status !== "completed") return;
    if (cleanup === "keep") return;
    try {
      if (cleanup === "archive") {
        await bb.sdk.threads.archive({ threadId: child.threadId });
      }
      await bb.sdk.threads.stop({ threadId: child.threadId });
    } catch (error) {
      bb.log.warn(
        `Failed to apply completion cleanup (${cleanup}) to child ${child.threadId}: ${errorMessage(error)}`,
      );
    }
  }

  async function maybeDeliverBatchSummary(batchId: string): Promise<void> {
    if (disposed || deliveringBatches.has(batchId)) return;
    const batch = store.getBatch(batchId);
    if (
      batch === undefined ||
      batch.summaryDelivered ||
      batch.aggregation !== "batch"
    ) {
      return;
    }

    const batchChildren = batch.childThreadIds
      .map((childId) => store.getChild(childId))
      .filter((child): child is TrackedChild => child !== undefined);
    if (batchChildren.length !== batch.childThreadIds.length) return;
    if (!batchChildren.every((child) => isTerminalChildStatus(child.status))) {
      return;
    }

    deliveringBatches.add(batchId);
    try {
      for (const child of batchChildren) {
        if (
          child.status === "completed" &&
          child.outputExcerpt === null &&
          child.error === null
        ) {
          try {
            const output = await bb.sdk.threads.output({
              threadId: child.threadId,
            });
            const clipped = truncateExcerpt(output.output);
            if (clipped.excerpt !== null) {
              await store.settleChild({
                threadId: child.threadId,
                status: "completed",
                settledAt: child.settledAt ?? Date.now(),
                outputExcerpt: clipped.excerpt,
                outputTruncated: clipped.truncated,
              });
            }
          } catch {}
        }
      }

      const refreshedChildren = batch.childThreadIds
        .map((childId) => store.getChild(childId))
        .filter((child): child is TrackedChild => child !== undefined);
      const summaryText = formatBatchSummary({
        batch,
        children: refreshedChildren,
      });

      await bb.sdk.threads.send({
        threadId: batch.parentThreadId,
        mode: "auto",
        input: [{ type: "text", text: summaryText, mentions: [] }],
      });
      await store.markBatchDelivered(batch.id, Date.now());
      publishChange(batch.parentThreadId);
    } catch (error) {
      bb.log.warn(
        `Failed to deliver batch summary ${batch.id} to ${batch.parentThreadId}: ${errorMessage(error)}`,
      );
    } finally {
      deliveringBatches.delete(batchId);
    }
  }

  async function reconcileOpenBatches(): Promise<void> {
    const openBatches = store.listOpenBatches();
    if (openBatches.length === 0) return;

    for (const batch of openBatches) {
      if (disposed) return;
      for (const childId of batch.childThreadIds) {
        const tracked = store.getChild(childId);
        if (tracked === undefined || isTerminalChildStatus(tracked.status)) {
          continue;
        }
        try {
          const live = await bb.sdk.threads.get({ threadId: childId });
          if (live.archivedAt !== null && live.archivedAt !== undefined) {
            await store.settleChild({
              threadId: childId,
              status: "archived",
              settledAt: Date.now(),
            });
          } else if (live.status === "idle") {
            let outputText: string | null = null;
            try {
              const out = await bb.sdk.threads.output({ threadId: childId });
              outputText = out.output ?? null;
            } catch {
              outputText = null;
            }
            const clipped = truncateExcerpt(outputText);
            await store.settleChild({
              threadId: childId,
              status: "completed",
              settledAt: Date.now(),
              outputExcerpt: clipped.excerpt,
              outputTruncated: clipped.truncated,
            });
          } else if (live.status === "error") {
            await store.settleChild({
              threadId: childId,
              status: "failed",
              settledAt: Date.now(),
              error: "Thread ended in error state.",
            });
          }
        } catch {
          await store.settleChild({
            threadId: childId,
            status: "deleted",
            settledAt: Date.now(),
            error: "Thread is no longer available.",
          });
        }
      }
      await maybeDeliverBatchSummary(batch.id);
    }
  }

  async function spawnTasksForParent(args: {
    parentThreadId: string;
    projectId: string;
    summary: string;
    requestedAggregation?: AggregationMode;
    tasks: readonly ChildTaskSpec[];
    isBatchCall: boolean;
    signal: AbortSignal;
  }): Promise<PluginAgentToolResult> {
    const parentThread = await bb.sdk.threads.get({
      threadId: args.parentThreadId,
    });
    const ancestry = await resolveAncestry(
      parentThread.id,
      parentThread.parentThreadId ?? null,
    );
    const resolved = resolvePolicy({
      config: store.getConfig(),
      projectId: parentThread.projectId,
      threadId: parentThread.id,
      rootThreadId: ancestry.rootThreadId,
    });
    const policy = resolved.policy;

    if (policy.mode === "off") {
      return jsonToolResult(
        {
          ok: false,
          code: "delegation_disabled",
          message:
            "Autonomous child thread spawning is disabled by Subthread manager policy (mode: off).",
        },
        true,
      );
    }

    if (ancestry.depth >= policy.maxDepth) {
      return jsonToolResult(
        {
          ok: false,
          code: "max_depth_exceeded",
          message: `Maximum delegation depth (${policy.maxDepth}) reached at depth ${ancestry.depth}.`,
        },
        true,
      );
    }

    if (args.tasks.length > policy.maxBatchSize) {
      return jsonToolResult(
        {
          ok: false,
          code: "batch_size_exceeded",
          message: `Requested ${args.tasks.length} child threads, exceeding maxBatchSize (${policy.maxBatchSize}).`,
        },
        true,
      );
    }

    const existingChildren = store.listChildrenForRoot(ancestry.rootThreadId);
    const remainingTotal = policy.maxTotalChildren - existingChildren.length;
    if (remainingTotal <= 0) {
      return jsonToolResult(
        {
          ok: false,
          code: "budget_exhausted",
          message: `Total child thread budget exhausted (${existingChildren.length}/${policy.maxTotalChildren}).`,
        },
        true,
      );
    }
    if (args.tasks.length > remainingTotal) {
      return jsonToolResult(
        {
          ok: false,
          code: "budget_insufficient",
          message: `Requested ${args.tasks.length} child threads, but only ${remainingTotal} remain in the root tree budget (${existingChildren.length}/${policy.maxTotalChildren}).`,
        },
        true,
      );
    }

    const aggregation: AggregationMode =
      args.requestedAggregation ??
      (args.isBatchCall ? policy.aggregation : "individual");
    const childDepth = ancestry.depth + 1;

    const plannedTasks = await Promise.all(
      args.tasks.map(async (task, index) => {
        const roleDefaults = resolveRoleDefaults(task.role, policy);
        const environmentStrategy: EnvironmentStrategy =
          task.environmentStrategy ?? roleDefaults.environmentStrategy;
        let providerId = task.providerId ?? null;
        if (providerId === null && roleDefaults.preferDifferentProvider) {
          providerId = await resolveReviewAlternateProvider({
            parentProviderId: parentThread.providerId,
            parentEnvironmentId: parentThread.environmentId ?? null,
          });
        }
        const environment = await resolveChildEnvironment({
          strategy: environmentStrategy,
          parentEnvironmentId: parentThread.environmentId ?? null,
          baseBranch: task.baseBranch,
        });
        const prompt = buildChildPromptWithGuardrails({
          prompt: task.prompt,
          role: task.role,
          readOnly: roleDefaults.readOnly,
          childDepth,
          maxDepth: policy.maxDepth,
        });
        return {
          index,
          spec: task,
          environmentStrategy,
          environment,
          providerId,
          prompt,
        };
      }),
    );

    let selectedPlans = plannedTasks;

    if (policy.mode === "ask") {
      const payload: ApprovalPayload = {
        parentThreadId: parentThread.id,
        summary: args.summary,
        aggregation,
        currentTotal: existingChildren.length,
        maxTotal: policy.maxTotalChildren,
        maxConcurrent: policy.maxConcurrentChildren,
        tasks: plannedTasks.map((plan) => ({
          index: plan.index,
          title: plan.spec.title,
          role: plan.spec.role,
          environmentStrategy: plan.environmentStrategy,
          providerLabel: plan.providerId ?? parentThread.providerId ?? null,
          promptPreview: previewPrompt(plan.spec.prompt),
        })),
      };

      const interactionResult = await bb.ui.requestInput(
        {
          threadId: parentThread.id,
          rendererId: APPROVAL_RENDERER_ID,
          title: `Approve ${plannedTasks.length} child thread${plannedTasks.length === 1 ? "" : "s"}`,
          payload,
          timeoutMs: APPROVAL_TIMEOUT_MS,
          presentation: {
            label: {
              pending: "Waiting for subthread approval",
              completed: "Reviewed subthread proposal",
            },
            icon: { glyph: "Fork" },
          },
          describeSubmission: (value) => {
            const parsed = approvalResponseSchema.safeParse(value);
            if (!parsed.success) return {};
            if (parsed.data.decision === "decline") {
              return { title: "Declined child thread proposal" };
            }
            const count =
              parsed.data.approvedIndices?.length ?? plannedTasks.length;
            return {
              title: `Approved ${count} of ${plannedTasks.length} child thread${plannedTasks.length === 1 ? "" : "s"}`,
            };
          },
        },
        { signal: args.signal },
      );

      if (interactionResult.outcome === "cancelled") {
        return jsonToolResult({
          ok: false,
          code: "approval_cancelled",
          reason: interactionResult.reason,
          spawned: [],
          message: `Subthread approval was cancelled (${interactionResult.reason}). Continue without spawning child threads.`,
        });
      }

      const parsedApproval = approvalResponseSchema.safeParse(
        interactionResult.value,
      );
      if (
        !parsedApproval.success ||
        parsedApproval.data.decision === "decline"
      ) {
        return jsonToolResult({
          ok: false,
          code: "approval_declined",
          spawned: [],
          message:
            "The user declined the proposed child threads. Proceed in this thread instead.",
        });
      }

      if (parsedApproval.data.approvedIndices !== undefined) {
        const approvedSet = new Set(parsedApproval.data.approvedIndices);
        selectedPlans = plannedTasks.filter((plan) =>
          approvedSet.has(plan.index),
        );
      }

      if (selectedPlans.length === 0) {
        return jsonToolResult({
          ok: false,
          code: "approval_empty",
          spawned: [],
          message:
            "No child threads were selected for approval. Proceed in this thread instead.",
        });
      }
    }

    const batchId =
      args.isBatchCall || aggregation === "batch"
        ? `stb_${randomUUID().slice(0, 12)}`
        : null;
    const parentNotifications =
      batchId !== null && aggregation === "batch" ? "stuck" : "auto";

    const spawned: Array<{
      threadId: string;
      title: string;
      role: ChildTaskSpec["role"];
      environmentStrategy: EnvironmentStrategy;
      providerId: string | null;
      status: string;
    }> = [];
    const failedSpawns: Array<{ title: string; error: string }> = [];

    for (const plan of selectedPlans) {
      const approvalNonce = randomUUID();
      activeApprovalNonces.add(approvalNonce);
      try {
        const spawnArgs: ThreadSpawnArgs = {
          projectId: parentThread.projectId,
          parentThreadId: parentThread.id,
          environment: plan.environment,
          title: plan.spec.title,
          prompt: plan.prompt,
          parentNotifications,
          pluginSubmission: {
            pluginId: bb.pluginId,
            data: { approvalNonce },
          },
          ...(plan.providerId !== null ? { providerId: plan.providerId } : {}),
          ...(plan.spec.model !== undefined ? { model: plan.spec.model } : {}),
          ...(plan.spec.reasoningLevel !== undefined
            ? { reasoningLevel: plan.spec.reasoningLevel }
            : {}),
        };
        const child = await bb.sdk.threads.spawn(spawnArgs);
        const record: TrackedChild = {
          threadId: child.id,
          parentThreadId: parentThread.id,
          rootThreadId: ancestry.rootThreadId,
          projectId: parentThread.projectId,
          depth: childDepth,
          title: plan.spec.title,
          role: plan.spec.role,
          environmentStrategy: plan.environmentStrategy,
          providerId: child.providerId ?? plan.providerId,
          model: plan.spec.model ?? null,
          batchId,
          managedByPlugin: true,
          status: "active",
          createdAt: Date.now(),
          settledAt: null,
          outputExcerpt: null,
          outputTruncated: false,
          error: null,
        };
        await store.recordChild(record);
        spawned.push({
          threadId: child.id,
          title: plan.spec.title,
          role: plan.spec.role,
          environmentStrategy: plan.environmentStrategy,
          providerId: record.providerId,
          status: child.status,
        });
      } catch (error) {
        failedSpawns.push({
          title: plan.spec.title,
          error: errorMessage(error),
        });
      } finally {
        activeApprovalNonces.delete(approvalNonce);
      }
    }

    if (batchId !== null && spawned.length > 0) {
      const batch: TrackedBatch = {
        id: batchId,
        parentThreadId: parentThread.id,
        rootThreadId: ancestry.rootThreadId,
        projectId: parentThread.projectId,
        summary: args.summary,
        aggregation,
        childThreadIds: spawned.map((item) => item.threadId),
        createdAt: Date.now(),
        completedAt: null,
        summaryDelivered: aggregation !== "batch",
      };
      await store.recordBatch(batch);
    }

    publishChange(parentThread.id);
    await bb.experimental_hooks.recheck("message.dispatch");

    return jsonToolResult(
      {
        ok: spawned.length > 0,
        batchId,
        aggregation,
        spawned,
        failed: failedSpawns,
        budget: {
          active: store
            .listChildrenForRoot(ancestry.rootThreadId)
            .filter((child) => !isTerminalChildStatus(child.status)).length,
          maxConcurrent: policy.maxConcurrentChildren,
          total: store.listChildrenForRoot(ancestry.rootThreadId).length,
          maxTotal: policy.maxTotalChildren,
        },
        note:
          aggregation === "batch" && batchId !== null
            ? "Children were started with batch aggregation: do not poll; a single summary will arrive once all children settle."
            : "Children will report back individually when they finish or block. Do not poll with sleep loops.",
      },
      spawned.length === 0,
    );
  }

  async function stopTargetsForParent(args: {
    parentThreadId: string;
    childThreadId?: string;
    all?: boolean;
    archive?: boolean;
  }): Promise<{ stoppedIds: string[]; errors: string[] }> {
    const parentThread = await bb.sdk.threads.get({
      threadId: args.parentThreadId,
    });
    const ancestry = await resolveAncestry(
      parentThread.id,
      parentThread.parentThreadId ?? null,
    );
    const trackedChildren = store.listChildrenForRoot(ancestry.rootThreadId);

    let targets: TrackedChild[];
    if (args.childThreadId !== undefined) {
      const match = trackedChildren.find(
        (child) => child.threadId === args.childThreadId,
      );
      if (match === undefined) {
        throw new PluginCliError(
          `Child thread ${args.childThreadId} does not belong to this parent tree.`,
          { code: "child_not_in_tree" },
        );
      }
      targets = [match];
    } else if (args.all === true) {
      targets = trackedChildren.filter(
        (child) => !isTerminalChildStatus(child.status),
      );
    } else {
      throw new PluginCliError(
        "Specify a childThreadId or pass all: true to stop active child threads.",
        { code: "missing_target" },
      );
    }

    const stoppedIds: string[] = [];
    const errors: string[] = [];

    for (const target of targets) {
      try {
        if (args.archive === true) {
          await bb.sdk.threads.archive({ threadId: target.threadId });
        }
        await bb.sdk.threads.stop({ threadId: target.threadId });
        inFlightDispatches.delete(target.threadId);
        await store.settleChild({
          threadId: target.threadId,
          status: args.archive === true ? "archived" : "cancelled",
          settledAt: Date.now(),
        });
        stoppedIds.push(target.threadId);
        if (target.batchId !== null) {
          await maybeDeliverBatchSummary(target.batchId);
        }
      } catch (error) {
        errors.push(`${target.threadId}: ${errorMessage(error)}`);
      }
    }

    publishChange(parentThread.id);
    await bb.experimental_hooks.recheck("message.dispatch");
    return { stoppedIds, errors };
  }

  bb.agents.registerTool({
    name: TOOL_SPAWN,
    description:
      "Spawn a single child thread under the current thread using Subthread manager policy, role presets (research/implement/review), budgets, and approval controls.",
    presentation: {
      label: {
        pending: "Spawning child thread",
        completed: "Spawned child thread",
      },
      icon: { glyph: "Fork" },
    },
    parameters: spawnToolInputSchema,
    async execute(input, ctx) {
      return spawnTasksForParent({
        parentThreadId: ctx.threadId,
        projectId: ctx.projectId,
        summary: input.title,
        requestedAggregation: input.aggregation,
        tasks: [
          {
            title: input.title,
            prompt: input.prompt,
            role: input.role,
            environmentStrategy: input.environmentStrategy,
            providerId: input.providerId,
            model: input.model,
            reasoningLevel: input.reasoningLevel,
            baseBranch: input.baseBranch,
          },
        ],
        isBatchCall: false,
        signal: ctx.signal,
      });
    },
  });

  bb.agents.registerTool({
    name: TOOL_BATCH_SPAWN,
    description:
      "Propose and spawn multiple independent child threads in one coordinated batch with unified approval (in ask mode), role isolation, concurrency gating, and single-message batch summaries.",
    presentation: {
      label: {
        pending: "Spawning child thread batch",
        completed: "Spawned child thread batch",
      },
      icon: { glyph: "Fork" },
    },
    parameters: batchSpawnToolInputSchema,
    async execute(input, ctx) {
      return spawnTasksForParent({
        parentThreadId: ctx.threadId,
        projectId: ctx.projectId,
        summary: input.summary,
        requestedAggregation: input.aggregation,
        tasks: input.tasks,
        isBatchCall: true,
        signal: ctx.signal,
      });
    },
  });

  bb.agents.registerTool({
    name: TOOL_STATUS,
    description:
      "Inspect this thread's effective Subthread manager policy, remaining delegation budget, tracked child threads, and open batches.",
    presentation: {
      label: {
        pending: "Checking subthread status",
        completed: "Checked subthread status",
      },
      icon: { glyph: "Fork" },
      suppress: true,
    },
    parameters: statusToolInputSchema,
    async execute(_input, ctx) {
      const overview = await buildThreadOverview(ctx.threadId);
      return jsonToolResult({
        mode: overview.effectivePolicy.mode,
        policySource: overview.policySource,
        depth: overview.depth,
        maxDepth: overview.effectivePolicy.maxDepth,
        budget: {
          active: overview.activeCount,
          maxConcurrent: overview.effectivePolicy.maxConcurrentChildren,
          total: overview.totalCount,
          maxTotal: overview.effectivePolicy.maxTotalChildren,
          remaining: Math.max(
            0,
            overview.effectivePolicy.maxTotalChildren - overview.totalCount,
          ),
          maxBatchSize: overview.effectivePolicy.maxBatchSize,
        },
        children: overview.children.map((child) => ({
          threadId: child.threadId,
          title: child.title,
          role: child.role,
          status: child.status,
          environmentStrategy: child.environmentStrategy,
          providerId: child.providerId,
          batchId: child.batchId,
        })),
        openBatches: overview.batches
          .filter((batch) => !batch.summaryDelivered)
          .map((batch) => ({
            id: batch.id,
            summary: batch.summary,
            childCount: batch.childThreadIds.length,
          })),
      });
    },
  });

  bb.agents.registerTool({
    name: TOOL_STOP,
    description:
      "Stop (and optionally archive) one tracked child thread or all active child threads belonging to this thread's subtree.",
    presentation: {
      label: {
        pending: "Stopping child threads",
        completed: "Stopped child threads",
      },
      icon: { glyph: "Fork" },
    },
    parameters: stopToolInputSchema,
    async execute(input, ctx) {
      try {
        const result = await stopTargetsForParent({
          parentThreadId: ctx.threadId,
          childThreadId: input.childThreadId,
          all: input.all,
          archive: input.archive,
        });
        return jsonToolResult(
          { ok: result.errors.length === 0, ...result },
          result.errors.length > 0 && result.stoppedIds.length === 0,
        );
      } catch (error) {
        return jsonToolResult(
          { ok: false, message: errorMessage(error) },
          true,
        );
      }
    },
  });

  bb.agents.configure((context) => {
    const parentThreadId = context.thread.parentThreadId;
    store.recordParentLink(context.thread.id, parentThreadId);
    const depth = store.getCachedDepth(context.thread.id, parentThreadId);
    const rootThreadId = store.getCachedRoot(context.thread.id, parentThreadId);

    const { policy } = resolvePolicy({
      config: store.getConfig(),
      projectId: context.project.id,
      threadId: context.thread.id,
      rootThreadId,
    });

    if (policy.mode === "off") {
      return { tools: [], skills: [] };
    }

    const treeChildren = store.listChildrenForRoot(rootThreadId);
    const activeCount = treeChildren.filter(
      (child) => !isTerminalChildStatus(child.status),
    ).length;

    const instructions = buildDelegationInstructions({
      policy,
      depth,
      activeCount,
      totalCount: treeChildren.length,
    });

    if (depth >= policy.maxDepth) {
      return {
        tools: [],
        skills: [],
        ...(instructions !== null ? { instructions } : {}),
      };
    }

    return {
      tools: [TOOL_SPAWN, TOOL_BATCH_SPAWN, TOOL_STATUS, TOOL_STOP],
      skills: [SKILL_NAME],
      ...(instructions !== null ? { instructions } : {}),
    };
  });

  bb.experimental_hooks.on("message.dispatch", async (context) => {
    if (
      context.attempt === "join-turn" ||
      context.thread.status === "active" ||
      context.thread.status === "starting" ||
      context.initiator === "user" ||
      context.parentThreadId === null
    ) {
      return { action: "proceed" };
    }

    const ancestry = await resolveAncestry(
      context.thread.id,
      context.parentThreadId,
    );
    const { policy } = resolvePolicy({
      config: store.getConfig(),
      projectId: context.project.id,
      threadId: context.thread.id,
      rootThreadId: ancestry.rootThreadId,
    });

    if (policy.mode === "off") {
      return { action: "proceed" };
    }

    if (ancestry.depth > policy.maxDepth) {
      return {
        action: "reject",
        message: `Subthread manager blocked dispatch: depth ${ancestry.depth} exceeds maxDepth (${policy.maxDepth}).`,
      };
    }

    const submission = context.experimental_submission;
    const submissionData =
      submission !== null && submission.pluginId === bb.pluginId
        ? submission.data
        : null;
    const hasValidNonce =
      context.origin === "plugin" &&
      context.originPluginId === bb.pluginId &&
      isApprovalSubmissionToken(submissionData) &&
      activeApprovalNonces.has(submissionData.approvalNonce);

    if (hasValidNonce) {
      activeApprovalNonces.delete(submissionData.approvalNonce);
      await store.markApproved(context.thread.id);
    }

    const alreadyTracked = store.getChild(context.thread.id);
    const isApproved =
      hasValidNonce ||
      store.isApproved(context.thread.id) ||
      alreadyTracked?.managedByPlugin === true;

    if (policy.mode === "ask" && !isApproved) {
      return {
        action: "reject",
        message:
          "Subthread manager requires user approval (mode: ask). Propose child threads through subthread_spawn or subthread_batch_spawn instead of raw CLI spawning.",
      };
    }

    const treeChildren = store.listChildrenForRoot(ancestry.rootThreadId);
    if (
      alreadyTracked === undefined &&
      treeChildren.length >= policy.maxTotalChildren
    ) {
      return {
        action: "reject",
        message: `Subthread manager budget exhausted (${treeChildren.length}/${policy.maxTotalChildren} child threads under parent tree).`,
      };
    }

    const running = await bb.sdk.threads.listRunning();
    const activeIds = new Set<string>(inFlightDispatches);
    for (const item of running) {
      activeIds.add(item.id);
    }
    activeIds.delete(context.thread.id);

    let runningUnderRoot = 0;
    const candidateIds = [...activeIds];
    if (candidateIds.length > 0) {
      const unknownRunningIds: string[] = [];
      for (const candidateId of candidateIds) {
        const tracked = store.getChild(candidateId);
        if (tracked !== undefined) {
          if (tracked.rootThreadId === ancestry.rootThreadId) {
            runningUnderRoot += 1;
          }
        } else if (candidateId !== ancestry.rootThreadId) {
          unknownRunningIds.push(candidateId);
        }
      }
      if (unknownRunningIds.length > 0) {
        try {
          const ancestorLists = await bb.sdk.threads.experimental_listAncestors(
            {
              threadIds: unknownRunningIds.slice(0, 200),
            },
          );
          for (const entry of ancestorLists.threads) {
            if (entry.ancestorIds.includes(ancestry.rootThreadId)) {
              runningUnderRoot += 1;
            }
          }
        } catch {}
      }
    }

    if (runningUnderRoot >= policy.maxConcurrentChildren) {
      return {
        action: "wait",
        reason: truncateDispatchReason(
          `Subthread concurrency limit: ${policy.maxConcurrentChildren} of ${policy.maxConcurrentChildren} active under parent`,
        ),
      } satisfies MessageDispatchHookDecision;
    }

    inFlightDispatches.add(context.thread.id);
    if (alreadyTracked === undefined && !isApproved) {
      await store.recordChild({
        threadId: context.thread.id,
        parentThreadId: context.parentThreadId,
        rootThreadId: ancestry.rootThreadId,
        projectId: context.project.id,
        depth: ancestry.depth,
        title: context.thread.title ?? "Child thread",
        role: "research",
        environmentStrategy: "share-parent",
        providerId: context.requestedExecution.providerId ?? null,
        model: context.requestedExecution.model ?? null,
        batchId: null,
        managedByPlugin: false,
        status: "active",
        createdAt: Date.now(),
        settledAt: null,
        outputExcerpt: null,
        outputTruncated: false,
        error: null,
      });
      publishChange(context.parentThreadId);
    }

    return { action: "proceed" };
  });

  bb.events.on("thread.created", ({ thread }) => {
    store.recordParentLink(thread.id, thread.parentThreadId ?? null);
  });

  bb.events.on("thread.active", ({ thread }) => {
    store.recordParentLink(thread.id, thread.parentThreadId ?? null);
  });

  bb.events.on("experimental_thread.parentChanged", async ({ thread }) => {
    await store.handleParentChanged(thread.id, thread.parentThreadId ?? null);
    publishChange(thread.id);
  });

  bb.events.on("thread.deleted", async ({ thread }) => {
    inFlightDispatches.delete(thread.id);
    const changed = await store.handleThreadDeleted(thread.id);
    if (changed) {
      publishChange(thread.parentThreadId ?? thread.id);
    }
    await bb.experimental_hooks.recheck("message.dispatch");
  });

  bb.events.on("experimental_thread.settled", async (event) => {
    const threadId = event.thread.id;
    inFlightDispatches.delete(threadId);

    const tracked = store.getChild(threadId);
    if (tracked !== undefined) {
      let status: Exclude<TrackedChildStatus, "active">;
      let outputExcerpt: string | null | undefined;
      let outputTruncated: boolean | undefined;
      let error: string | null | undefined;

      switch (event.outcome) {
        case "completed": {
          status = "completed";
          const clipped = truncateExcerpt(event.lastAssistantText);
          outputExcerpt = clipped.excerpt;
          outputTruncated = clipped.truncated;
          error = null;
          break;
        }
        case "failed":
          status = "failed";
          error = event.error ?? "Child thread failed.";
          break;
        case "archived":
          status = "archived";
          break;
        case "deleted":
          status = "deleted";
          break;
        case "cancelled":
          status = "cancelled";
          break;
      }

      const updated = await store.settleChild({
        threadId,
        status,
        settledAt: Date.now(),
        outputExcerpt,
        outputTruncated,
        error,
      });

      if (updated !== null) {
        publishChange(updated.parentThreadId);
        if (updated.batchId !== null) {
          await maybeDeliverBatchSummary(updated.batchId);
        }
        if (updated.status === "completed") {
          const { policy } = resolvePolicy({
            config: store.getConfig(),
            projectId: updated.projectId,
            threadId: updated.parentThreadId,
            rootThreadId: updated.rootThreadId,
          });
          await maybeCleanupCompletedChild(updated, policy.completionCleanup);
        }
      }
    }

    await bb.experimental_hooks.recheck("message.dispatch");
  });

  bb.rpc.register(subthreadManagerRpcContract, {
    getConfiguration: readConfigurationView,

    async setGlobalPolicy(next) {
      await store.setGlobalPolicy(next);
      publishChange();
      await bb.experimental_hooks.recheck("message.dispatch");
      return readConfigurationView();
    },

    async setProjectOverride({ projectId, override }) {
      await store.setProjectOverride(projectId, override);
      publishChange();
      await bb.experimental_hooks.recheck("message.dispatch");
      return readConfigurationView();
    },

    async getThreadOverview({ threadId }) {
      return buildThreadOverview(threadId);
    },

    async setThreadOverride({ threadId, override }) {
      await store.setThreadOverride(threadId, override);
      publishChange(threadId);
      await bb.experimental_hooks.recheck("message.dispatch");
      return buildThreadOverview(threadId);
    },

    async stopChild({ parentThreadId, childThreadId, archive }) {
      await stopTargetsForParent({ parentThreadId, childThreadId, archive });
      return buildThreadOverview(parentThreadId);
    },

    async stopAllChildren({ parentThreadId, archive }) {
      await stopTargetsForParent({ parentThreadId, all: true, archive });
      return buildThreadOverview(parentThreadId);
    },

    async archiveCompletedChildren({ parentThreadId }) {
      const overview = await buildThreadOverview(parentThreadId);
      const completed = overview.children.filter(
        (child) => child.status === "completed",
      );
      for (const child of completed) {
        try {
          await bb.sdk.threads.archive({ threadId: child.threadId });
          await bb.sdk.threads.stop({ threadId: child.threadId });
          await store.settleChild({
            threadId: child.threadId,
            status: "archived",
            settledAt: Date.now(),
          });
        } catch (error) {
          bb.log.warn(
            `Failed to archive completed child ${child.threadId}: ${errorMessage(error)}`,
          );
        }
      }
      publishChange(parentThreadId);
      return buildThreadOverview(parentThreadId);
    },
  });

  bb.cli.register(
    defineCli({
      name: "subthreads",
      summary: "Inspect and configure autonomous child thread delegation",
      description:
        "Manage delegation policies, budgets, role presets, and active child threads.",
      commands: {
        status: cliCommand({
          summary: "Show effective delegation policy and budget status",
          options: {
            thread: {
              type: "string",
              description: "Thread ID to inspect (defaults to current thread)",
            },
            project: {
              type: "string",
              description: "Project ID to inspect when no thread is specified",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const targetThreadId = input.options.thread ?? ctx.threadId;
            if (targetThreadId !== undefined) {
              const overview = await buildThreadOverview(targetThreadId);
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(overview)
                  : [
                      `Thread: ${overview.threadId} (root: ${overview.rootThreadId}, depth: ${overview.depth}/${overview.effectivePolicy.maxDepth})`,
                      `Mode: ${overview.effectivePolicy.mode} (source: ${overview.policySource})`,
                      `Budget: ${overview.activeCount}/${overview.effectivePolicy.maxConcurrentChildren} active, ${overview.totalCount}/${overview.effectivePolicy.maxTotalChildren} total, max batch ${overview.effectivePolicy.maxBatchSize}`,
                      `Aggregation: ${overview.effectivePolicy.aggregation}, cleanup: ${overview.effectivePolicy.completionCleanup}, alternate review provider: ${overview.effectivePolicy.preferDifferentReviewProvider}`,
                    ].join("\n"),
              };
            }
            const projectId = input.options.project ?? ctx.projectId ?? null;
            const resolved = resolvePolicy({
              config: store.getConfig(),
              projectId,
              threadId: null,
            });
            const payload = {
              scope: projectId === null ? "global" : "project",
              projectId,
              effectivePolicy: resolved.policy,
              policySource: resolved.source,
            };
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(payload)
                : [
                    `Scope: ${payload.scope}${projectId === null ? "" : ` (${projectId})`}`,
                    `Mode: ${resolved.policy.mode} (source: ${resolved.source})`,
                    `Limits: maxConcurrent=${resolved.policy.maxConcurrentChildren}, maxTotal=${resolved.policy.maxTotalChildren}, maxDepth=${resolved.policy.maxDepth}, maxBatch=${resolved.policy.maxBatchSize}`,
                    `Aggregation: ${resolved.policy.aggregation}, cleanup: ${resolved.policy.completionCleanup}, alternate review provider: ${resolved.policy.preferDifferentReviewProvider}`,
                  ].join("\n"),
            };
          },
        }),

        "policy get": cliCommand({
          summary: "Read global, project, or thread delegation policy",
          options: {
            scope: {
              type: "enum",
              values: ["global", "project", "thread"],
              default: "global",
              description: "Policy scope to read",
            },
            project: {
              type: "string",
              description: "Project ID when scope is project",
            },
            thread: {
              type: "string",
              description: "Thread ID when scope is thread",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const config = store.getConfig();
            if (input.options.scope === "global") {
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(config.global)
                  : JSON.stringify(config.global, null, 2),
              };
            }
            if (input.options.scope === "project") {
              const projectId = input.options.project ?? ctx.projectId;
              if (projectId === undefined) {
                throw new PluginCliError(
                  "Pass --project <id> when --scope is project.",
                  { code: "missing_project" },
                );
              }
              const entry = config.projectOverrides.find(
                (item) => item.projectId === projectId,
              );
              const resolved = resolvePolicy({
                config,
                projectId,
                threadId: null,
              });
              const result = {
                projectId,
                override: entry?.override ?? null,
                effective: resolved.policy,
              };
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(result)
                  : JSON.stringify(result, null, 2),
              };
            }
            const threadId = input.options.thread ?? ctx.threadId;
            if (threadId === undefined) {
              throw new PluginCliError(
                "Pass --thread <id> when --scope is thread.",
                { code: "missing_thread" },
              );
            }
            const overview = await buildThreadOverview(threadId);
            const result = {
              threadId,
              override: overview.threadOverride,
              effective: overview.effectivePolicy,
              source: overview.policySource,
            };
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(result)
                : JSON.stringify(result, null, 2),
            };
          },
        }),

        "policy set": cliCommand({
          summary:
            "Update global, project, or thread delegation policy (user CLI only)",
          options: {
            scope: {
              type: "enum",
              values: ["global", "project", "thread"],
              default: "global",
              description: "Policy scope to update",
            },
            project: {
              type: "string",
              description: "Project ID when scope is project",
            },
            thread: {
              type: "string",
              description: "Thread ID when scope is thread",
            },
            mode: {
              type: "enum",
              values: ["off", "ask", "auto"],
              description: "Delegation mode: off, ask, or auto",
            },
            "max-concurrent": {
              type: "string",
              description: `Max concurrent children (${MIN_CONCURRENT_CHILDREN}..${MAX_CONCURRENT_CHILDREN})`,
            },
            "max-total": {
              type: "string",
              description: `Max total children per root tree (${MIN_TOTAL_CHILDREN}..${MAX_TOTAL_CHILDREN})`,
            },
            "max-depth": {
              type: "string",
              description: `Max delegation depth (${MIN_DEPTH}..${MAX_DEPTH})`,
            },
            "max-batch": {
              type: "string",
              description: `Max batch size (${MIN_BATCH_SIZE}..${MAX_BATCH_SIZE})`,
            },
            aggregation: {
              type: "enum",
              values: ["batch", "individual"],
              description: "Completion reporting mode: batch or individual",
            },
            cleanup: {
              type: "enum",
              values: ["keep", "stop", "archive"],
              description: "Post-completion cleanup: keep, stop, or archive",
            },
            "prefer-different-review-provider": {
              type: "enum",
              values: ["true", "false"],
              description:
                "Prefer a different enabled provider for review children",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            assertNotAgentPolicyMutation(ctx.threadId, "subthreads policy set");

            const patch: PolicyOverride = {};
            if (input.options.mode !== undefined) {
              patch.mode = input.options.mode as DelegationMode;
            }
            if (input.options["max-concurrent"] !== undefined) {
              patch.maxConcurrentChildren = parseBoundedIntOption(
                input.options["max-concurrent"],
                "--max-concurrent",
                MIN_CONCURRENT_CHILDREN,
                MAX_CONCURRENT_CHILDREN,
              );
            }
            if (input.options["max-total"] !== undefined) {
              patch.maxTotalChildren = parseBoundedIntOption(
                input.options["max-total"],
                "--max-total",
                MIN_TOTAL_CHILDREN,
                MAX_TOTAL_CHILDREN,
              );
            }
            if (input.options["max-depth"] !== undefined) {
              patch.maxDepth = parseBoundedIntOption(
                input.options["max-depth"],
                "--max-depth",
                MIN_DEPTH,
                MAX_DEPTH,
              );
            }
            if (input.options["max-batch"] !== undefined) {
              patch.maxBatchSize = parseBoundedIntOption(
                input.options["max-batch"],
                "--max-batch",
                MIN_BATCH_SIZE,
                MAX_BATCH_SIZE,
              );
            }
            if (input.options.aggregation !== undefined) {
              patch.aggregation = input.options.aggregation as AggregationMode;
            }
            if (input.options.cleanup !== undefined) {
              patch.completionCleanup = input.options
                .cleanup as CompletionCleanup;
            }
            if (
              input.options["prefer-different-review-provider"] !== undefined
            ) {
              patch.preferDifferentReviewProvider =
                input.options["prefer-different-review-provider"] === "true";
            }

            if (Object.keys(patch).length === 0) {
              throw new PluginCliError(
                "Specify at least one policy option to update.",
                { code: "empty_policy_update" },
              );
            }

            const currentConfig = store.getConfig();
            if (input.options.scope === "global") {
              const next = await store.setGlobalPolicy({
                ...currentConfig.global,
                ...patch,
              });
              publishChange();
              await bb.experimental_hooks.recheck("message.dispatch");
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(next.global)
                  : `Updated global delegation policy (mode: ${next.global.mode}).`,
              };
            }

            if (input.options.scope === "project") {
              const projectId = input.options.project ?? ctx.projectId;
              if (projectId === undefined) {
                throw new PluginCliError(
                  "Pass --project <id> when --scope is project.",
                  { code: "missing_project" },
                );
              }
              const existing =
                currentConfig.projectOverrides.find(
                  (entry) => entry.projectId === projectId,
                )?.override ?? {};
              const next = await store.setProjectOverride(projectId, {
                ...existing,
                ...patch,
              });
              publishChange();
              await bb.experimental_hooks.recheck("message.dispatch");
              const resolved = resolvePolicy({
                config: next,
                projectId,
                threadId: null,
              });
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify({
                      projectId,
                      effective: resolved.policy,
                    })
                  : `Updated project ${projectId} delegation policy (mode: ${resolved.policy.mode}).`,
              };
            }

            const threadId = input.options.thread;
            if (threadId === undefined) {
              throw new PluginCliError(
                "Pass --thread <id> when --scope is thread.",
                { code: "missing_thread" },
              );
            }
            const existing =
              currentConfig.threadOverrides.find(
                (entry) => entry.threadId === threadId,
              )?.override ?? {};
            await store.setThreadOverride(threadId, { ...existing, ...patch });
            publishChange(threadId);
            await bb.experimental_hooks.recheck("message.dispatch");
            const overview = await buildThreadOverview(threadId);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify(overview)
                : `Updated thread ${threadId} delegation policy (mode: ${overview.effectivePolicy.mode}).`,
            };
          },
        }),

        "policy reset": cliCommand({
          summary:
            "Clear a project or thread policy override back to inherited defaults (user CLI only)",
          options: {
            scope: {
              type: "enum",
              values: ["project", "thread"],
              required: true,
              description: "Override scope to clear",
            },
            project: {
              type: "string",
              description: "Project ID when scope is project",
            },
            thread: {
              type: "string",
              description: "Thread ID when scope is thread",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            assertNotAgentPolicyMutation(
              ctx.threadId,
              "subthreads policy reset",
            );
            if (input.options.scope === "project") {
              const projectId = input.options.project ?? ctx.projectId;
              if (projectId === undefined) {
                throw new PluginCliError(
                  "Pass --project <id> when --scope is project.",
                  { code: "missing_project" },
                );
              }
              await store.setProjectOverride(projectId, null);
              publishChange();
              await bb.experimental_hooks.recheck("message.dispatch");
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify({ ok: true, scope: "project", projectId })
                  : `Cleared project override for ${projectId}.`,
              };
            }
            const threadId = input.options.thread;
            if (threadId === undefined) {
              throw new PluginCliError(
                "Pass --thread <id> when --scope is thread.",
                { code: "missing_thread" },
              );
            }
            await store.setThreadOverride(threadId, null);
            publishChange(threadId);
            await bb.experimental_hooks.recheck("message.dispatch");
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify({ ok: true, scope: "thread", threadId })
                : `Cleared thread override for ${threadId}.`,
            };
          },
        }),

        list: cliCommand({
          summary: "List tracked child threads for a parent thread tree",
          options: {
            thread: {
              type: "string",
              description: "Parent or root thread ID (defaults to current)",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const targetThreadId = input.options.thread ?? ctx.threadId;
            if (targetThreadId === undefined) {
              throw new PluginCliError(
                "Pass --thread <id> when running outside a thread.",
                { code: "missing_thread" },
              );
            }
            const overview = await buildThreadOverview(targetThreadId);
            return {
              exitCode: 0,
              stdout: input.options.json
                ? JSON.stringify({
                    rootThreadId: overview.rootThreadId,
                    children: overview.children,
                    batches: overview.batches,
                  })
                : overview.children.length === 0
                  ? "No tracked child threads."
                  : overview.children
                      .map(
                        (child) =>
                          `${child.threadId}  [${child.status}]  (${child.role}, ${child.environmentStrategy})  ${child.title}`,
                      )
                      .join("\n"),
            };
          },
        }),

        stop: cliCommand({
          summary: "Stop one or all active child threads in a parent tree",
          positionals: [
            {
              name: "child-thread-id",
              description: "Child thread ID to stop (omit with --all)",
            },
          ],
          options: {
            thread: {
              type: "string",
              description: "Parent thread ID (defaults to current thread)",
            },
            all: {
              type: "boolean",
              description: "Stop all active child threads in this tree",
            },
            archive: {
              type: "boolean",
              description: "Archive stopped child threads as well",
            },
            json: JSON_OPTION,
          },
          async run(input, ctx) {
            const parentThreadId = input.options.thread ?? ctx.threadId;
            if (parentThreadId === undefined) {
              throw new PluginCliError(
                "Pass --thread <id> when running outside a thread.",
                { code: "missing_thread" },
              );
            }
            const result = await stopTargetsForParent({
              parentThreadId,
              childThreadId: input.positionals["child-thread-id"],
              all: input.options.all,
              archive: input.options.archive,
            });
            return {
              exitCode:
                result.errors.length > 0 && result.stoppedIds.length === 0
                  ? 1
                  : 0,
              stdout: input.options.json
                ? JSON.stringify(result)
                : `Stopped ${result.stoppedIds.length} child thread(s).`,
            };
          },
        }),
      },
    }),
  );

  await reconcileOpenBatches();
}
