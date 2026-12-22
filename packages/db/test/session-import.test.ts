import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendStoredThreadEvent,
  createEnvironment,
  createImportedThreadWithEvents,
  createProject,
  findImportedThreadsByProviderThreadIds,
  getLastStoredProviderThreadId,
  getOwnerUserId,
  getThread,
  getThreadSyncCandidate,
  listSyncCandidateThreads,
  noopNotifier,
  syncImportedThreadEvents,
  upsertHost,
  type DbConnection,
} from "../src/index.js";
import { turnScope } from "@bb/domain";
import { createMigratedConnection, listEvents } from "../src/testing.js";

describe("session import persistence and indexed duplicate lookup", () => {
  let db: DbConnection;

  beforeEach(() => {
    db = createMigratedConnection();
  });

  afterEach(() => {
    db.$client.close();
  });

  it("materializes imported thread events, resolves provider thread identity, and prevents duplicates", () => {
    const host = upsertHost(db, noopNotifier, { name: "local-machine" });
    const { project } = createProject(db, noopNotifier, {
      name: "Demo Repo",
      source: {
        type: "local_path",
        hostId: host.id,
        path: "/workspace/demo-repo",
      },
    });
    const env = createEnvironment(db, noopNotifier, {
      projectId: project.id,
      hostId: host.id,
      path: "/workspace/demo-repo",
      status: "ready",
      providerOwnsPath: false,
    });

    const ownerUserId = getOwnerUserId(db);
    const first = createImportedThreadWithEvents(db, noopNotifier, {
      projectId: project.id,
      environmentId: env.id,
      hostId: host.id,
      providerId: "test-agent",
      providerThreadId: "native-session-001",
      createdByUserId: ownerUserId,
      title: "Imported Conversation",
      titleFallback: "Fix failing test",
      createdAt: 1775000000000,
      updatedAt: 1775000060000,
      turns: [
        {
          id: "turn_1",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "msg_1",
              content: [{ type: "text", text: "Fix failing test" }],
            },
            {
              type: "agentMessage",
              id: "msg_2",
              text: "Fixed the test assertion.",
            },
          ],
        },
      ],
    });

    expect(first.alreadyImported).toBe(false);
    expect(first.projectId).toBe(project.id);

    const storedThread = getThread(db, first.threadId);
    expect(storedThread?.status).toBe("idle");
    expect(storedThread?.title).toBe("Imported Conversation");
    expect(storedThread?.createdAt).toBe(1775000000000);
    expect(storedThread?.updatedAt).toBe(1775000060000);
    expect(getLastStoredProviderThreadId(db, first.threadId)).toBe(
      "native-session-001",
    );

    const storedEvents = listEvents(db, { threadId: first.threadId });
    expect(storedEvents.map((e) => e.type)).toEqual([
      "thread/identity",
      "turn/started",
      "item/completed",
      "item/completed",
      "turn/completed",
    ]);

    const found = findImportedThreadsByProviderThreadIds(db, {
      hostId: host.id,
      providerId: "test-agent",
      providerThreadIds: ["native-session-001", "native-session-999"],
    });
    expect(found.get("native-session-001")).toEqual({
      threadId: first.threadId,
      projectId: project.id,
    });
    expect(found.has("native-session-999")).toBe(false);

    const second = createImportedThreadWithEvents(db, noopNotifier, {
      projectId: project.id,
      environmentId: env.id,
      hostId: host.id,
      providerId: "test-agent",
      providerThreadId: "native-session-001",
      createdByUserId: ownerUserId,
      title: "Duplicate Attempt",
      titleFallback: null,
      createdAt: 1775000000000,
      updatedAt: 1775000060000,
      turns: [],
    });
    expect(second).toEqual({
      threadId: first.threadId,
      projectId: project.id,
      alreadyImported: true,
    });
  });

  it("lists sync candidates, incrementally appends new turns and missing items, deduplicates BB turns, and is idempotent", () => {
    const host = upsertHost(db, noopNotifier, { name: "local-machine" });
    const { project } = createProject(db, noopNotifier, {
      name: "Sync Repo",
      source: {
        type: "local_path",
        hostId: host.id,
        path: "/workspace/sync-repo",
      },
    });
    const env = createEnvironment(db, noopNotifier, {
      projectId: project.id,
      hostId: host.id,
      path: "/workspace/sync-repo",
      status: "ready",
      providerOwnsPath: false,
    });
    const ownerUserId = getOwnerUserId(db);

    const created = createImportedThreadWithEvents(db, noopNotifier, {
      projectId: project.id,
      environmentId: env.id,
      hostId: host.id,
      providerId: "test-agent",
      providerThreadId: "native-sync-1",
      createdByUserId: ownerUserId,
      title: null,
      titleFallback: "Initial question",
      createdAt: 1775000000000,
      updatedAt: 1775000010000,
      turns: [
        {
          id: "turn_1",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_1:user:0",
              content: [{ type: "text", text: "Initial question" }],
            },
          ],
        },
      ],
    });

    const listedAll = listSyncCandidateThreads(db, {
      providerIds: ["test-agent"],
      hostIds: [host.id],
    });
    expect(listedAll).toHaveLength(1);
    expect(listedAll[0]?.threadId).toBe(created.threadId);
    expect(listedAll[0]?.providerThreadId).toBe("native-sync-1");

    const listedTargeted = listSyncCandidateThreads(db, {
      threadIds: [created.threadId],
      providerIds: ["test-agent"],
      hostIds: [host.id],
    });
    expect(listedTargeted).toHaveLength(1);

    const singleCandidate = getThreadSyncCandidate(db, created.threadId);
    expect(singleCandidate?.providerThreadId).toBe("native-sync-1");

    appendStoredThreadEvent(db, noopNotifier, {
      threadId: created.threadId,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      scope: turnScope("bb_turn_2"),
      type: "turn/started",
      data: { providerThreadId: "native-sync-1" },
    });
    appendStoredThreadEvent(db, noopNotifier, {
      threadId: created.threadId,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      scope: turnScope("bb_turn_2"),
      type: "item/completed",
      data: {
        providerThreadId: "native-sync-1",
        item: {
          type: "userMessage",
          id: "bb_msg_user_2",
          content: [{ type: "text", text: "Sent from BB" }],
        },
      },
    });
    appendStoredThreadEvent(db, noopNotifier, {
      threadId: created.threadId,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      scope: turnScope("bb_turn_2"),
      type: "item/completed",
      data: {
        providerThreadId: "native-sync-1",
        item: {
          type: "agentMessage",
          id: "bb_msg_agent_2",
          text: "Reply in BB",
        },
      },
    });
    appendStoredThreadEvent(db, noopNotifier, {
      threadId: created.threadId,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      scope: turnScope("bb_turn_2"),
      type: "turn/completed",
      data: { providerThreadId: "native-sync-1", status: "completed" },
    });

    const synced = syncImportedThreadEvents(db, noopNotifier, {
      threadId: created.threadId,
      projectId: project.id,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      title: "Synced Title",
      titleFallback: "Initial question",
      updatedAt: 1775000090000,
      turns: [
        {
          id: "turn_1",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_1:user:0",
              content: [{ type: "text", text: "Initial question" }],
            },
            {
              type: "agentMessage",
              id: "turn_1:agent:1",
              text: "Late reply finished in native client",
            },
          ],
        },
        {
          id: "turn_2",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_2:user:0",
              content: [{ type: "text", text: "Sent   from   BB" }],
            },
            {
              type: "agentMessage",
              id: "turn_2:agent:1",
              text: "Reply in BB",
            },
          ],
        },
        {
          id: "turn_3",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_3:user:0",
              content: [{ type: "text", text: "Follow up in external agent" }],
            },
            {
              type: "agentMessage",
              id: "turn_3:agent:1",
              text: "External agent response",
            },
          ],
        },
      ],
    });

    expect(synced.addedTurns).toBe(1);
    expect(synced.addedItems).toBe(3);
    expect(synced.updatedTitle).toBe("Synced Title");
    expect(synced.updatedAt).toBe(1775000090000);
    expect(synced.upToDate).toBe(false);

    const updatedThread = getThread(db, created.threadId);
    expect(updatedThread?.title).toBe("Synced Title");
    expect(updatedThread?.updatedAt).toBe(1775000090000);

    const eventsAfterSync = listEvents(db, { threadId: created.threadId });
    const completedItemTexts = eventsAfterSync
      .filter((event) => event.type === "item/completed")
      .map((event) => {
        const data = JSON.parse(event.data) as {
          item?: {
            type: string;
            text?: string;
            content?: Array<{ text?: string }>;
          };
        };
        if (data.item?.type === "userMessage") {
          return data.item.content?.[0]?.text ?? "";
        }
        return data.item?.text ?? "";
      });
    expect(completedItemTexts).toEqual([
      "Initial question",
      "Sent from BB",
      "Reply in BB",
      "Late reply finished in native client",
      "Follow up in external agent",
      "External agent response",
    ]);

    const secondSync = syncImportedThreadEvents(db, noopNotifier, {
      threadId: created.threadId,
      projectId: project.id,
      environmentId: env.id,
      providerThreadId: "native-sync-1",
      title: "Synced Title",
      titleFallback: "Initial question",
      updatedAt: 1775000090000,
      turns: [
        {
          id: "turn_1",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_1:user:0",
              content: [{ type: "text", text: "Initial question" }],
            },
            {
              type: "agentMessage",
              id: "turn_1:agent:1",
              text: "Late reply finished in native client",
            },
          ],
        },
        {
          id: "turn_2",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_2:user:0",
              content: [{ type: "text", text: "Sent from BB" }],
            },
            {
              type: "agentMessage",
              id: "turn_2:agent:1",
              text: "Reply in BB",
            },
          ],
        },
        {
          id: "turn_3",
          status: "completed",
          items: [
            {
              type: "userMessage",
              id: "turn_3:user:0",
              content: [{ type: "text", text: "Follow up in external agent" }],
            },
            {
              type: "agentMessage",
              id: "turn_3:agent:1",
              text: "External agent response",
            },
          ],
        },
      ],
    });
    expect(secondSync.addedTurns).toBe(0);
    expect(secondSync.addedItems).toBe(0);
    expect(secondSync.upToDate).toBe(true);

    db.$client
      .prepare("UPDATE threads SET status = 'error' WHERE id = ?")
      .run(created.threadId);
    const notifiedChanges: string[] = [];
    const recoveredSync = syncImportedThreadEvents(
      db,
      {
        ...noopNotifier,
        notifyThread: (_id, changes) => {
          notifiedChanges.push(...changes);
        },
      },
      {
        threadId: created.threadId,
        projectId: project.id,
        environmentId: env.id,
        providerThreadId: "native-sync-1",
        title: "Synced Title",
        titleFallback: "Initial question",
        updatedAt: 1775000120000,
        turns: [
          {
            id: "turn_4",
            status: "completed",
            items: [
              {
                type: "userMessage",
                id: "turn_4:user:0",
                content: [{ type: "text", text: "Recovered externally" }],
              },
              {
                type: "agentMessage",
                id: "turn_4:agent:1",
                text: "External recovery reply",
              },
            ],
          },
        ],
      },
    );
    expect(recoveredSync.addedTurns).toBe(1);
    expect(getThread(db, created.threadId)?.status).toBe("idle");
    expect(notifiedChanges).toContain("status-changed");
  });
});
