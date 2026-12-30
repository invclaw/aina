import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { threadScope, turnScope, type ClientTurnRequestId } from "@bb/domain";
import {
  appendStoredThreadEvent,
  createEnvironment,
  createImportedThreadWithEvents,
  createProject,
  createThread,
  getOwnerUserId,
  getThreadSyncCandidate,
  listSyncCandidateThreads,
  noopNotifier,
  syncImportedThreadEvents,
  upsertHost,
  type DbConnection,
  type ImportedTurnRecord,
} from "../src/index.js";
import { createMigratedConnection, listEvents } from "../src/testing.js";

const NATIVE_SESSION_ID = "native-live-1";

function nativeTurn(
  id: string,
  prompt: string,
  reply: string | null,
): ImportedTurnRecord {
  return {
    id,
    status: "completed",
    items: [
      {
        type: "userMessage",
        id: `${id}:user`,
        content: [{ type: "text", text: prompt }],
      },
      ...(reply === null
        ? []
        : [{ type: "agentMessage" as const, id: `${id}:agent`, text: reply }]),
    ],
  };
}

describe("syncing an imported thread that also ran turns in bb", () => {
  let db: DbConnection;

  beforeEach(() => {
    db = createMigratedConnection();
  });

  afterEach(() => {
    db.$client.close();
  });

  function seedWorkspace() {
    const host = upsertHost(db, noopNotifier, { name: "local-machine" });
    const { project } = createProject(db, noopNotifier, {
      name: "Demo Repo",
      source: { type: "local_path", hostId: host.id, path: "/workspace/demo" },
    });
    const environment = createEnvironment(db, noopNotifier, {
      projectId: project.id,
      hostId: host.id,
      path: "/workspace/demo",
      status: "ready",
      providerOwnsPath: false,
    });
    return { host, project, environment };
  }

  function seedImportedThread() {
    const workspace = seedWorkspace();
    const imported = createImportedThreadWithEvents(db, noopNotifier, {
      projectId: workspace.project.id,
      environmentId: workspace.environment.id,
      hostId: workspace.host.id,
      providerId: "test-agent",
      providerThreadId: NATIVE_SESSION_ID,
      createdByUserId: getOwnerUserId(db),
      title: null,
      titleFallback: "first prompt",
      createdAt: 1775000000000,
      updatedAt: 1775000010000,
      turns: [nativeTurn("native-1", "first prompt", "first reply")],
    });
    return { ...workspace, threadId: imported.threadId };
  }

  function runTurnInBb(args: {
    threadId: string;
    environmentId: string;
    turnId: string;
    requestId: ClientTurnRequestId;
    prompt: string;
    reply: string | null;
  }) {
    appendStoredThreadEvent(db, noopNotifier, {
      threadId: args.threadId,
      scope: threadScope(),
      type: "client/turn/requested",
      data: {
        direction: "outbound",
        source: "tell",
        initiator: "user",
        senderThreadId: null,
        requestId: args.requestId,
        input: [{ type: "text", text: args.prompt, mentions: [] }],
        target: { kind: "new-turn" },
        request: { method: "turn/start", params: {} },
        execution: {
          model: "test-model",
          reasoningLevel: "medium",
          permissionMode: "full",
          source: "client/turn/requested",
          serviceTier: "default",
        },
      },
    });
    const base = {
      threadId: args.threadId,
      environmentId: args.environmentId,
      providerThreadId: NATIVE_SESSION_ID,
      scope: turnScope(args.turnId),
    };
    appendStoredThreadEvent(db, noopNotifier, {
      ...base,
      type: "turn/started",
      data: { providerThreadId: NATIVE_SESSION_ID },
    });
    if (args.reply !== null) {
      appendStoredThreadEvent(db, noopNotifier, {
        ...base,
        type: "item/completed",
        data: {
          providerThreadId: NATIVE_SESSION_ID,
          item: {
            type: "agentMessage",
            id: `${args.turnId}-reply`,
            text: args.reply,
          },
        },
      });
    }
    appendStoredThreadEvent(db, noopNotifier, {
      ...base,
      type: "turn/completed",
      data: { providerThreadId: NATIVE_SESSION_ID, status: "completed" },
    });
  }

  function sync(
    seeded: {
      threadId: string;
      project: { id: string };
      environment: { id: string };
    },
    turns: ImportedTurnRecord[],
  ) {
    return syncImportedThreadEvents(db, noopNotifier, {
      threadId: seeded.threadId,
      projectId: seeded.project.id,
      environmentId: seeded.environment.id,
      providerThreadId: NATIVE_SESSION_ID,
      title: null,
      titleFallback: null,
      updatedAt: 1775000090000,
      turns,
    });
  }

  function storedReplies(threadId: string): string[] {
    return listEvents(db, { threadId })
      .filter((event) => event.type === "item/completed")
      .flatMap((event) => {
        const item: unknown = JSON.parse(event.data).item;
        return typeof item === "object" &&
          item !== null &&
          "type" in item &&
          item.type === "agentMessage" &&
          "text" in item &&
          typeof item.text === "string"
          ? [item.text]
          : [];
      });
  }

  it("does not append a turn that bb already ran, and keeps that decision on later syncs", () => {
    const seeded = seedImportedThread();
    runTurnInBb({
      threadId: seeded.threadId,
      environmentId: seeded.environment.id,
      turnId: "da12345678-t1",
      requestId: "creq_2222222222",
      prompt: "second prompt, sent from bb",
      reply: "second reply",
    });

    const native = [
      nativeTurn("native-1", "first prompt", "first reply"),
      nativeTurn(
        "native-2",
        "wrapped by the agent before it was stored",
        "second reply",
      ),
    ];
    const first = sync(seeded, native);
    expect(first.addedTurns).toBe(0);
    expect(storedReplies(seeded.threadId)).toEqual([
      "first reply",
      "second reply",
    ]);

    const second = sync(seeded, [
      native[0]!,
      nativeTurn("native-2", "rewritten prompt", "rewritten reply"),
      nativeTurn("native-3", "third prompt, sent outside bb", "third reply"),
    ]);
    expect(second.addedTurns).toBe(1);
    expect(storedReplies(seeded.threadId)).toEqual([
      "first reply",
      "second reply",
      "third reply",
    ]);
  });

  it("recognizes a bb turn without a reply by its prompt", () => {
    const seeded = seedImportedThread();
    runTurnInBb({
      threadId: seeded.threadId,
      environmentId: seeded.environment.id,
      turnId: "da12345678-t1",
      requestId: "creq_2222222222",
      prompt: "Interrupted   prompt",
      reply: null,
    });

    const result = sync(seeded, [
      nativeTurn("native-1", "first prompt", "first reply"),
      nativeTurn("native-2", "interrupted prompt", null),
    ]);

    expect(result.addedTurns).toBe(0);
    expect(result.upToDate).toBe(true);
  });

  it("appends only the outside turn when it sits between two bb turns with the same prompt", () => {
    const seeded = seedImportedThread();
    runTurnInBb({
      threadId: seeded.threadId,
      environmentId: seeded.environment.id,
      turnId: "da12345678-t1",
      requestId: "creq_2222222222",
      prompt: "continue",
      reply: "bb reply one",
    });
    runTurnInBb({
      threadId: seeded.threadId,
      environmentId: seeded.environment.id,
      turnId: "da12345678-t2",
      requestId: "creq_3333333333",
      prompt: "continue",
      reply: "bb reply two",
    });

    const result = sync(seeded, [
      nativeTurn("native-1", "first prompt", "first reply"),
      nativeTurn("native-2", "continue", "bb reply one"),
      nativeTurn("native-3", "continue", "outside reply"),
      nativeTurn("native-4", "continue", "bb reply two"),
    ]);

    expect(result.addedTurns).toBe(1);
    expect(storedReplies(seeded.threadId)).toEqual([
      "first reply",
      "bb reply one",
      "bb reply two",
      "outside reply",
    ]);
  });

  it("offers only imported threads for sync", () => {
    const seeded = seedImportedThread();
    const created = createThread(db, noopNotifier, {
      projectId: seeded.project.id,
      environmentId: seeded.environment.id,
      providerId: "test-agent",
      createdByUserId: getOwnerUserId(db),
    });
    appendStoredThreadEvent(db, noopNotifier, {
      threadId: created.id,
      environmentId: seeded.environment.id,
      providerThreadId: "native-created-in-bb",
      scope: threadScope(),
      type: "thread/identity",
      data: { providerThreadId: "native-created-in-bb" },
    });

    expect(
      listSyncCandidateThreads(db, {
        providerIds: ["test-agent"],
        hostIds: [seeded.host.id],
      }).map((candidate) => candidate.threadId),
    ).toEqual([seeded.threadId]);
    expect(
      listSyncCandidateThreads(db, {
        threadIds: [created.id, seeded.threadId],
        providerIds: ["test-agent"],
        hostIds: [seeded.host.id],
      }).map((candidate) => candidate.threadId),
    ).toEqual([seeded.threadId]);
    expect(getThreadSyncCandidate(db, created.id)).toBeNull();
  });
});
