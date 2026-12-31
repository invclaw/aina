import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BbPluginApi,
  MessageDispatchHookContext,
  PluginAgentToolResult,
} from "@get-bb/plugin-sdk";

type ThreadSpawnArgs = Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0];

function parseToolJson(result: PluginAgentToolResult): Record<string, unknown> {
  if (typeof result === "string") {
    return JSON.parse(result) as Record<string, unknown>;
  }
  const first = result.content[0];
  const text = first?.type === "text" ? first.text : "{}";
  return JSON.parse(text) as Record<string, unknown>;
}
import {
  createFakePluginHost,
  experimental_scanPublicSdkOnly,
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import {
  APPROVAL_RENDERER_ID,
  configurationViewSchema,
  PLUGIN_ID,
  type PolicyConfig,
} from "./contracts.js";
import { DEFAULT_GLOBAL_POLICY } from "./policy.js";
import plugin from "./server.js";
import { POLICY_CONFIG_KEY } from "./store.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type RunningThread = Awaited<
  ReturnType<BbPluginApi["sdk"]["threads"]["listRunning"]>
>[number];

interface SetupOptions {
  config?: PolicyConfig;
  running?: RunningThread[];
  providers?: Array<{ id: string }>;
  ancestorsByThreadId?: Record<string, string[]>;
  threadsById?: Record<string, ReturnType<typeof makeThreadResponse>>;
  requestInputHandler?: (request: {
    threadId: string;
    rendererId: string;
    payload: unknown;
  }) => Promise<
    | { outcome: "submitted"; value: unknown }
    | { outcome: "cancelled"; reason: "user" | "timeout" }
  >;
  dispatchOnSpawn?: boolean;
}

async function setup(options: SetupOptions = {}) {
  let spawnCounter = 0;
  const threads = new Map<string, ReturnType<typeof makeThreadResponse>>();
  const ancestors = new Map<string, string[]>(
    Object.entries(options.ancestorsByThreadId ?? {}),
  );
  const runningList: RunningThread[] = [...(options.running ?? [])];
  const outputs = new Map<string, string>();
  const sentMessages: Array<{ threadId: string; text: string }> = [];
  const stoppedIds: string[] = [];
  const archivedIds: string[] = [];
  const spawnCalls: ThreadSpawnArgs[] = [];

  const rootThread = makeThreadResponse({
    id: "thr_root",
    projectId: "proj_1",
    environmentId: "env_root",
    providerId: "provider-claude-code",
    parentThreadId: null,
    status: "active",
    title: "Root task",
  });
  threads.set(rootThread.id, rootThread);
  ancestors.set(rootThread.id, []);

  for (const [id, thread] of Object.entries(options.threadsById ?? {})) {
    threads.set(id, thread);
  }

  let dispatchHookRef:
    | ((
        ctx: MessageDispatchHookContext,
      ) => Promise<{ action: string; message?: string; reason?: string }>)
    | null = null;

  const fake = createFakePluginHost({
    pluginId: PLUGIN_ID,
    agentSkillIds: ["subthread-manager"],
    sdk: {
      projects: {
        list: async () => [{ id: "proj_1", name: "Aina" }] as never,
      },
      environments: {
        get: async ({ environmentId }) =>
          ({
            id: environmentId,
            hostId: "host_1",
            name: "main",
            path: "/repo",
          }) as never,
      },
      providers: {
        list: async () =>
          (options.providers ?? [
            { id: "provider-claude-code" },
            { id: "provider-codex" },
          ]) as never,
      },
      threads: {
        get: async ({ threadId }) => {
          const found = threads.get(threadId);
          if (found === undefined)
            throw new Error(`Unknown thread ${threadId}`);
          return found;
        },
        listRunning: async () => [...runningList],
        experimental_listAncestors: async ({ threadIds }) => ({
          threads: threadIds
            .filter((id) => ancestors.has(id))
            .map((id) => ({
              threadId: id,
              ancestorIds: ancestors.get(id) ?? [],
            })),
        }),
        spawn: async (args) => {
          spawnCalls.push(args);
          spawnCounter += 1;
          const id = `thr_child_${spawnCounter}`;
          const parentId = args.parentThreadId ?? null;
          const parentAncestors =
            parentId === null ? [] : (ancestors.get(parentId) ?? []);
          ancestors.set(
            id,
            parentId === null ? [] : [parentId, ...parentAncestors],
          );
          const created = makeThreadResponse({
            id,
            projectId: args.projectId,
            environmentId:
              args.environment.type === "reuse"
                ? args.environment.environmentId
                : `env_${id}`,
            providerId: args.providerId ?? "provider-claude-code",
            parentThreadId: parentId,
            status: "pending",
            title: args.title ?? `Child ${spawnCounter}`,
          });
          threads.set(id, created);

          if (options.dispatchOnSpawn && dispatchHookRef !== null) {
            const decision = await dispatchHookRef(
              makeMessageDispatchHookContext({
                thread: { id, status: "pending", title: created.title },
                project: { id: args.projectId },
                parentThreadId: parentId,
                origin: "plugin",
                originPluginId: PLUGIN_ID,
                initiator: "agent",
                senderThreadId: parentId,
                experimental_submission: args.pluginSubmission ?? null,
              }),
            );
            if (decision.action === "reject") {
              throw new Error(decision.message ?? "dispatch_rejected");
            }
            if (decision.action === "proceed") {
              created.status = "active";
              runningList.push({ id, hostId: "host_1" });
            }
          }
          return created;
        },
        send: async (args) => {
          const text = args.input
            .filter((block) => block.type === "text")
            .map((block) => block.text)
            .join("\n");
          sentMessages.push({ threadId: args.threadId, text });
          return { delivery: "sent", messageSequence: 1 } as never;
        },
        output: async ({ threadId }) =>
          ({
            output: outputs.get(threadId) ?? "",
          }) as never,
        stop: async ({ threadId }) => {
          stoppedIds.push(threadId);
          const idx = runningList.findIndex((item) => item.id === threadId);
          if (idx >= 0) runningList.splice(idx, 1);
          const thread = threads.get(threadId);
          if (thread !== undefined) thread.status = "idle";
          return { ok: true, status: "idle" } as never;
        },
        archive: async ({ threadId }) => {
          archivedIds.push(threadId);
          const thread = threads.get(threadId);
          if (thread !== undefined) thread.archivedAt = Date.now();
          return { ok: true, archivedThreadIds: [threadId] } as never;
        },
      },
    },
  });

  if (options.requestInputHandler !== undefined) {
    vi.spyOn(fake.bb.ui, "requestInput").mockImplementation(
      (request) =>
        options.requestInputHandler!({
          threadId: request.threadId,
          rendererId: request.rendererId,
          payload: request.payload,
        }) as never,
    );
  }

  if (options.config !== undefined) {
    await fake.bb.storage.kv.set(POLICY_CONFIG_KEY, options.config);
  }

  await plugin(fake.bb);
  const hook = fake.harness.registrations.hooks["message.dispatch"];
  if (hook === null)
    throw new Error("message.dispatch hook was not registered");
  dispatchHookRef = async (ctx) => (await hook(ctx)) as never;

  return {
    ...fake,
    hook,
    threads,
    ancestors,
    runningList,
    outputs,
    sentMessages,
    stoppedIds,
    archivedIds,
    spawnCalls,
  };
}

describe("public SDK boundary", () => {
  it("uses only public SDK and forkable registry imports", () => {
    const scan = experimental_scanPublicSdkOnly(packageRoot, {
      allow: [
        /^react$/u,
        /^@testing-library\/react$/u,
        /^vitest\/config$/u,
        /^@\//u,
      ],
    });
    const pluginViolations = scan.violations.filter(
      (item) =>
        !item.file.startsWith("components/") && !item.file.startsWith("lib/"),
    );
    expect(pluginViolations).toEqual([]);
    expect(
      scan.privateDependencies.filter(
        (dep) => dep !== "@bb/plugin-build" && dep !== "@bb/shared-ui",
      ),
    ).toEqual([]);
  });
});

describe("dynamic agent configuration", () => {
  it("contributes nothing when effective mode is off", async () => {
    const { harness } = await setup({
      config: {
        global: { ...DEFAULT_GLOBAL_POLICY, mode: "off" },
        projectOverrides: [],
        threadOverrides: [],
      },
    });
    const config = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "thr_root", parentThreadId: null },
        project: { id: "proj_1" },
      }),
    );
    expect(config.tools).toEqual([]);
    expect(config.skills).toEqual([]);
    expect(config.instructions).toBeNull();
  });

  it("exposes tools on root threads and withholds spawn tools at maxDepth", async () => {
    const { harness } = await setup({
      config: {
        global: { ...DEFAULT_GLOBAL_POLICY, mode: "auto", maxDepth: 1 },
        projectOverrides: [],
        threadOverrides: [],
      },
    });

    const rootConfig = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "thr_root", parentThreadId: null },
        project: { id: "proj_1" },
      }),
    );
    expect(rootConfig.tools.map((tool) => tool.name)).toEqual([
      "subthread_spawn",
      "subthread_batch_spawn",
      "subthread_status",
      "subthread_stop",
    ]);
    expect(rootConfig.skills).toEqual(["subthread-manager"]);
    expect(rootConfig.instructions).toContain("Autonomous mode is active");

    const childConfig = await harness.behavior.resolveAgentConfiguration(
      makePluginAgentConfigurationContext({
        thread: { id: "thr_child_1", parentThreadId: "thr_root" },
        project: { id: "proj_1" },
      }),
    );
    expect(childConfig.tools).toEqual([]);
    expect(childConfig.skills).toEqual([]);
    expect(childConfig.instructions).toContain(
      "maximum delegation depth (1/1)",
    );
  });
});

describe("role routing, approval flow, and batch summaries", () => {
  it("routes research, implement, and review roles with isolation and alternate provider", async () => {
    const { harness, spawnCalls } = await setup({
      config: {
        global: { ...DEFAULT_GLOBAL_POLICY, mode: "auto" },
        projectOverrides: [],
        threadOverrides: [],
      },
      dispatchOnSpawn: true,
    });

    const raw = await harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Explore, implement, review",
        tasks: [
          {
            title: "Audit API",
            prompt: "Inspect endpoints",
            role: "research",
          },
          {
            title: "Implement cache",
            prompt: "Add LRU cache",
            role: "implement",
          },
          {
            title: "Review patch",
            prompt: "Review diff",
            role: "review",
          },
        ],
      },
      { threadId: "thr_root", projectId: "proj_1" },
    );
    const parsed = parseToolJson(raw);
    expect(parsed.ok).toBe(true);
    expect(parsed.spawned).toHaveLength(3);
    expect(spawnCalls[0]?.environment).toEqual({
      type: "reuse",
      environmentId: "env_root",
    });
    expect(spawnCalls[0]?.prompt).toContain("work read-only");
    expect(spawnCalls[1]?.environment).toEqual({
      type: "host",
      hostId: "host_1",
      workspace: {
        type: "managed-worktree",
        baseBranch: { kind: "default" },
      },
    });
    expect(spawnCalls[2]?.providerId).toBe("provider-codex");
    expect(spawnCalls[2]?.parentNotifications).toBe("stuck");
  });

  it("supports subset approval and full decline in ask mode", async () => {
    const approvalRequests: Array<{ rendererId: string; payload: unknown }> =
      [];
    const { harness, spawnCalls } = await setup({
      config: {
        global: { ...DEFAULT_GLOBAL_POLICY, mode: "ask" },
        projectOverrides: [],
        threadOverrides: [],
      },
      dispatchOnSpawn: true,
      requestInputHandler: async (request) => {
        approvalRequests.push({
          rendererId: request.rendererId,
          payload: request.payload,
        });
        return {
          outcome: "submitted",
          value: { decision: "approve", approvedIndices: [0, 2] },
        };
      },
    });

    const result = await harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Three subtasks",
        tasks: [
          { title: "One", prompt: "First", role: "research" },
          { title: "Two", prompt: "Second", role: "research" },
          { title: "Three", prompt: "Third", role: "research" },
        ],
      },
      { threadId: "thr_root", projectId: "proj_1" },
    );
    expect(approvalRequests).toHaveLength(1);
    expect(approvalRequests[0]?.rendererId).toBe(APPROVAL_RENDERER_ID);
    const body = parseToolJson(result);
    expect(body.ok).toBe(true);
    expect(body.spawned).toHaveLength(2);
    expect(spawnCalls.map((call) => call.title)).toEqual(["One", "Three"]);
  });

  it("delivers one consolidated summary when all children in a batch settle", async () => {
    const { harness, sentMessages, stoppedIds, archivedIds } = await setup({
      config: {
        global: {
          ...DEFAULT_GLOBAL_POLICY,
          mode: "auto",
          completionCleanup: "archive",
        },
        projectOverrides: [],
        threadOverrides: [],
      },
      dispatchOnSpawn: true,
    });

    await harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Parallel checks",
        aggregation: "batch",
        tasks: [
          { title: "Check A", prompt: "Check A", role: "research" },
          { title: "Check B", prompt: "Check B", role: "research" },
        ],
      },
      { threadId: "thr_root", projectId: "proj_1" },
    );

    await harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({
        id: "thr_child_1",
        parentThreadId: "thr_root",
        projectId: "proj_1",
      }),
      lastAssistantText: "A looks clean.",
    });
    expect(sentMessages).toHaveLength(0);
    expect(archivedIds).toEqual(["thr_child_1"]);
    expect(stoppedIds).toEqual(["thr_child_1"]);

    await harness.behavior.emitThreadEvent("thread.failed", {
      thread: makeThreadResponse({
        id: "thr_child_2",
        parentThreadId: "thr_root",
        projectId: "proj_1",
      }),
      error: "Command exited 1",
    });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]?.threadId).toBe("thr_root");
    expect(sentMessages[0]?.text).toContain("1 completed, 1 failed/other of 2");
    expect(sentMessages[0]?.text).toContain("@thread:thr_child_1");
    expect(sentMessages[0]?.text).toContain("A looks clean.");
    expect(sentMessages[0]?.text).toContain("@thread:thr_child_2");
    expect(sentMessages[0]?.text).toContain("Command exited 1");
    expect(archivedIds).toEqual(["thr_child_1"]);
  });
});

describe("message.dispatch admission gate", () => {
  it("blocks unapproved CLI child spawns and forged originPluginId in ask mode, while allowing user messages", async () => {
    const { hook } = await setup({
      config: {
        global: { ...DEFAULT_GLOBAL_POLICY, mode: "ask" },
        projectOverrides: [],
        threadOverrides: [],
      },
      ancestorsByThreadId: {
        thr_rogue: ["thr_root"],
      },
    });

    const rawCli = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_rogue", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        origin: "cli",
        originPluginId: null,
        initiator: "agent",
      }),
    );
    expect(rawCli.action).toBe("reject");

    const forged = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_rogue", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        origin: "plugin",
        originPluginId: PLUGIN_ID,
        initiator: "agent",
        experimental_submission: {
          pluginId: PLUGIN_ID,
          data: { approvalNonce: "forged-nonce" },
        },
      }),
    );
    expect(forged.action).toBe("reject");

    const humanMessage = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_rogue", status: "idle" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        initiator: "user",
      }),
    );
    expect(humanMessage).toEqual({ action: "proceed" });
  });

  it("enforces maxDepth, maxTotalChildren, and per-tree concurrency wait + recheck", async () => {
    const { hook, harness, runningList } = await setup({
      config: {
        global: {
          ...DEFAULT_GLOBAL_POLICY,
          mode: "auto",
          maxDepth: 1,
          maxConcurrentChildren: 1,
          maxTotalChildren: 2,
        },
        projectOverrides: [],
        threadOverrides: [],
      },
      ancestorsByThreadId: {
        thr_c1: ["thr_root"],
        thr_c2: ["thr_root"],
        thr_c3: ["thr_root"],
        thr_grandchild: ["thr_c1", "thr_root"],
      },
    });

    const deep = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_grandchild", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_c1",
        initiator: "agent",
      }),
    );
    expect(deep.action).toBe("reject");

    const c1 = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_c1", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        initiator: "agent",
      }),
    );
    expect(c1).toEqual({ action: "proceed" });
    runningList.push({ id: "thr_c1", hostId: "host_1" });

    const c2Wait = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_c2", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        initiator: "agent",
      }),
    );
    expect(c2Wait.action).toBe("wait");

    runningList.length = 0;
    await harness.behavior.emitThreadEvent("thread.idle", {
      thread: makeThreadResponse({
        id: "thr_c1",
        parentThreadId: "thr_root",
        projectId: "proj_1",
      }),
      lastAssistantText: "done",
    });

    const c2Proceed = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_c2", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        initiator: "agent",
      }),
    );
    expect(c2Proceed).toEqual({ action: "proceed" });

    const c3Reject = await hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_c3", status: "pending" },
        project: { id: "proj_1" },
        parentThreadId: "thr_root",
        initiator: "agent",
      }),
    );
    expect(c3Reject.action).toBe("reject");
  });
});

describe("CLI parity and tamper resistance", () => {
  it("allows user CLI policy updates and blocks agent-thread self-escalation", async () => {
    const { harness } = await setup();

    const blocked = await harness.behavior.runCli(
      ["policy", "set", "--scope", "global", "--mode", "auto", "--json"],
      { threadId: "thr_root", projectId: "proj_1" },
    );
    expect(blocked.exitCode).not.toBe(0);
    expect(JSON.parse(blocked.stdout).error.code).toBe(
      "agent_policy_mutation_forbidden",
    );

    const updated = await harness.behavior.runCli([
      "policy",
      "set",
      "--scope",
      "global",
      "--mode",
      "auto",
      "--max-concurrent",
      "4",
      "--json",
    ]);
    expect(updated.exitCode).toBe(0);
    expect(JSON.parse(updated.stdout)).toMatchObject({
      mode: "auto",
      maxConcurrentChildren: 4,
    });

    const status = await harness.behavior.runCli(["status", "--json"], {
      threadId: "thr_root",
      projectId: "proj_1",
    });
    expect(status.exitCode).toBe(0);
    expect(JSON.parse(status.stdout).effectivePolicy.mode).toBe("auto");
  });

  it("prunes thread overrides when a thread is deleted", async () => {
    const { harness } = await setup();
    await harness.behavior.callRpc("setThreadOverride", {
      threadId: "thr_root",
      override: { mode: "auto" },
    });

    let cfg = configurationViewSchema.parse(
      await harness.behavior.callRpc("getConfiguration", null),
    );
    expect(cfg.config.threadOverrides).toHaveLength(1);

    await harness.behavior.emitThreadEvent("thread.deleted", {
      thread: makeThreadResponse({ id: "thr_root", projectId: "proj_1" }),
    });

    cfg = configurationViewSchema.parse(
      await harness.behavior.callRpc("getConfiguration", null),
    );
    expect(cfg.config.threadOverrides).toHaveLength(0);
  });
});
