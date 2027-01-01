import { events, setExperiments, threads } from "@bb/db";
import type { JsonValue } from "@bb/domain";
import type {
  HostDaemonOnlineRpcResult,
  HostDaemonWatchSetReplaceMessage,
} from "@bb/host-daemon-contract";
import { sessionImportCommitResponseSchema } from "@bb/server-contract";
import { validatePluginProviderDeclaration } from "@get-bb/plugin-sdk/internal/host-policy";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { buildPluginProviderRegistration } from "../../src/services/providers/plugin-provider-registration.js";
import { createNativeSessionAutoSyncCoordinator } from "../../src/services/session-import-auto-sync.js";
import {
  registerHostRpcResponder,
  type HostRpcHandlerResult,
} from "../helpers/host-rpc.js";
import { readJson } from "../helpers/json.js";
import { seedHostSession } from "../helpers/seed.js";
import { type TestAppHarness, withTestHarness } from "../helpers/test-app.js";

const API = "/api/v1";

function registerImportableProvider(
  harness: TestAppHarness,
  providerId: string,
  displayName: string,
): void {
  const artifact = harness.deps.pluginHostArtifacts.get("provider-acp");
  if (artifact === undefined) {
    throw new Error("Expected the test host artifact");
  }
  const pluginId = `provider-${providerId}`;
  harness.deps.providerRegistry.register({
    reportBridgeFailure: () => undefined,
    ...buildPluginProviderRegistration({
      iconHash: null,
      available: true,
      pluginId,
      declaration: validatePluginProviderDeclaration({
        id: providerId,
        displayName,
        experimental_visibility: "always",
        maintenance: {
          health: false,
          usage: false,
          installation: false,
        },
        capabilities: {
          supportsServiceTier: false,
          supportsNativeUserQuestion: false,
          fork: "none",
          supportsManualCompaction: false,
          supportsThreadArchive: false,
          supportsThreadRename: false,
          experimental_supportsSessionImport: true,
          permissionModes: ["full"],
          reasoningLevels: ["medium"],
        },
        composerActions: [],
      }),
      readSettings: () => ({}),
    }),
    pluginId,
    iconNames: new Set<string>(),
  });
  harness.deps.pluginHostArtifacts.set(pluginId, artifact);
}

function okOutput(output: JsonValue): HostRpcHandlerResult {
  return {
    ok: true,
    result: { output } as HostDaemonOnlineRpcResult<"plugin.host.call">,
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  expect(predicate()).toBe(true);
}

describe("NativeSessionAutoSyncCoordinator", () => {
  it("falls back to watching sources[].path for generic providers and auto-syncs fast follow-up turns", async () => {
    await withTestHarness(async (harness) => {
      harness.nativeSessionAutoSync.dispose();
      setExperiments(harness.db, { sessionAutoSync: true });
      const { host, session } = seedHostSession(harness);
      registerImportableProvider(harness, "generic-agent", "Generic Agent");

      const workspacePath = "/Users/dev/work/auto-sync-repo";
      const sessionId = "019b0000-0000-7000-8000-000000000001";
      let nativeUpdatedAt = "2026-04-02T12:00:00.000Z";
      let readCount = 0;
      let nativeTurns: JsonValue[] = [
        {
          id: "turn_1",
          status: "completed",
          startedAtMs: 1775131200000,
          completedAtMs: 1775131200000,
          items: [
            {
              type: "userMessage",
              id: "u_1",
              content: [{ type: "text", text: "Initial native prompt" }],
            },
            {
              type: "agentMessage",
              id: "a_1",
              text: "Initial native reply",
            },
          ],
        },
      ];

      const watchMessages: HostDaemonWatchSetReplaceMessage[] = [];
      registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        onWatchSetReplace: (message) => {
          watchMessages.push(message);
        },
        handle: (request) => {
          if (request.command.type === "provider.list_models") {
            return {
              ok: true,
              result: {
                models: [],
                selectedOnlyModels: [],
              } as HostDaemonOnlineRpcResult<"provider.list_models">,
            };
          }
          if (request.command.type !== "plugin.host.call") {
            return {
              ok: false,
              errorCode: "unexpected",
              errorMessage: `Unexpected ${request.command.type}`,
            };
          }
          if (request.command.method === "nativeSessionImport.sources") {
            return okOutput({
              supported: true,
              sources: [
                {
                  id: "default",
                  path: "/Users/dev/.generic-agent/sessions",
                  configured: true,
                  hasNames: true,
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.list") {
            return okOutput({
              available: true,
              nextCursor: null,
              sessions: [
                {
                  sessionId,
                  cwd: workspacePath,
                  title: "Generic Native Chat",
                  createdAt: "2026-04-02T11:55:00.000Z",
                  updatedAt: nativeUpdatedAt,
                  nativeProject: null,
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.read") {
            readCount += 1;
            return okOutput({
              sessionId,
              cwd: workspacePath,
              title: "Generic Native Chat",
              createdAt: "2026-04-02T11:55:00.000Z",
              updatedAt: nativeUpdatedAt,
              turns: nativeTurns,
            });
          }
          return {
            ok: false,
            errorCode: "unknown_method",
            errorMessage: `Unknown ${request.command.method}`,
          };
        },
      });

      const importRes = await harness.app.request(
        `${API}/session-import/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "generic-agent",
            sessions: [{ sessionId, cwd: workspacePath }],
          }),
        },
      );
      expect(importRes.status).toBe(200);
      const { imported } = sessionImportCommitResponseSchema.parse(
        await readJson(importRes),
      );
      const threadId = imported[0]!.threadId;
      readCount = 0;

      const coordinator = createNativeSessionAutoSyncCoordinator(harness.deps, {
        reconcileDebounceMs: 10,
        syncCooldownMs: 25,
        initialDriftToleranceMs: 2_000,
      });

      try {
        coordinator.reconcileHost(host.id);
        await waitForCondition(() =>
          watchMessages.some(
            (message) =>
              message.nativeSessionTargets.length === 1 &&
              message.nativeSessionTargets[0]?.rootPath ===
                "/Users/dev/.generic-agent/sessions",
          ),
        );

        const threadEventsReceived: string[] = [];
        const unsubscribe = harness.hub.onChangedMessage((message) => {
          if (
            message.entity === "thread" &&
            message.id === threadId &&
            message.changes.includes("events-appended")
          ) {
            threadEventsReceived.push(message.id);
          }
        });

        nativeUpdatedAt = "2026-04-02T12:00:10.000Z";
        nativeTurns = [
          ...nativeTurns,
          {
            id: "turn_2",
            status: "completed",
            startedAtMs: 1775131210000,
            completedAtMs: 1775131210000,
            items: [
              {
                type: "userMessage",
                id: "u_2",
                content: [{ type: "text", text: "Follow-up from desktop" }],
              },
            ],
          },
        ];

        coordinator.handleNativeSessionChange({
          hostId: host.id,
          providerId: "generic-agent",
          rootPath: "/Users/dev/.generic-agent/sessions",
        });

        await waitForCondition(() => threadEventsReceived.length === 1);
        expect(readCount).toBe(1);

        nativeUpdatedAt = "2026-04-02T12:00:10.500Z";
        nativeTurns = [
          nativeTurns[0]!,
          {
            id: "turn_2",
            status: "completed",
            startedAtMs: 1775131210000,
            completedAtMs: 1775131210500,
            items: [
              {
                type: "userMessage",
                id: "u_2",
                content: [{ type: "text", text: "Follow-up from desktop" }],
              },
              {
                type: "agentMessage",
                id: "a_2",
                text: "Fast reply 500ms later",
              },
            ],
          },
        ];

        coordinator.handleNativeSessionChange({
          hostId: host.id,
          providerId: "generic-agent",
          rootPath: "/Users/dev/.generic-agent/sessions",
        });

        await waitForCondition(() => threadEventsReceived.length === 2);
        expect(readCount).toBe(2);

        const stored = harness.db
          .select()
          .from(events)
          .where(eq(events.threadId, threadId))
          .all();
        expect(
          stored.some(
            (event) =>
              event.type === "item/completed" &&
              event.data.includes("Fast reply 500ms later"),
          ),
        ).toBe(true);

        coordinator.handleNativeSessionChange({
          hostId: host.id,
          providerId: "generic-agent",
          rootPath: "/Users/dev/.generic-agent/sessions",
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(readCount).toBe(2);

        unsubscribe();
      } finally {
        coordinator.dispose();
      }
    });
  });

  it("uses narrow watchTargets, skips active BB threads, and stops watching once deleted", async () => {
    await withTestHarness(async (harness) => {
      harness.nativeSessionAutoSync.dispose();
      setExperiments(harness.db, { sessionAutoSync: true });
      const { host, session } = seedHostSession(harness);
      registerImportableProvider(harness, "scoped-agent", "Scoped Agent");

      const workspacePath = "/Users/dev/work/scoped-repo";
      const sessionId = "019b0000-0000-7000-8000-000000000002";
      let nativeUpdatedAt = "2026-04-02T12:00:00.000Z";
      let readCount = 0;

      const watchMessages: HostDaemonWatchSetReplaceMessage[] = [];
      registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        onWatchSetReplace: (message) => {
          watchMessages.push(message);
        },
        handle: (request) => {
          if (request.command.type === "provider.list_models") {
            return {
              ok: true,
              result: {
                models: [],
                selectedOnlyModels: [],
              } as HostDaemonOnlineRpcResult<"provider.list_models">,
            };
          }
          if (request.command.type !== "plugin.host.call") {
            return {
              ok: false,
              errorCode: "unexpected",
              errorMessage: `Unexpected ${request.command.type}`,
            };
          }
          if (request.command.method === "nativeSessionImport.sources") {
            return okOutput({
              supported: true,
              sources: [
                {
                  id: "default",
                  path: "/Users/dev/.scoped-agent",
                  configured: true,
                  hasNames: true,
                },
              ],
              watchTargets: [
                {
                  rootPath: "/Users/dev/.scoped-agent/conversations",
                  ignoredPaths: [],
                },
                {
                  rootPath: "/Users/dev/.scoped-agent/brain",
                  ignoredPaths: ["**/scratch/**"],
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.list") {
            return okOutput({
              available: true,
              nextCursor: null,
              sessions: [
                {
                  sessionId,
                  cwd: workspacePath,
                  title: "Scoped Chat",
                  createdAt: "2026-04-02T11:55:00.000Z",
                  updatedAt: nativeUpdatedAt,
                  nativeProject: null,
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.read") {
            readCount += 1;
            return okOutput({
              sessionId,
              cwd: workspacePath,
              title: "Scoped Chat",
              createdAt: "2026-04-02T11:55:00.000Z",
              updatedAt: nativeUpdatedAt,
              turns: [
                {
                  id: "turn_1",
                  status: "completed",
                  startedAtMs: 1775131200000,
                  completedAtMs: 1775131200000,
                  items: [
                    {
                      type: "userMessage",
                      id: "u_1",
                      content: [{ type: "text", text: "Hello" }],
                    },
                  ],
                },
              ],
            });
          }
          return {
            ok: false,
            errorCode: "unknown_method",
            errorMessage: `Unknown ${request.command.method}`,
          };
        },
      });

      const importRes = await harness.app.request(
        `${API}/session-import/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "scoped-agent",
            sessions: [{ sessionId, cwd: workspacePath }],
          }),
        },
      );
      expect(importRes.status).toBe(200);
      const { imported } = sessionImportCommitResponseSchema.parse(
        await readJson(importRes),
      );
      const threadId = imported[0]!.threadId;
      readCount = 0;

      const coordinator = createNativeSessionAutoSyncCoordinator(harness.deps, {
        reconcileDebounceMs: 10,
        syncCooldownMs: 25,
        initialDriftToleranceMs: 2_000,
      });

      try {
        harness.db
          .update(threads)
          .set({ status: "active" })
          .where(eq(threads.id, threadId))
          .run();

        coordinator.reconcileHost(host.id);
        await waitForCondition(() =>
          watchMessages.some(
            (message) => message.nativeSessionTargets.length === 2,
          ),
        );
        expect(watchMessages.at(-1)?.nativeSessionTargets).toEqual([
          {
            providerId: "scoped-agent",
            rootPath: "/Users/dev/.scoped-agent/brain",
            ignoredPaths: ["**/scratch/**"],
          },
          {
            providerId: "scoped-agent",
            rootPath: "/Users/dev/.scoped-agent/conversations",
            ignoredPaths: [],
          },
        ]);

        nativeUpdatedAt = "2026-04-02T12:05:00.000Z";
        coordinator.handleNativeSessionChange({
          hostId: host.id,
          providerId: "scoped-agent",
          rootPath: "/Users/dev/.scoped-agent/conversations",
        });
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(readCount).toBe(0);

        harness.db
          .update(threads)
          .set({ deletedAt: Date.now() })
          .where(eq(threads.id, threadId))
          .run();
        harness.hub.notifyThread(threadId, ["thread-deleted"]);

        await waitForCondition(
          () => watchMessages.at(-1)?.nativeSessionTargets.length === 0,
        );
      } finally {
        coordinator.dispose();
      }
    });
  });
  it("leaves imported threads alone until the session auto-sync experiment is on", async () => {
    await withTestHarness(async (harness) => {
      harness.nativeSessionAutoSync.dispose();
      const { host, session } = seedHostSession(harness);
      registerImportableProvider(harness, "generic-agent", "Generic Agent");

      const workspacePath = "/Users/dev/work/switch-repo";
      const sessionId = "019b0000-0000-7000-8000-0000000000cc";
      let readCount = 0;
      const summary = {
        sessionId,
        cwd: workspacePath,
        title: "Switch",
        createdAt: "2026-04-02T11:55:00.000Z",
        updatedAt: "2026-04-02T12:00:00.000Z",
      };
      const watchMessages: HostDaemonWatchSetReplaceMessage[] = [];
      registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        onWatchSetReplace: (message) => {
          watchMessages.push(message);
        },
        handle: (request) => {
          if (request.command.type === "provider.list_models") {
            return {
              ok: true,
              result: {
                models: [],
                selectedOnlyModels: [],
              } as HostDaemonOnlineRpcResult<"provider.list_models">,
            };
          }
          if (request.command.type !== "plugin.host.call") {
            return {
              ok: false,
              errorCode: "unexpected",
              errorMessage: `Unexpected ${request.command.type}`,
            };
          }
          if (request.command.method === "nativeSessionImport.sources") {
            return okOutput({
              supported: true,
              sources: [
                {
                  id: "default",
                  path: "/Users/dev/.generic-agent/sessions",
                  configured: true,
                  hasNames: true,
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.list") {
            return okOutput({
              available: true,
              nextCursor: null,
              sessions: [{ ...summary, nativeProject: null }],
            });
          }
          readCount += 1;
          return okOutput({
            ...summary,
            turns: [
              {
                id: "turn_1",
                status: "completed",
                startedAtMs: 1775131200000,
                completedAtMs: 1775131200000,
                items: [
                  {
                    type: "agentMessage",
                    id: "a_1",
                    text: `Reply as of read ${readCount}`,
                  },
                ],
              },
            ],
          });
        },
      });

      const importRes = await harness.app.request(
        `${API}/session-import/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "generic-agent",
            sessions: [{ sessionId, cwd: workspacePath }],
          }),
        },
      );
      expect(importRes.status).toBe(200);
      readCount = 0;
      summary.updatedAt = "2026-04-02T12:00:10.000Z";

      const coordinator = createNativeSessionAutoSyncCoordinator(harness.deps, {
        reconcileDebounceMs: 10,
        syncCooldownMs: 25,
        initialDriftToleranceMs: 0,
      });
      const watchesSessions = () =>
        watchMessages.at(-1)?.nativeSessionTargets.length === 1;
      const change = {
        hostId: host.id,
        providerId: "generic-agent",
        rootPath: "/Users/dev/.generic-agent/sessions",
      };

      try {
        coordinator.reconcileHost(host.id);
        coordinator.handleNativeSessionChange(change);
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(
          watchMessages.some((m) => m.nativeSessionTargets.length > 0),
        ).toBe(false);
        expect(readCount).toBe(0);

        setExperiments(harness.db, { sessionAutoSync: true });
        harness.hub.notifySystem(["config-changed"]);
        await waitForCondition(watchesSessions);
        coordinator.handleNativeSessionChange(change);
        await waitForCondition(() => readCount === 1);

        setExperiments(harness.db, { sessionAutoSync: false });
        harness.hub.notifySystem(["config-changed"]);
        await waitForCondition(() => !watchesSessions());
        coordinator.handleNativeSessionChange(change);
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(readCount).toBe(1);
      } finally {
        coordinator.dispose();
      }
    });
  });
});
