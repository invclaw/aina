import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  ledgerStateSchema,
  MAX_APPROVED_IDS,
  MAX_PROJECT_OVERRIDES,
  MAX_THREAD_OVERRIDES,
  MAX_TRACKED_BATCHES,
  MAX_TRACKED_CHILDREN,
  policyConfigSchema,
  type LedgerState,
  type PolicyConfig,
  type PolicyOverride,
  type PolicyRule,
  type TrackedBatch,
  type TrackedChild,
  type TrackedChildStatus,
} from "./contracts.js";
import {
  DEFAULT_POLICY_CONFIG,
  isTerminalChildStatus,
  normalizePolicyConfig,
  normalizePolicyOverride,
} from "./policy.js";

export const POLICY_CONFIG_KEY = "policy-config";
export const LEDGER_STATE_KEY = "ledger-state";

const EMPTY_LEDGER: LedgerState = {
  children: [],
  batches: [],
  approvedThreadIds: [],
};

export interface SubthreadStore {
  getConfig(): PolicyConfig;
  saveConfig(next: PolicyConfig): Promise<PolicyConfig>;
  setGlobalPolicy(next: PolicyRule): Promise<PolicyConfig>;
  setProjectOverride(
    projectId: string,
    override: PolicyOverride | null,
  ): Promise<PolicyConfig>;
  setThreadOverride(
    threadId: string,
    override: PolicyOverride | null,
  ): Promise<PolicyConfig>;

  getChild(threadId: string): TrackedChild | undefined;
  listChildrenForRoot(rootThreadId: string): TrackedChild[];
  listBatchesForRoot(rootThreadId: string): TrackedBatch[];
  listOpenBatches(): TrackedBatch[];
  getBatch(batchId: string): TrackedBatch | undefined;
  getBatchForChild(childThreadId: string): TrackedBatch | undefined;
  isApproved(threadId: string): boolean;

  recordParentLink(threadId: string, parentThreadId: string | null): void;
  getCachedDepth(threadId: string, parentThreadId: string | null): number;
  getCachedRoot(threadId: string, parentThreadId: string | null): string;

  recordChild(child: TrackedChild): Promise<void>;
  markApproved(threadId: string): Promise<void>;
  settleChild(args: {
    threadId: string;
    status: Exclude<TrackedChildStatus, "active">;
    settledAt: number;
    outputExcerpt?: string | null;
    outputTruncated?: boolean;
    error?: string | null;
  }): Promise<TrackedChild | null>;
  recordBatch(batch: TrackedBatch): Promise<void>;
  markBatchDelivered(batchId: string, completedAt: number): Promise<void>;
  handleThreadDeleted(threadId: string): Promise<boolean>;
  handleParentChanged(
    threadId: string,
    nextParentThreadId: string | null,
  ): Promise<void>;
}

function pruneChildren(children: TrackedChild[]): TrackedChild[] {
  if (children.length <= MAX_TRACKED_CHILDREN) return children;
  const active = children.filter(
    (child) => !isTerminalChildStatus(child.status),
  );
  const settled = children
    .filter((child) => isTerminalChildStatus(child.status))
    .sort(
      (left, right) =>
        (right.settledAt ?? right.createdAt) -
        (left.settledAt ?? left.createdAt),
    );
  const keepSettled = Math.max(0, MAX_TRACKED_CHILDREN - active.length);
  return [...active, ...settled.slice(0, keepSettled)];
}

function pruneBatches(batches: TrackedBatch[]): TrackedBatch[] {
  if (batches.length <= MAX_TRACKED_BATCHES) return batches;
  const open = batches.filter((batch) => !batch.summaryDelivered);
  const delivered = batches
    .filter((batch) => batch.summaryDelivered)
    .sort(
      (left, right) =>
        (right.completedAt ?? right.createdAt) -
        (left.completedAt ?? left.createdAt),
    );
  const keepDelivered = Math.max(0, MAX_TRACKED_BATCHES - open.length);
  return [...open, ...delivered.slice(0, keepDelivered)];
}

function pruneApprovedIds(ids: string[]): string[] {
  if (ids.length <= MAX_APPROVED_IDS) return ids;
  return ids.slice(ids.length - MAX_APPROVED_IDS);
}

export async function createSubthreadStore(
  bb: BbPluginApi,
): Promise<SubthreadStore> {
  const rawConfig = await bb.storage.kv.get<unknown>(POLICY_CONFIG_KEY);
  const parsedConfig = policyConfigSchema.safeParse(rawConfig);
  let config: PolicyConfig = parsedConfig.success
    ? normalizePolicyConfig(parsedConfig.data)
    : DEFAULT_POLICY_CONFIG;

  const rawLedger = await bb.storage.kv.get<unknown>(LEDGER_STATE_KEY);
  const parsedLedger = ledgerStateSchema.safeParse(rawLedger);
  let ledger: LedgerState = parsedLedger.success
    ? {
        children: [...parsedLedger.data.children],
        batches: [...parsedLedger.data.batches],
        approvedThreadIds: [...parsedLedger.data.approvedThreadIds],
      }
    : {
        children: [...EMPTY_LEDGER.children],
        batches: [...EMPTY_LEDGER.batches],
        approvedThreadIds: [...EMPTY_LEDGER.approvedThreadIds],
      };

  const parentLinks = new Map<string, string | null>();
  for (const child of ledger.children) {
    parentLinks.set(child.threadId, child.parentThreadId);
  }

  async function persistConfig(): Promise<void> {
    config = normalizePolicyConfig(config);
    await bb.storage.kv.set(POLICY_CONFIG_KEY, config);
  }

  async function persistLedger(): Promise<void> {
    ledger = {
      children: pruneChildren(ledger.children),
      batches: pruneBatches(ledger.batches),
      approvedThreadIds: pruneApprovedIds(ledger.approvedThreadIds),
    };
    await bb.storage.kv.set(LEDGER_STATE_KEY, ledger);
  }

  function recordParentLink(
    threadId: string,
    parentThreadId: string | null,
  ): void {
    parentLinks.set(threadId, parentThreadId);
  }

  function walkAncestors(
    threadId: string,
    parentThreadId: string | null,
  ): { depth: number; rootThreadId: string } {
    if (parentThreadId === null) {
      return { depth: 0, rootThreadId: threadId };
    }
    const visited = new Set<string>([threadId]);
    let currentParent: string | null = parentThreadId;
    let depth = 0;
    let root = parentThreadId;
    while (currentParent !== null && !visited.has(currentParent)) {
      visited.add(currentParent);
      depth += 1;
      root = currentParent;
      const nextParent = parentLinks.get(currentParent);
      if (nextParent === undefined || nextParent === null) break;
      currentParent = nextParent;
    }
    return { depth, rootThreadId: root };
  }

  return {
    getConfig() {
      return config;
    },

    async saveConfig(next) {
      config = normalizePolicyConfig(next);
      await persistConfig();
      return config;
    },

    async setGlobalPolicy(next) {
      config = normalizePolicyConfig({ ...config, global: next });
      await persistConfig();
      return config;
    },

    async setProjectOverride(projectId, override) {
      const rest = config.projectOverrides.filter(
        (entry) => entry.projectId !== projectId,
      );
      const cleaned =
        override === null ? null : normalizePolicyOverride(override);
      if (cleaned !== null) {
        if (rest.length >= MAX_PROJECT_OVERRIDES) {
          throw new Error(
            `At most ${MAX_PROJECT_OVERRIDES} project overrides are supported.`,
          );
        }
        rest.push({ projectId, override: cleaned });
      }
      config = normalizePolicyConfig({ ...config, projectOverrides: rest });
      await persistConfig();
      return config;
    },

    async setThreadOverride(threadId, override) {
      const rest = config.threadOverrides.filter(
        (entry) => entry.threadId !== threadId,
      );
      const cleaned =
        override === null ? null : normalizePolicyOverride(override);
      if (cleaned !== null) {
        if (rest.length >= MAX_THREAD_OVERRIDES) {
          rest.shift();
        }
        rest.push({ threadId, override: cleaned });
      }
      config = normalizePolicyConfig({ ...config, threadOverrides: rest });
      await persistConfig();
      return config;
    },

    getChild(threadId) {
      return ledger.children.find((child) => child.threadId === threadId);
    },

    listChildrenForRoot(rootThreadId) {
      return ledger.children
        .filter((child) => child.rootThreadId === rootThreadId)
        .sort((left, right) => left.createdAt - right.createdAt);
    },

    listBatchesForRoot(rootThreadId) {
      return ledger.batches
        .filter((batch) => batch.rootThreadId === rootThreadId)
        .sort((left, right) => right.createdAt - left.createdAt);
    },

    listOpenBatches() {
      return ledger.batches.filter((batch) => !batch.summaryDelivered);
    },

    getBatch(batchId) {
      return ledger.batches.find((batch) => batch.id === batchId);
    },

    getBatchForChild(childThreadId) {
      return ledger.batches.find((batch) =>
        batch.childThreadIds.includes(childThreadId),
      );
    },

    isApproved(threadId) {
      return ledger.approvedThreadIds.includes(threadId);
    },

    recordParentLink,

    getCachedDepth(threadId, parentThreadId) {
      const tracked = ledger.children.find(
        (child) => child.threadId === threadId,
      );
      if (tracked !== undefined) return tracked.depth;
      return walkAncestors(threadId, parentThreadId).depth;
    },

    getCachedRoot(threadId, parentThreadId) {
      const tracked = ledger.children.find(
        (child) => child.threadId === threadId,
      );
      if (tracked !== undefined) return tracked.rootThreadId;
      return walkAncestors(threadId, parentThreadId).rootThreadId;
    },

    async recordChild(child) {
      recordParentLink(child.threadId, child.parentThreadId);
      const index = ledger.children.findIndex(
        (existing) => existing.threadId === child.threadId,
      );
      if (index >= 0) {
        ledger.children[index] = child;
      } else {
        ledger.children.push(child);
      }
      if (
        child.managedByPlugin &&
        !ledger.approvedThreadIds.includes(child.threadId)
      ) {
        ledger.approvedThreadIds.push(child.threadId);
      }
      await persistLedger();
    },

    async markApproved(threadId) {
      if (ledger.approvedThreadIds.includes(threadId)) return;
      ledger.approvedThreadIds.push(threadId);
      await persistLedger();
    },

    async settleChild(args) {
      const index = ledger.children.findIndex(
        (existing) => existing.threadId === args.threadId,
      );
      if (index < 0) return null;
      const existing = ledger.children[index]!;
      const updated: TrackedChild = {
        ...existing,
        status: args.status,
        settledAt: existing.settledAt ?? args.settledAt,
        outputExcerpt:
          args.outputExcerpt !== undefined
            ? args.outputExcerpt
            : existing.outputExcerpt,
        outputTruncated:
          args.outputTruncated !== undefined
            ? args.outputTruncated
            : existing.outputTruncated,
        error: args.error !== undefined ? args.error : existing.error,
      };
      ledger.children[index] = updated;
      await persistLedger();
      return updated;
    },

    async recordBatch(batch) {
      const index = ledger.batches.findIndex(
        (existing) => existing.id === batch.id,
      );
      if (index >= 0) {
        ledger.batches[index] = batch;
      } else {
        ledger.batches.push(batch);
      }
      await persistLedger();
    },

    async markBatchDelivered(batchId, completedAt) {
      const index = ledger.batches.findIndex(
        (existing) => existing.id === batchId,
      );
      if (index < 0) return;
      const existing = ledger.batches[index]!;
      ledger.batches[index] = {
        ...existing,
        completedAt: existing.completedAt ?? completedAt,
        summaryDelivered: true,
      };
      await persistLedger();
    },

    async handleThreadDeleted(threadId) {
      parentLinks.delete(threadId);
      let configChanged = false;
      const remainingOverrides = config.threadOverrides.filter(
        (entry) => entry.threadId !== threadId,
      );
      if (remainingOverrides.length !== config.threadOverrides.length) {
        config = normalizePolicyConfig({
          ...config,
          threadOverrides: remainingOverrides,
        });
        configChanged = true;
      }

      let ledgerChanged = false;
      const childIndex = ledger.children.findIndex(
        (child) => child.threadId === threadId,
      );
      if (childIndex >= 0) {
        const current = ledger.children[childIndex]!;
        if (current.status !== "deleted") {
          ledger.children[childIndex] = {
            ...current,
            status: "deleted",
            settledAt: current.settledAt ?? Date.now(),
          };
          ledgerChanged = true;
        }
      }
      const beforeBatches = ledger.batches.length;
      ledger.batches = ledger.batches.filter(
        (batch) =>
          batch.parentThreadId !== threadId && batch.rootThreadId !== threadId,
      );
      if (ledger.batches.length !== beforeBatches) {
        ledgerChanged = true;
      }

      if (configChanged) await persistConfig();
      if (ledgerChanged) await persistLedger();
      return configChanged || ledgerChanged;
    },

    async handleParentChanged(threadId, nextParentThreadId) {
      recordParentLink(threadId, nextParentThreadId);
      const childIndex = ledger.children.findIndex(
        (child) => child.threadId === threadId,
      );
      if (childIndex < 0) return;
      const current = ledger.children[childIndex]!;
      if (nextParentThreadId === null) {
        ledger.children.splice(childIndex, 1);
      } else {
        const walked = walkAncestors(threadId, nextParentThreadId);
        ledger.children[childIndex] = {
          ...current,
          parentThreadId: nextParentThreadId,
          rootThreadId: walked.rootThreadId,
          depth: walked.depth,
        };
      }
      await persistLedger();
    },
  };
}
