import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  threadScope,
  turnScope,
  type ThreadEventItem,
  type ThreadEventTurnStatus,
} from "@bb/domain";
import type {
  DbConnection,
  DbQueryConnection,
} from "../connection.js";
import type { DbNotifier } from "../notifier.js";
import { createThreadId } from "../ids.js";
import { environments, events, projects, threads } from "../schema.js";
import {
  appendStoredThreadEventsInTransaction,
  type AppendStoredThreadEventArgs,
} from "./events.js";
import { queryInSqliteVariableBatches } from "./sqlite-variable-batches.js";
import { upsertThreadTitleSearchSegments } from "./threads.js";

function normalizeImportedEventItem(item: ThreadEventItem): ThreadEventItem {
  if (item.type === "userMessage" && item.initiator === undefined) {
    return {
      ...item,
      initiator: "user",
    };
  }
  return item;
}

export interface ImportedThreadLookupMatch {
  threadId: string;
  projectId: string;
}

export interface FindImportedThreadsByProviderThreadIdsArgs {
  hostId: string;
  providerId: string;
  providerThreadIds: readonly string[];
}

export function findImportedThreadsByProviderThreadIds(
  db: DbQueryConnection,
  args: FindImportedThreadsByProviderThreadIdsArgs,
): Map<string, ImportedThreadLookupMatch> {
  const uniqueIds = [
    ...new Set(args.providerThreadIds.filter((id) => id.length > 0)),
  ];
  if (uniqueIds.length === 0) {
    return new Map();
  }

  const findImportedThreadsBatch = (batch: readonly string[]) =>
    db
      .select({
        providerThreadId: events.providerThreadId,
        threadId: threads.id,
        projectId: threads.projectId,
        createdAt: events.createdAt,
      })
      .from(events)
      .innerJoin(threads, eq(threads.id, events.threadId))
      .innerJoin(projects, eq(projects.id, threads.projectId))
      .innerJoin(environments, eq(environments.id, threads.environmentId))
      .where(
        and(
          eq(events.type, "thread/identity"),
          inArray(events.providerThreadId, batch),
          eq(threads.providerId, args.providerId),
          isNull(threads.deletedAt),
          isNull(projects.deletedAt),
          eq(environments.hostId, args.hostId),
        ),
      )
      .all();

  const rows = queryInSqliteVariableBatches({
    dedupeKey: (value) => value,
    fixedVariableCount: 3,
    variableCountPerValue: 1,
    values: uniqueIds,
    queryBatch: findImportedThreadsBatch,
  });

  rows.sort(
    (left, right) =>
      left.createdAt - right.createdAt ||
      left.threadId.localeCompare(right.threadId),
  );

  const result = new Map<string, ImportedThreadLookupMatch>();
  for (const row of rows) {
    if (row.providerThreadId === null || result.has(row.providerThreadId)) {
      continue;
    }
    result.set(row.providerThreadId, {
      threadId: row.threadId,
      projectId: row.projectId,
    });
  }
  return result;
}

export interface ImportedTurnRecord {
  id: string;
  status: ThreadEventTurnStatus;
  items: readonly ThreadEventItem[];
}

export interface CreateImportedThreadWithEventsInput {
  projectId: string;
  environmentId: string;
  hostId: string;
  providerId: string;
  providerThreadId: string;
  createdByUserId: string;
  title: string | null;
  titleFallback: string | null;
  modelOverride?: string | null;
  createdAt: number;
  updatedAt: number;
  turns: readonly ImportedTurnRecord[];
}

export interface CreateImportedThreadWithEventsResult {
  threadId: string;
  projectId: string;
  alreadyImported: boolean;
}

export function createImportedThreadWithEvents(
  db: DbConnection,
  notifier: DbNotifier,
  input: CreateImportedThreadWithEventsInput,
): CreateImportedThreadWithEventsResult {
  const outcome = db.transaction(
    (tx) => {
      const existing = findImportedThreadsByProviderThreadIds(tx, {
        hostId: input.hostId,
        providerId: input.providerId,
        providerThreadIds: [input.providerThreadId],
      }).get(input.providerThreadId);
      if (existing !== undefined) {
        return {
          threadId: existing.threadId,
          projectId: existing.projectId,
          alreadyImported: true as const,
          lastSequence: 0,
          eventTypes: [] as AppendStoredThreadEventArgs["type"][],
        };
      }

      const now = Date.now();
      const createdAt =
        Number.isFinite(input.createdAt) && input.createdAt > 0
          ? Math.floor(input.createdAt)
          : now;
      const updatedAt =
        Number.isFinite(input.updatedAt) && input.updatedAt >= createdAt
          ? Math.floor(input.updatedAt)
          : Math.max(createdAt, now);

      const threadId = createThreadId();
      tx.insert(threads)
        .values({
          id: threadId,
          projectId: input.projectId,
          environmentId: input.environmentId,
          providerId: input.providerId,
          modelOverride: input.modelOverride ?? null,
          title: input.title,
          titleFallback: input.titleFallback,
          sectionId: null,
          pinnedAt: null,
          pinSortKey: null,
          status: "idle",
          statusChangedAt: updatedAt,
          startupContext: null,
          parentThreadId: null,
          sourceThreadId: null,
          lifecycleOwnerThreadId: null,
          originKind: null,
          originPluginId: null,
          createdByUserId: input.createdByUserId,
          visibility: "visible",
          parentNotifications: "auto",
          lastReadAt: updatedAt,
          latestAttentionAt: updatedAt,
          createdAt,
          updatedAt,
        })
        .run();

      upsertThreadTitleSearchSegments(tx, {
        threadId,
        title: input.title,
        titleFallback: input.titleFallback,
        updatedAt,
      });

      const eventInputs: AppendStoredThreadEventArgs[] = [
        {
          threadId,
          environmentId: input.environmentId,
          providerThreadId: input.providerThreadId,
          scope: threadScope(),
          type: "thread/identity",
          data: {
            providerThreadId: input.providerThreadId,
          },
        },
      ];

      for (const turn of input.turns) {
        const scope = turnScope(turn.id);
        eventInputs.push({
          threadId,
          environmentId: input.environmentId,
          providerThreadId: input.providerThreadId,
          scope,
          type: "turn/started",
          data: {
            providerThreadId: input.providerThreadId,
          },
        });
        for (const item of turn.items) {
          eventInputs.push({
            threadId,
            environmentId: input.environmentId,
            providerThreadId: input.providerThreadId,
            scope,
            type: "item/completed",
            data: {
              providerThreadId: input.providerThreadId,
              item: normalizeImportedEventItem(item),
            },
          });
        }
        eventInputs.push({
          threadId,
          environmentId: input.environmentId,
          providerThreadId: input.providerThreadId,
          scope,
          type: "turn/completed",
          data: {
            providerThreadId: input.providerThreadId,
            status: turn.status,
          },
        });
      }

      const sequences = appendStoredThreadEventsInTransaction(tx, eventInputs);
      return {
        threadId,
        projectId: input.projectId,
        alreadyImported: false as const,
        lastSequence: sequences.at(-1) ?? 0,
        eventTypes: [...new Set(eventInputs.map((entry) => entry.type))],
      };
    },
    { behavior: "immediate" },
  );

  if (!outcome.alreadyImported) {
    notifier.notifyThread(outcome.threadId, ["thread-created"], {
      projectId: outcome.projectId,
    });
    notifier.notifyProject(outcome.projectId, ["threads-changed"]);
    if (outcome.lastSequence > 0) {
      notifier.notifyThread(outcome.threadId, ["events-appended"], {
        eventTypes: outcome.eventTypes,
        timelineSequence: outcome.lastSequence,
      });
    }
  }

  return {
    threadId: outcome.threadId,
    projectId: outcome.projectId,
    alreadyImported: outcome.alreadyImported,
  };
}

export interface SyncCandidateThread {
  threadId: string;
  projectId: string;
  environmentId: string;
  hostId: string;
  cwd: string | null;
  providerId: string;
  providerThreadId: string;
  status: string;
  title: string | null;
  titleFallback: string | null;
  updatedAt: number;
}

export interface ListSyncCandidateThreadsArgs {
  threadIds?: readonly string[];
  providerIds: readonly string[];
  hostIds: readonly string[];
  limit?: number;
  includeActive?: boolean;
}

function attachLatestProviderThreadIds<
  TRow extends {
    threadId: string;
    projectId: string;
    environmentId: string;
    hostId: string;
    cwd: string | null;
    providerId: string;
    status: string;
    title: string | null;
    titleFallback: string | null;
    updatedAt: number;
  },
>(db: DbQueryConnection, rows: readonly TRow[]): SyncCandidateThread[] {
  if (rows.length === 0) {
    return [];
  }
  const threadIds = [...new Set(rows.map((row) => row.threadId))];
  const identityRows = queryInSqliteVariableBatches({
    dedupeKey: (value) => value,
    fixedVariableCount: 1,
    variableCountPerValue: 1,
    values: threadIds,
    queryBatch: (batch) =>
      db
        .select({
          threadId: events.threadId,
          providerThreadId: events.providerThreadId,
          sequence: events.sequence,
        })
        .from(events)
        .where(
          and(
            inArray(events.threadId, batch),
            eq(events.type, "thread/identity"),
          ),
        )
        .all(),
  });

  const latestIdentityByThread = new Map<
    string,
    { providerThreadId: string; sequence: number }
  >();
  for (const row of identityRows) {
    if (
      row.providerThreadId === null ||
      row.providerThreadId.length === 0
    ) {
      continue;
    }
    const previous = latestIdentityByThread.get(row.threadId);
    if (previous === undefined || row.sequence > previous.sequence) {
      latestIdentityByThread.set(row.threadId, {
        providerThreadId: row.providerThreadId,
        sequence: row.sequence,
      });
    }
  }

  const candidates: SyncCandidateThread[] = [];
  for (const row of rows) {
    const identity = latestIdentityByThread.get(row.threadId);
    if (identity === undefined) {
      continue;
    }
    candidates.push({
      ...row,
      providerThreadId: identity.providerThreadId,
    });
  }
  return candidates;
}

export function listSyncCandidateThreads(
  db: DbQueryConnection,
  args: ListSyncCandidateThreadsArgs,
): SyncCandidateThread[] {
  const providerSet = new Set(
    args.providerIds.filter((providerId) => providerId.length > 0),
  );
  const hostSet = new Set(args.hostIds.filter((hostId) => hostId.length > 0));
  if (providerSet.size === 0 || hostSet.size === 0) {
    return [];
  }

  const limit =
    args.limit !== undefined && Number.isFinite(args.limit) && args.limit > 0
      ? Math.floor(args.limit)
      : 200;

  const allowedStatuses =
    args.includeActive === true
      ? (["idle", "error", "active"] as const)
      : (["idle", "error"] as const);
  const allowedStatusSet = new Set<string>(allowedStatuses);

  if (args.threadIds !== undefined) {
    const uniqueThreadIds = [
      ...new Set(args.threadIds.filter((id) => id.length > 0)),
    ];
    if (uniqueThreadIds.length === 0) {
      return [];
    }
    const rows = queryInSqliteVariableBatches({
      dedupeKey: (value) => value,
      fixedVariableCount: 0,
      variableCountPerValue: 1,
      values: uniqueThreadIds,
      queryBatch: (batch) =>
        db
          .select({
            threadId: threads.id,
            projectId: threads.projectId,
            environmentId: threads.environmentId,
            hostId: environments.hostId,
            cwd: environments.path,
            providerId: threads.providerId,
            status: threads.status,
            title: threads.title,
            titleFallback: threads.titleFallback,
            updatedAt: threads.updatedAt,
          })
          .from(threads)
          .innerJoin(projects, eq(projects.id, threads.projectId))
          .innerJoin(environments, eq(environments.id, threads.environmentId))
          .where(
            and(
              inArray(threads.id, batch),
              isNull(threads.deletedAt),
              isNull(projects.deletedAt),
            ),
          )
          .all(),
    });
    const eligible = rows.filter(
      (row): row is typeof row & { environmentId: string } =>
        row.environmentId !== null &&
        allowedStatusSet.has(row.status) &&
        providerSet.has(row.providerId) &&
        hostSet.has(row.hostId),
    );
    return attachLatestProviderThreadIds(db, eligible);
  }

  const rows = db
    .select({
      threadId: threads.id,
      projectId: threads.projectId,
      environmentId: threads.environmentId,
      hostId: environments.hostId,
      cwd: environments.path,
      providerId: threads.providerId,
      status: threads.status,
      title: threads.title,
      titleFallback: threads.titleFallback,
      updatedAt: threads.updatedAt,
    })
    .from(threads)
    .innerJoin(projects, eq(projects.id, threads.projectId))
    .innerJoin(environments, eq(environments.id, threads.environmentId))
    .where(
      and(
        isNull(threads.archivedAt),
        inArray(threads.status, [...allowedStatuses]),
        isNull(threads.deletedAt),
        isNull(projects.deletedAt),
      ),
    )
    .all();

  const eligible = rows
    .filter(
      (row): row is typeof row & { environmentId: string } =>
        row.environmentId !== null &&
        providerSet.has(row.providerId) &&
        hostSet.has(row.hostId),
    )
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, limit);

  return attachLatestProviderThreadIds(db, eligible);
}

export function getThreadSyncCandidate(
  db: DbQueryConnection,
  threadId: string,
): SyncCandidateThread | null {
  const row = db
    .select({
      threadId: threads.id,
      projectId: threads.projectId,
      environmentId: threads.environmentId,
      hostId: environments.hostId,
      cwd: environments.path,
      providerId: threads.providerId,
      status: threads.status,
      title: threads.title,
      titleFallback: threads.titleFallback,
      updatedAt: threads.updatedAt,
    })
    .from(threads)
    .innerJoin(projects, eq(projects.id, threads.projectId))
    .innerJoin(environments, eq(environments.id, threads.environmentId))
    .where(
      and(
        eq(threads.id, threadId),
        isNull(threads.deletedAt),
        isNull(projects.deletedAt),
      ),
    )
    .get();

  if (row === undefined || row.environmentId === null) {
    return null;
  }

  const identity = db
    .select({
      providerThreadId: events.providerThreadId,
    })
    .from(events)
    .where(
      and(
        eq(events.threadId, threadId),
        eq(events.type, "thread/identity"),
      ),
    )
    .orderBy(desc(events.sequence))
    .limit(1)
    .get();

  if (
    identity === undefined ||
    identity.providerThreadId === null ||
    identity.providerThreadId.length === 0
  ) {
    return null;
  }

  return {
    ...row,
    environmentId: row.environmentId,
    providerThreadId: identity.providerThreadId,
  };
}

function normalizeFingerprintText(value: string): string | null {
  const normalized = value.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }
  return normalized.slice(0, 512);
}

function extractItemFingerprint(item: ThreadEventItem): {
  kind: "user" | "agent";
  text: string;
} | null {
  if (item.type === "userMessage") {
    const combined = item.content
      .filter(
        (part): part is Extract<typeof part, { type: "text" }> =>
          part.type === "text",
      )
      .map((part) => part.text)
      .join(" ");
    const normalized = normalizeFingerprintText(combined);
    return normalized === null ? null : { kind: "user", text: normalized };
  }
  if (item.type === "agentMessage") {
    const normalized = normalizeFingerprintText(item.text);
    return normalized === null ? null : { kind: "agent", text: normalized };
  }
  return null;
}

function extractStoredItemFingerprint(rawData: string): {
  kind: "user" | "agent";
  text: string;
} | null {
  try {
    const parsed = JSON.parse(rawData) as { item?: ThreadEventItem };
    if (parsed.item === undefined) {
      return null;
    }
    return extractItemFingerprint(parsed.item);
  } catch {
    return null;
  }
}

function fingerprintOfImportedTurn(turn: ImportedTurnRecord): string | null {
  let agentFallback: string | null = null;
  for (const item of turn.items) {
    const extracted = extractItemFingerprint(item);
    if (extracted === null) continue;
    if (extracted.kind === "user") {
      return `u:${extracted.text}`;
    }
    if (agentFallback === null) {
      agentFallback = `a:${extracted.text}`;
    }
  }
  return agentFallback;
}

export interface SyncImportedThreadEventsInput {
  threadId: string;
  projectId: string;
  environmentId: string;
  providerThreadId: string;
  title: string | null;
  titleFallback: string | null;
  updatedAt: number;
  turns: readonly ImportedTurnRecord[];
}

export interface SyncImportedThreadEventsResult {
  threadId: string;
  addedTurns: number;
  addedItems: number;
  updatedTitle: string | null;
  updatedAt: number;
  upToDate: boolean;
}

export function syncImportedThreadEvents(
  db: DbConnection,
  notifier: DbNotifier,
  input: SyncImportedThreadEventsInput,
): SyncImportedThreadEventsResult {
  const outcome = db.transaction(
    (tx) => {
      const existingThread = tx
        .select({
          id: threads.id,
          projectId: threads.projectId,
          status: threads.status,
          failureKind: threads.failureKind,
          title: threads.title,
          titleFallback: threads.titleFallback,
          updatedAt: threads.updatedAt,
          lastReadAt: threads.lastReadAt,
          deletedAt: threads.deletedAt,
        })
        .from(threads)
        .where(eq(threads.id, input.threadId))
        .get();

      if (existingThread === undefined || existingThread.deletedAt !== null) {
        return {
          found: false as const,
          addedTurns: 0,
          addedItems: 0,
          updatedTitle: null as string | null,
          updatedAt: input.updatedAt,
          titleChanged: false,
          statusCleared: false,
          metadataChanged: false,
          lastSequence: 0,
          eventTypes: [] as AppendStoredThreadEventArgs["type"][],
        };
      }

      const startedRows = tx
        .select({
          turnId: events.turnId,
          parentToolCallId: events.parentToolCallId,
        })
        .from(events)
        .where(
          and(
            eq(events.threadId, input.threadId),
            eq(events.type, "turn/started"),
          ),
        )
        .orderBy(asc(events.sequence))
        .all();

      const completedItemRows = tx
        .select({
          turnId: events.turnId,
          itemId: events.itemId,
          itemKind: events.itemKind,
          parentToolCallId: events.parentToolCallId,
          data: events.data,
        })
        .from(events)
        .where(
          and(
            eq(events.threadId, input.threadId),
            eq(events.type, "item/completed"),
          ),
        )
        .orderBy(asc(events.sequence))
        .all();

      const existingTurnIds = new Set<string>();
      const orderedTurnIds: string[] = [];
      const registerTurnId = (turnId: string) => {
        if (!existingTurnIds.has(turnId)) {
          existingTurnIds.add(turnId);
          orderedTurnIds.push(turnId);
        }
      };

      for (const row of startedRows) {
        if (row.turnId !== null && row.parentToolCallId === null) {
          registerTurnId(row.turnId);
        }
      }

      const existingItemIdsByTurn = new Map<string, Set<string>>();
      const turnsWithUserMessage = new Set<string>();
      const userFpByTurn = new Map<string, string>();
      const agentFpByTurn = new Map<string, string>();

      for (const row of completedItemRows) {
        if (row.turnId === null || row.parentToolCallId !== null) {
          continue;
        }
        registerTurnId(row.turnId);
        if (row.itemId !== null) {
          let set = existingItemIdsByTurn.get(row.turnId);
          if (set === undefined) {
            set = new Set<string>();
            existingItemIdsByTurn.set(row.turnId, set);
          }
          set.add(row.itemId);
        }
        if (row.itemKind === "userMessage") {
          turnsWithUserMessage.add(row.turnId);
        }
        if (
          row.itemKind === "userMessage" ||
          row.itemKind === "agentMessage"
        ) {
          const extracted = extractStoredItemFingerprint(row.data);
          if (extracted !== null) {
            if (extracted.kind === "user" && !userFpByTurn.has(row.turnId)) {
              userFpByTurn.set(row.turnId, `u:${extracted.text}`);
            } else if (
              extracted.kind === "agent" &&
              !agentFpByTurn.has(row.turnId)
            ) {
              agentFpByTurn.set(row.turnId, `a:${extracted.text}`);
            }
          }
        }
      }

      const existingTurnFingerprints = orderedTurnIds.map(
        (turnId) => userFpByTurn.get(turnId) ?? agentFpByTurn.get(turnId) ?? null,
      );

      let fingerprintCursor = 0;
      let addedTurns = 0;
      let addedItems = 0;
      const eventInputs: AppendStoredThreadEventArgs[] = [];

      for (const turn of input.turns) {
        const turnFingerprint = fingerprintOfImportedTurn(turn);

        if (existingTurnIds.has(turn.id)) {
          if (turnFingerprint !== null) {
            const matchIdx = existingTurnFingerprints.indexOf(
              turnFingerprint,
              fingerprintCursor,
            );
            if (matchIdx >= 0) {
              fingerprintCursor = matchIdx + 1;
            }
          }
          const knownItemIds =
            existingItemIdsByTurn.get(turn.id) ?? new Set<string>();
          const hasUserAlready = turnsWithUserMessage.has(turn.id);
          const missingItems = turn.items.filter(
            (item) =>
              !knownItemIds.has(item.id) &&
              !(item.type === "userMessage" && hasUserAlready),
          );
          if (missingItems.length > 0) {
            const scope = turnScope(turn.id);
            for (const item of missingItems) {
              knownItemIds.add(item.id);
              eventInputs.push({
                threadId: input.threadId,
                environmentId: input.environmentId,
                providerThreadId: input.providerThreadId,
                scope,
                type: "item/completed",
                data: {
                  providerThreadId: input.providerThreadId,
                  item: normalizeImportedEventItem(item),
                },
              });
            }
            eventInputs.push({
              threadId: input.threadId,
              environmentId: input.environmentId,
              providerThreadId: input.providerThreadId,
              scope,
              type: "turn/completed",
              data: {
                providerThreadId: input.providerThreadId,
                status: turn.status,
              },
            });
            addedItems += missingItems.length;
          }
          continue;
        }

        if (turnFingerprint !== null) {
          const matchIdx = existingTurnFingerprints.indexOf(
            turnFingerprint,
            fingerprintCursor,
          );
          if (matchIdx >= 0) {
            fingerprintCursor = matchIdx + 1;
            continue;
          }
        }

        existingTurnIds.add(turn.id);
        const scope = turnScope(turn.id);
        eventInputs.push({
          threadId: input.threadId,
          environmentId: input.environmentId,
          providerThreadId: input.providerThreadId,
          scope,
          type: "turn/started",
          data: {
            providerThreadId: input.providerThreadId,
          },
        });
        for (const item of turn.items) {
          eventInputs.push({
            threadId: input.threadId,
            environmentId: input.environmentId,
            providerThreadId: input.providerThreadId,
            scope,
            type: "item/completed",
            data: {
              providerThreadId: input.providerThreadId,
              item: normalizeImportedEventItem(item),
            },
          });
        }
        eventInputs.push({
          threadId: input.threadId,
          environmentId: input.environmentId,
          providerThreadId: input.providerThreadId,
          scope,
          type: "turn/completed",
          data: {
            providerThreadId: input.providerThreadId,
            status: turn.status,
          },
        });
        addedTurns += 1;
        addedItems += turn.items.length;
      }

      const sequences =
        eventInputs.length > 0
          ? appendStoredThreadEventsInTransaction(tx, eventInputs)
          : [];

      const incomingUpdatedAt =
        Number.isFinite(input.updatedAt) && input.updatedAt > 0
          ? Math.floor(input.updatedAt)
          : existingThread.updatedAt;
      const nextUpdatedAt = Math.max(
        existingThread.updatedAt,
        incomingUpdatedAt,
      );

      const candidateTitle =
        typeof input.title === "string" && input.title.trim().length > 0
          ? input.title.trim()
          : null;
      const canUpdateTitle =
        candidateTitle !== null &&
        candidateTitle !== existingThread.title &&
        (existingThread.title === null ||
          existingThread.title === existingThread.titleFallback);
      const nextTitle = canUpdateTitle ? candidateTitle : existingThread.title;
      const nextTitleFallback =
        existingThread.titleFallback ?? input.titleFallback;
      const titleChanged = nextTitle !== existingThread.title;
      const updatedAtChanged = nextUpdatedAt > existingThread.updatedAt;
      const statusCleared =
        (addedTurns > 0 || addedItems > 0) &&
        existingThread.status === "error" &&
        existingThread.failureKind !== "provisioning";
      const metadataChanged =
        addedTurns > 0 ||
        addedItems > 0 ||
        titleChanged ||
        updatedAtChanged ||
        statusCleared;

      if (metadataChanged) {
        const nextLastReadAt =
          addedTurns > 0 || addedItems > 0
            ? Math.max(existingThread.lastReadAt ?? 0, nextUpdatedAt)
            : existingThread.lastReadAt;
        tx.update(threads)
          .set({
            title: nextTitle,
            titleFallback: nextTitleFallback,
            updatedAt: nextUpdatedAt,
            lastReadAt: nextLastReadAt,
            ...(statusCleared
              ? {
                  status: "idle" as const,
                  failureKind: null,
                  statusChangedAt: Date.now(),
                }
              : {}),
          })
          .where(eq(threads.id, input.threadId))
          .run();

        if (titleChanged) {
          upsertThreadTitleSearchSegments(tx, {
            threadId: input.threadId,
            title: nextTitle,
            titleFallback: nextTitleFallback,
            updatedAt: nextUpdatedAt,
          });
        }
      }

      return {
        found: true as const,
        addedTurns,
        addedItems,
        updatedTitle: titleChanged ? nextTitle : null,
        updatedAt: nextUpdatedAt,
        titleChanged,
        statusCleared,
        metadataChanged,
        lastSequence: sequences.at(-1) ?? 0,
        eventTypes: [...new Set(eventInputs.map((entry) => entry.type))],
      };
    },
    { behavior: "immediate" },
  );

  if (outcome.found) {
    if (outcome.lastSequence > 0) {
      notifier.notifyThread(input.threadId, ["events-appended"], {
        eventTypes: outcome.eventTypes,
        timelineSequence: outcome.lastSequence,
      });
    }
    if (outcome.titleChanged) {
      notifier.notifyThread(input.threadId, ["title-changed"], {
        projectId: input.projectId,
      });
    }
    if (outcome.statusCleared) {
      notifier.notifyThread(input.threadId, ["status-changed"], {
        projectId: input.projectId,
      });
    }
    if (outcome.metadataChanged) {
      notifier.notifyProject(input.projectId, ["threads-changed"]);
    }
  }

  return {
    threadId: input.threadId,
    addedTurns: outcome.addedTurns,
    addedItems: outcome.addedItems,
    updatedTitle: outcome.updatedTitle,
    updatedAt: outcome.updatedAt,
    upToDate:
      outcome.addedTurns === 0 &&
      outcome.addedItems === 0 &&
      !outcome.titleChanged,
  };
}
