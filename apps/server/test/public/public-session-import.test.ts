import {
  getLastStoredProviderThreadId,
  getPublicProjectByLocalPathSource,
  getThread,
  listPublicProjects,
  setThreadExecutionOverride,
} from "@bb/db";
import {
  sessionImportCommitResponseSchema,
  sessionImportProvidersResponseSchema,
  sessionImportSessionsResponseSchema,
  sessionImportSyncResponseSchema,
  sessionImportSyncStatusResponseSchema,
} from "@bb/server-contract";
import { validatePluginProviderDeclaration } from "@get-bb/plugin-sdk/internal/host-policy";
import { describe, expect, it } from "vitest";
import { buildPluginProviderRegistration } from "../../src/services/providers/plugin-provider-registration.js";
import { buildExecutionOptions } from "../../src/services/threads/thread-commands.js";
import type { JsonValue } from "@bb/domain";
import type {
  HostDaemonCommand,
  HostDaemonOnlineRpcResult,
} from "@bb/host-daemon-contract";
import {
  EMPTY_WORKSPACE_AGENT_CONTEXT,
  registerHostRpcResponder,
  type HostRpcHandlerResult,
} from "../helpers/host-rpc.js";
import { readJson } from "../helpers/json.js";
import { seedHostSession } from "../helpers/seed.js";
import { type TestAppHarness, withTestHarness } from "../helpers/test-app.js";

const API = "/api/v1";

function registerTestProvider(
  harness: TestAppHarness,
  providerId: string,
  displayName: string,
  options: { supportsSessionImport?: boolean } = {},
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
          ...(options.supportsSessionImport === true
            ? { experimental_supportsSessionImport: true }
            : {}),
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

describe("public session import API", () => {
  it("discovers importable providers, lists sessions, imports with auto-project creation, handles idempotency and partial failures", async () => {
    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness);
      registerTestProvider(harness, "alpha-agent", "Alpha Agent", {
        supportsSessionImport: true,
      });
      registerTestProvider(harness, "unsupported-agent", "Unsupported Agent", {
        supportsSessionImport: false,
      });
      const probedProviderIds: string[] = [];
      const dispatchedTurnSubmits: Extract<
        HostDaemonCommand,
        { type: "turn.submit" }
      >[] = [];

      const workspacePath = "/Users/dev/work/demo-repo";
      const sessionA = "019a0000-0000-7000-8000-00000000000a";
      const sessionB = "019a0000-0000-7000-8000-00000000000b";
      const sessionBroken = "019a0000-0000-7000-8000-00000000000c";

      const okOutput = (output: JsonValue): HostRpcHandlerResult => ({
        ok: true,
        result: { output } as HostDaemonOnlineRpcResult<"plugin.host.call">,
      });

      registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
        handle: (request) => {
          if (request.command.type === "host.read_workspace_agent_context") {
            return {
              ok: true,
              result: EMPTY_WORKSPACE_AGENT_CONTEXT,
            };
          }
          if (request.command.type === "turn.submit") {
            dispatchedTurnSubmits.push(request.command);
            return {
              ok: true,
              result: {
                trace: { spans: [] },
              },
            };
          }
          if (request.command.type === "provider.list_models") {
            return {
              ok: true,
              result: {
                models: [
                  {
                    id: "alpha-default",
                    model: "alpha-default",
                    displayName: "Alpha Default",
                    description: "Default test model",
                    isDefault: true,
                    reasoningDiscovery: "known",
                    supportedReasoningEfforts: [
                      {
                        reasoningEffort: "medium",
                        description: "Medium",
                      },
                    ],
                    defaultReasoningEffort: "medium",
                  },
                ],
                selectedOnlyModels: [],
              } as HostDaemonOnlineRpcResult<"provider.list_models">,
            };
          }
          if (request.command.type !== "plugin.host.call") {
            return {
              ok: false,
              errorCode: "unexpected",
              errorMessage: `Unexpected command ${request.command.type}`,
            };
          }
          const { method, input } = request.command;
          const payload = input as Record<string, unknown>;
          if (method === "nativeSessionImport.sources") {
            probedProviderIds.push(String(payload.providerId));
            if (payload.providerId === "alpha-agent") {
              return okOutput({
                supported: true,
                sources: [
                  {
                    id: "default",
                    path: "/Users/dev/.alpha",
                    configured: true,
                    hasNames: true,
                  },
                ],
              });
            }
            return okOutput({ supported: false, sources: [] });
          }
          if (method === "nativeSessionImport.list") {
            return okOutput({
              available: true,
              nextCursor: null,
              sessions: [
                {
                  sessionId: sessionA,
                  cwd: workspacePath,
                  title: "Refactor router",
                  updatedAt: "2026-04-02T12:00:00.000Z",
                  createdAt: "2026-04-02T11:30:00.000Z",
                  nativeProject: null,
                },
                {
                  sessionId: sessionB,
                  cwd: workspacePath,
                  title: "Add unit tests",
                  updatedAt: "2026-04-02T13:00:00.000Z",
                  createdAt: "2026-04-02T12:30:00.000Z",
                  nativeProject: null,
                },
              ],
            });
          }
          if (method === "nativeSessionImport.read") {
            if (payload.sessionId === sessionBroken) {
              return {
                ok: false,
                errorCode: "read_failed",
                errorMessage: "Corrupted native session file",
              };
            }
            const sessionId = String(payload.sessionId);
            return okOutput({
              sessionId,
              cwd: workspacePath,
              title:
                sessionId === sessionA ? "Refactor router" : "Add unit tests",
              createdAt: "2026-04-02T11:30:00.000Z",
              updatedAt: "2026-04-02T12:00:00.000Z",
              turns: [
                {
                  id: `turn_${sessionId}`,
                  status: "completed",
                  startedAtMs: 1775129400000,
                  completedAtMs: 1775129460000,
                  items: [
                    {
                      type: "userMessage",
                      id: `u_${sessionId}`,
                      content: [{ type: "text", text: "Please refactor" }],
                    },
                    {
                      type: "commandExecution",
                      id: `cmd_${sessionId}`,
                      command: "pnpm test",
                      cwd: workspacePath,
                      status: "completed",
                      aggregatedOutput: "pass",
                      exitCode: 0,
                      durationMs: 420,
                    },
                    {
                      type: "agentMessage",
                      id: `a_${sessionId}`,
                      text: "Done refactoring.",
                    },
                  ],
                },
              ],
            });
          }
          return {
            ok: false,
            errorCode: "unknown_method",
            errorMessage: `Unknown method ${method}`,
          };
        },
      });

      const providersRes = await harness.app.request(
        `${API}/session-import/providers`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hostId: host.id }),
        },
      );
      expect(providersRes.status).toBe(200);
      const providersBody = sessionImportProvidersResponseSchema.parse(
        await readJson(providersRes),
      );
      expect(providersBody.hostId).toBe(host.id);
      expect(providersBody.providers.map((p) => p.providerId)).toEqual([
        "alpha-agent",
      ]);
      expect(probedProviderIds).not.toContain("unsupported-agent");

      const unsupportedRes = await harness.app.request(
        `${API}/session-import/sessions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "unsupported-agent",
          }),
        },
      );
      expect(unsupportedRes.status).toBe(409);

      const listBeforeRes = await harness.app.request(
        `${API}/session-import/sessions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "alpha-agent",
          }),
        },
      );
      expect(listBeforeRes.status).toBe(200);
      const listBefore = sessionImportSessionsResponseSchema.parse(
        await readJson(listBeforeRes),
      );
      expect(listBefore.sessions).toHaveLength(2);
      expect(listBefore.sessions.every((s) => !s.imported)).toBe(true);

      const commitRes = await harness.app.request(
        `${API}/session-import/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "alpha-agent",
            sessions: [
              { sessionId: sessionA, cwd: workspacePath },
              { sessionId: sessionBroken, cwd: workspacePath },
              { sessionId: sessionB, cwd: workspacePath },
            ],
          }),
        },
      );
      expect(commitRes.status).toBe(200);
      const commitBody = sessionImportCommitResponseSchema.parse(
        await readJson(commitRes),
      );
      expect(commitBody.imported).toHaveLength(2);
      expect(commitBody.failed).toHaveLength(1);
      expect(commitBody.failed[0]?.sessionId).toBe(sessionBroken);

      const importedA = commitBody.imported.find(
        (entry) => entry.sessionId === sessionA,
      )!;
      const importedB = commitBody.imported.find(
        (entry) => entry.sessionId === sessionB,
      )!;
      expect(importedA.projectCreated).toBe(true);
      expect(importedB.projectCreated).toBe(false);
      expect(importedA.projectId).toBe(importedB.projectId);
      expect(importedA.alreadyImported).toBe(false);

      const createdProject = getPublicProjectByLocalPathSource(harness.db, {
        type: "local_path",
        hostId: host.id,
        path: workspacePath,
      });
      expect(createdProject?.id).toBe(importedA.projectId);
      expect(createdProject?.name).toBe("demo-repo");
      expect(listPublicProjects(harness.db)).toHaveLength(1);

      const storedThreadA = getThread(harness.db, importedA.threadId);
      expect(storedThreadA?.status).toBe("idle");
      expect(storedThreadA?.title).toBe("Refactor router");
      expect(storedThreadA?.modelOverride).toBe("alpha-default");
      expect(
        getLastStoredProviderThreadId(harness.db, importedA.threadId),
      ).toBe(sessionA);

      const defaultOptionsRes = await harness.app.request(
        `${API}/threads/${importedA.threadId}/default-execution-options`,
      );
      expect(defaultOptionsRes.status).toBe(200);
      expect(await readJson(defaultOptionsRes)).toMatchObject({
        model: "alpha-default",
        permissionMode: "full",
      });

      setThreadExecutionOverride(harness.db, {
        threadId: importedB.threadId,
        modelOverride: null,
        reasoningLevelOverride: null,
      });
      const fallbackExecution = await buildExecutionOptions(
        harness.deps,
        {},
        { threadId: importedB.threadId },
      );
      expect(fallbackExecution.model).toBe("alpha-default");

      const followUpARes = await harness.app.request(
        `${API}/threads/${importedA.threadId}/send`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "auto",
            input: [{ type: "text", text: "Continue from imported history" }],
          }),
        },
      );
      expect(followUpARes.status, await followUpARes.text()).toBe(200);

      const followUpBRes = await harness.app.request(
        `${API}/threads/${importedB.threadId}/send`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mode: "auto",
            input: [{ type: "text", text: "Continue legacy imported thread" }],
          }),
        },
      );
      expect(followUpBRes.status).toBe(200);

      expect(dispatchedTurnSubmits).toHaveLength(2);
      expect(dispatchedTurnSubmits[0]).toMatchObject({
        type: "turn.submit",
        threadId: importedA.threadId,
        options: { model: "alpha-default" },
        resumeContext: {
          providerId: "alpha-agent",
          providerThreadId: sessionA,
        },
      });
      expect(dispatchedTurnSubmits[1]).toMatchObject({
        type: "turn.submit",
        threadId: importedB.threadId,
        options: { model: "alpha-default" },
        resumeContext: {
          providerId: "alpha-agent",
          providerThreadId: sessionB,
        },
      });

      const listAfterRes = await harness.app.request(
        `${API}/session-import/sessions`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "alpha-agent",
          }),
        },
      );
      const listAfter = sessionImportSessionsResponseSchema.parse(
        await readJson(listAfterRes),
      );
      expect(listAfter.sessions[0]?.imported).toBe(true);
      expect(listAfter.sessions[0]?.importedThreadId).toBe(importedA.threadId);

      const duplicateRes = await harness.app.request(
        `${API}/session-import/import`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            hostId: host.id,
            providerId: "alpha-agent",
            sessions: [{ sessionId: sessionA, cwd: workspacePath }],
          }),
        },
      );
      const duplicateBody = sessionImportCommitResponseSchema.parse(
        await readJson(duplicateRes),
      );
      expect(duplicateBody.failed).toEqual([]);
      expect(duplicateBody.imported).toEqual([
        {
          sessionId: sessionA,
          threadId: importedA.threadId,
          projectId: importedA.projectId,
          projectCreated: false,
          alreadyImported: true,
        },
      ]);
    });
  });

  it("detects externally updated native sessions via sync-status and incrementally syncs new turns", async () => {
    await withTestHarness(async (harness) => {
      const { host, session } = seedHostSession(harness);
      registerTestProvider(harness, "alpha-agent", "Alpha Agent", {
        supportsSessionImport: true,
      });

      const workspacePath = "/Users/dev/work/sync-repo";
      const sessionId = "019a0000-0000-7000-8000-0000000000aa";
      let nativeUpdatedAt = "2026-04-02T12:00:00.000Z";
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
              content: [{ type: "text", text: "Hello native" }],
            },
            {
              type: "agentMessage",
              id: "a_1",
              text: "Hi there",
            },
          ],
        },
      ];

      const okOutput = (output: JsonValue): HostRpcHandlerResult => ({
        ok: true,
        result: { output } as HostDaemonOnlineRpcResult<"plugin.host.call">,
      });

      registerHostRpcResponder(harness, {
        hostId: host.id,
        sessionId: session.id,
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
              errorMessage: `Unexpected command ${request.command.type}`,
            };
          }
          if (request.command.method === "nativeSessionImport.list") {
            return okOutput({
              available: true,
              nextCursor: null,
              sessions: [
                {
                  sessionId,
                  cwd: workspacePath,
                  title: "Live Native Chat",
                  createdAt: "2026-04-02T11:55:00.000Z",
                  updatedAt: nativeUpdatedAt,
                  nativeProject: null,
                },
              ],
            });
          }
          if (request.command.method === "nativeSessionImport.read") {
            return okOutput({
              sessionId,
              cwd: workspacePath,
              title: "Live Native Chat",
              createdAt: "2026-04-02T11:55:00.000Z",
              updatedAt: nativeUpdatedAt,
              turns: nativeTurns,
            });
          }
          return {
            ok: false,
            errorCode: "unknown_method",
            errorMessage: `Unknown method ${request.command.method}`,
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
            providerId: "alpha-agent",
            sessions: [{ sessionId, cwd: workspacePath }],
          }),
        },
      );
      expect(importRes.status).toBe(200);
      const imported = sessionImportCommitResponseSchema.parse(
        await readJson(importRes),
      );
      const threadId = imported.imported[0]!.threadId;

      const statusBeforeRes = await harness.app.request(
        `${API}/session-import/sync-status`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      expect(statusBeforeRes.status, await statusBeforeRes.clone().text()).toBe(
        200,
      );
      expect(
        sessionImportSyncStatusResponseSchema.parse(
          await readJson(statusBeforeRes),
        ).threads,
      ).toEqual([]);

      nativeUpdatedAt = "2026-04-02T12:15:00.000Z";
      nativeTurns = [
        ...nativeTurns,
        {
          id: "turn_2",
          status: "completed",
          startedAtMs: 1775132100000,
          completedAtMs: 1775132100000,
          items: [
            {
              type: "userMessage",
              id: "u_2",
              content: [{ type: "text", text: "Continued in desktop app" }],
            },
            {
              type: "agentMessage",
              id: "a_2",
              text: "Synced seamlessly!",
            },
          ],
        },
      ];

      const statusOutdatedRes = await harness.app.request(
        `${API}/session-import/sync-status`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      expect(statusOutdatedRes.status).toBe(200);
      const statusOutdated = sessionImportSyncStatusResponseSchema.parse(
        await readJson(statusOutdatedRes),
      );
      expect(statusOutdated.threads).toHaveLength(1);
      expect(statusOutdated.threads[0]?.threadId).toBe(threadId);
      expect(statusOutdated.threads[0]?.nativeUpdatedAt).toBe(
        "2026-04-02T12:15:00.000Z",
      );

      const syncRes = await harness.app.request(`${API}/session-import/sync`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId }),
      });
      expect(syncRes.status).toBe(200);
      const syncBody = sessionImportSyncResponseSchema.parse(
        await readJson(syncRes),
      );
      expect(syncBody).toMatchObject({
        threadId,
        addedTurns: 1,
        addedItems: 2,
        upToDate: false,
        updatedAt: "2026-04-02T12:15:00.000Z",
      });

      const statusAfterRes = await harness.app.request(
        `${API}/session-import/sync-status`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadIds: [threadId] }),
        },
      );
      expect(
        sessionImportSyncStatusResponseSchema.parse(
          await readJson(statusAfterRes),
        ).threads,
      ).toEqual([]);

      const repeatSyncRes = await harness.app.request(
        `${API}/session-import/sync`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadId }),
        },
      );
      expect(
        sessionImportSyncResponseSchema.parse(await readJson(repeatSyncRes)),
      ).toMatchObject({
        threadId,
        addedTurns: 0,
        addedItems: 0,
        upToDate: true,
      });
    });
  });
});
