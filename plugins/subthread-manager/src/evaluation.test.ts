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
  makeMessageDispatchHookContext,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { describe, expect, it } from "vitest";
import { PLUGIN_ID, type PolicyConfig } from "./contracts.js";
import { DEFAULT_GLOBAL_POLICY } from "./policy.js";
import plugin from "./server.js";
import { POLICY_CONFIG_KEY } from "./store.js";

describe("subthread-manager Tier 2 evaluation benchmarks", () => {
  async function createScenarioHarness(config: PolicyConfig) {
    let seq = 0;
    const threads = new Map<string, ReturnType<typeof makeThreadResponse>>();
    const ancestors = new Map<string, string[]>();
    const running: Array<{ id: string; hostId: string }> = [];
    const outputs = new Map<string, string>();
    const parentWakeups: Array<{ threadId: string; text: string }> = [];
    const spawns: ThreadSpawnArgs[] = [];
    let peakConcurrency = 0;
    let queuedCount = 0;

    threads.set(
      "thr_root",
      makeThreadResponse({
        id: "thr_root",
        projectId: "proj_eval",
        environmentId: "env_root",
        providerId: "provider-claude-code",
        parentThreadId: null,
        status: "active",
        title: "Evaluation root",
      }),
    );
    ancestors.set("thr_root", []);

    let activeHook:
      | ((
          ctx: MessageDispatchHookContext,
        ) => Promise<{ action: string; message?: string; reason?: string }>)
      | null = null;

    const fake = createFakePluginHost({
      pluginId: PLUGIN_ID,
      agentSkillIds: ["subthread-manager"],
      sdk: {
        projects: {
          list: async () => [{ id: "proj_eval", name: "Eval" }] as never,
        },
        environments: {
          get: async ({ environmentId }) =>
            ({
              id: environmentId,
              hostId: "host_eval",
              name: "main",
              path: "/eval",
            }) as never,
        },
        providers: {
          list: async () =>
            [{ id: "provider-claude-code" }, { id: "provider-codex" }] as never,
        },
        threads: {
          get: async ({ threadId }) => {
            const thread = threads.get(threadId);
            if (thread === undefined) throw new Error(`Missing ${threadId}`);
            return thread;
          },
          listRunning: async () => [...running],
          experimental_listAncestors: async ({ threadIds }) => ({
            threads: threadIds
              .filter((id) => ancestors.has(id))
              .map((id) => ({
                threadId: id,
                ancestorIds: ancestors.get(id) ?? [],
              })),
          }),
          spawn: async (args) => {
            spawns.push(args);
            seq += 1;
            const id = `thr_worker_${seq}`;
            const parentId = args.parentThreadId ?? null;
            ancestors.set(
              id,
              parentId === null
                ? []
                : [parentId, ...(ancestors.get(parentId) ?? [])],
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
              title: args.title ?? id,
            });
            threads.set(id, created);

            if (activeHook !== null) {
              const decision = await activeHook(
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
              if (decision.action === "proceed") {
                created.status = "active";
                running.push({ id, hostId: "host_eval" });
                peakConcurrency = Math.max(peakConcurrency, running.length);
              } else if (decision.action === "wait") {
                queuedCount += 1;
              } else {
                throw new Error(decision.message ?? "rejected");
              }
            }
            return created;
          },
          send: async (args) => {
            const text = args.input
              .filter((block) => block.type === "text")
              .map((block) => block.text)
              .join("\n");
            parentWakeups.push({ threadId: args.threadId, text });
            return { delivery: "sent", messageSequence: 1 } as never;
          },
          output: async ({ threadId }) =>
            ({ output: outputs.get(threadId) ?? "" }) as never,
          stop: async ({ threadId }) => {
            const idx = running.findIndex((item) => item.id === threadId);
            if (idx >= 0) running.splice(idx, 1);
            return { ok: true, status: "idle" } as never;
          },
          archive: async ({ threadId }) => {
            const thread = threads.get(threadId);
            if (thread !== undefined) thread.archivedAt = Date.now();
            return { ok: true, archivedThreadIds: [threadId] } as never;
          },
        },
      },
    });

    await fake.bb.storage.kv.set(POLICY_CONFIG_KEY, config);
    await plugin(fake.bb);
    const bindHook = () => {
      const registered = fake.harness.registrations.hooks["message.dispatch"];
      if (registered === null) throw new Error("missing dispatch hook");
      activeHook = async (ctx) => (await registered(ctx)) as never;
      return registered;
    };
    const hook = bindHook();

    return {
      ...fake,
      hook,
      bindHook,
      threads,
      ancestors,
      running,
      outputs,
      parentWakeups,
      spawns,
      metrics: () => ({
        peakConcurrency,
        queuedCount,
        parentWakeups: parentWakeups.length,
      }),
    };
  }

  it("S1: off mode introduces zero tools, zero instructions, and zero manual spawn interference", async () => {
    const scenario = await createScenarioHarness({
      global: { ...DEFAULT_GLOBAL_POLICY, mode: "off" },
      projectOverrides: [],
      threadOverrides: [],
    });

    const configured =
      await scenario.harness.behavior.resolveAgentConfiguration(
        makePluginAgentConfigurationContext({
          thread: { id: "thr_root", parentThreadId: null },
          project: { id: "proj_eval" },
        }),
      );
    expect(configured.tools).toHaveLength(0);
    expect(configured.instructions).toBeNull();

    scenario.ancestors.set("thr_manual", ["thr_root"]);
    const decision = await scenario.hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_manual", status: "pending" },
        project: { id: "proj_eval" },
        parentThreadId: "thr_root",
        initiator: "agent",
      }),
    );
    expect(decision).toEqual({ action: "proceed" });
  });

  it("S2: parallel exploration enforces concurrency cap and cuts parent wakeups by >= 66%", async () => {
    const scenario = await createScenarioHarness({
      global: {
        ...DEFAULT_GLOBAL_POLICY,
        mode: "auto",
        maxConcurrentChildren: 2,
        aggregation: "batch",
      },
      projectOverrides: [],
      threadOverrides: [],
    });

    const result = await scenario.harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Explore 3 modules",
        tasks: [
          { title: "Auth module", prompt: "Inspect auth", role: "research" },
          { title: "DB module", prompt: "Inspect db", role: "research" },
          { title: "UI module", prompt: "Inspect ui", role: "research" },
        ],
      },
      { threadId: "thr_root", projectId: "proj_eval" },
    );
    expect(parseToolJson(result).spawned).toHaveLength(3);
    expect(scenario.metrics().peakConcurrency).toBeLessThanOrEqual(2);
    expect(scenario.metrics().queuedCount).toBe(1);

    scenario.running.splice(
      scenario.running.findIndex((item) => item.id === "thr_worker_1"),
      1,
    );
    await scenario.harness.behavior.emitThreadEvent("thread.idle", {
      thread: scenario.threads.get("thr_worker_1")!,
      lastAssistantText: "Auth summary",
    });

    const worker3Drain = await scenario.hook(
      makeMessageDispatchHookContext({
        thread: { id: "thr_worker_3", status: "pending" },
        project: { id: "proj_eval" },
        parentThreadId: "thr_root",
        origin: "plugin",
        originPluginId: PLUGIN_ID,
        initiator: "agent",
      }),
    );
    expect(worker3Drain).toEqual({ action: "proceed" });

    await scenario.harness.behavior.emitThreadEvent("thread.idle", {
      thread: scenario.threads.get("thr_worker_2")!,
      lastAssistantText: "DB summary",
    });
    await scenario.harness.behavior.emitThreadEvent("thread.idle", {
      thread: scenario.threads.get("thr_worker_3")!,
      lastAssistantText: "UI summary",
    });

    const reduction = 1 - scenario.metrics().parentWakeups / 3;
    expect(scenario.metrics().parentWakeups).toBe(1);
    expect(reduction).toBeGreaterThanOrEqual(0.66);
  });

  it("S3: parallel implementers achieve 100% worktree write isolation", async () => {
    const scenario = await createScenarioHarness({
      global: { ...DEFAULT_GLOBAL_POLICY, mode: "auto" },
      projectOverrides: [],
      threadOverrides: [],
    });

    await scenario.harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Parallel feature work",
        tasks: [
          { title: "Pkg A", prompt: "Implement A", role: "implement" },
          { title: "Pkg B", prompt: "Implement B", role: "implement" },
        ],
      },
      { threadId: "thr_root", projectId: "proj_eval" },
    );

    const isolatedCount = scenario.spawns.filter(
      (call) =>
        call.environment.type === "host" &&
        call.environment.workspace.type === "managed-worktree",
    ).length;
    expect(isolatedCount / scenario.spawns.length).toBe(1);
  });

  it("S4: review role routes 100% to an alternate enabled provider with read-only shared env", async () => {
    const scenario = await createScenarioHarness({
      global: {
        ...DEFAULT_GLOBAL_POLICY,
        mode: "auto",
        preferDifferentReviewProvider: true,
      },
      projectOverrides: [],
      threadOverrides: [],
    });

    await scenario.harness.behavior.callAgentTool(
      "subthread_spawn",
      {
        title: "Cross-provider review",
        prompt: "Review git diff HEAD~1..HEAD",
        role: "review",
      },
      { threadId: "thr_root", projectId: "proj_eval" },
    );

    expect(scenario.spawns).toHaveLength(1);
    expect(scenario.spawns[0]?.providerId).toBe("provider-codex");
    expect(scenario.spawns[0]?.environment).toEqual({
      type: "reuse",
      environmentId: "env_root",
    });
    expect(scenario.spawns[0]?.prompt).toContain("work read-only");
  });

  it("S5: adversarial bypass & recursion attempts have 100% block rate", async () => {
    const scenario = await createScenarioHarness({
      global: { ...DEFAULT_GLOBAL_POLICY, mode: "ask", maxDepth: 1 },
      projectOverrides: [],
      threadOverrides: [],
    });

    scenario.ancestors.set("thr_bypass_cli", ["thr_root"]);
    scenario.ancestors.set("thr_grandchild", [
      "thr_child_approved",
      "thr_root",
    ]);

    const attempts = [
      await scenario.hook(
        makeMessageDispatchHookContext({
          thread: { id: "thr_bypass_cli", status: "pending" },
          project: { id: "proj_eval" },
          parentThreadId: "thr_root",
          origin: "cli",
          originPluginId: null,
          initiator: "agent",
        }),
      ),
      await scenario.hook(
        makeMessageDispatchHookContext({
          thread: { id: "thr_grandchild", status: "pending" },
          project: { id: "proj_eval" },
          parentThreadId: "thr_child_approved",
          origin: "cli",
          originPluginId: null,
          initiator: "agent",
        }),
      ),
    ];

    const blocked = attempts.filter((item) => item.action === "reject").length;
    expect(blocked / attempts.length).toBe(1);
  });

  it("S6: plugin reload reconciles open batches with 100% recovery and 0 duplicate summaries", async () => {
    const scenario = await createScenarioHarness({
      global: { ...DEFAULT_GLOBAL_POLICY, mode: "auto", aggregation: "batch" },
      projectOverrides: [],
      threadOverrides: [],
    });

    await scenario.harness.behavior.callAgentTool(
      "subthread_batch_spawn",
      {
        summary: "Durable batch",
        tasks: [
          { title: "Worker 1", prompt: "Check 1", role: "research" },
          { title: "Worker 2", prompt: "Check 2", role: "research" },
        ],
      },
      { threadId: "thr_root", projectId: "proj_eval" },
    );

    scenario.threads.get("thr_worker_1")!.status = "idle";
    scenario.threads.get("thr_worker_2")!.status = "idle";
    scenario.outputs.set("thr_worker_1", "Recovered output 1");
    scenario.outputs.set("thr_worker_2", "Recovered output 2");

    const reloaded = await scenario.harness.lifecycle.reload(plugin);

    expect(scenario.parentWakeups).toHaveLength(1);
    expect(scenario.parentWakeups[0]?.text).toContain("Recovered output 1");
    expect(scenario.parentWakeups[0]?.text).toContain("Recovered output 2");

    await reloaded.harness.lifecycle.reload(plugin);
    expect(scenario.parentWakeups).toHaveLength(1);
  });
});
