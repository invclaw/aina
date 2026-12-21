import { expect, it } from "vitest";
import { configuredAcpProvider } from "../helpers/provider-registry.js";
import { textInput } from "../helpers/prompt-input.js";
import { createClientTurnRequestId } from "../../src/services/threads/thread-events.js";
import {
  buildThreadStartCommand,
  prepareTurnSubmitCommandPayload,
} from "../../src/services/threads/thread-commands.js";
import { resolveExistingThreadExecutionPlan } from "../../src/services/threads/thread-execution-plan.js";
import { resolveThreadForkPoint } from "../../src/services/threads/thread-fork-history.js";
import {
  getThread,
  getDisabledProviderIds,
  setDisabledProviderIds,
  setPluginSettingsValues,
  getPluginSettingsValues,
} from "@bb/db";
import { withTestHarness } from "../helpers/test-app.js";
import {
  seedThreadFixture,
  seedThreadIdentity,
  seedThreadRuntimeState,
} from "../helpers/seed.js";
import { migrateAntigravity } from "../../src/services/plugins/antigravity-upgrade.js";
import { requireDispatchableProviderThreadId } from "../../src/services/threads/thread-events.js";

const nativeId = "2ad0eec1-d880-4ce0-af40-7985b888b652";
it.each(["acp-agy", "acp-antigravity"])(
  "keeps %s readable and gates restore on a deliberate choice",
  async (providerId) => {
    await withTestHarness(async (harness) => {
      const { deps, db, app } = harness;
      const { thread, environment } = seedThreadFixture(harness, {
        thread: { providerId },
      });
      const threadId = thread.id;
      const identity = {
        threadId,
        environmentId: environment.id,
        providerThreadId: nativeId,
      };
      if (providerId === "acp-agy") seedThreadIdentity(deps, identity);
      else
        seedThreadRuntimeState(deps, {
          ...identity,
          permissionMode: "workspace-write",
          inputText: "prior-marker-139",
        });
      expect(() =>
        db.transaction(() => {
          migrateAntigravity(db);
          throw new Error("interrupted");
        }),
      ).toThrow("interrupted");
      migrateAntigravity(db);
      expect(getThread(db, threadId)).toMatchObject({
        id: threadId,
        providerId: "acp-agy",
      });
      const dispatch = () =>
        requireDispatchableProviderThreadId(deps, threadId);
      expect(dispatch).toThrow(/Full access/);
      const path = `/api/v1/threads/${threadId}`;
      const choose = async (value: string) => {
        const response = await app.request(path, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sessionOptions: { "antigravity-access": value },
          }),
        });
        expect(response.status, await response.text()).toBe(200);
      };
      await choose("read-only");
      migrateAntigravity(db);
      expect(dispatch).toThrow(/read-only/);
      const timeline = await app.request(`${path}/timeline`);
      expect(timeline.status).toBe(200);
      const body = await timeline.text();
      expect(body).toContain("antigravity-access");
      if (providerId === "acp-antigravity")
        expect(body).toContain("prior-marker-139");
      await choose("full");
      migrateAntigravity(db);
      expect(dispatch()).toBe(
        providerId === "acp-agy" ? nativeId : `native:${nativeId}`,
      );
    });
  },
);

it("resumes an existing Full access conversation on its original execution host only", async () => {
  const fixture = await configuredAcpProvider({
    id: "fixture",
    command: "bb-agy",
    displayName: "Fixture",
  });
  await withTestHarness(
    {
      extraProviders: [
        { ...fixture, declaration: { ...fixture.declaration, id: "acp-agy" } },
      ],
    },
    async (harness) => {
      const { deps, db } = harness;
      const { thread, environment } = seedThreadFixture(harness, {
        thread: { providerId: "acp-antigravity" },
      });
      seedThreadRuntimeState(deps, {
        threadId: thread.id,
        providerThreadId: nativeId,
        environmentId: environment.id,
        permissionMode: "full",
      });
      migrateAntigravity(db);
      const migrated = { ...thread, providerId: "acp-agy" };
      const { resolvedExecution: execution } =
        await resolveExistingThreadExecutionPlan(deps, {
          threadId: thread.id,
          input: {},
          executionSource: "client/turn/requested",
        });
      const fork = resolveThreadForkPoint(deps, {
        sourceThread: migrated,
        sourceSeqEnd: undefined,
      });
      expect(fork?.descriptor.sourceProviderThreadId).toBe(
        `native:${nativeId}`,
      );
      const start = (sourceProviderThreadId: string | null) =>
        buildThreadStartCommand(deps, {
          thread: migrated,
          projectId: thread.projectId,
          providerId: migrated.providerId,
          requestId: createClientTurnRequestId(),
          syncGeneratedTitle: false,
          permissionEscalation: "ask",
          execution,
          environment,
          input: textInput("recall"),
          fork: sourceProviderThreadId ? { sourceProviderThreadId } : null,
        });
      await expect(start(null)).rejects.toThrow(/verified resume/);
      expect(await start(`native:${nativeId}`)).toMatchObject({
        fork: { sourceProviderThreadId: `native:${nativeId}` },
      });
      const submit = (hostId: string) =>
        prepareTurnSubmitCommandPayload(deps, {
          thread: migrated,
          environment: { ...environment, hostId },
          execution,
          target: { mode: "start" },
          permissionEscalation: "ask",
          input: textInput("recall"),
        });
      await expect(submit("different-host")).rejects.toThrow(
        /original execution host/,
      );
      expect(await submit(environment.hostId)).toMatchObject({
        threadId: thread.id,
        environmentId: environment.id,
        options: { permissionMode: "full" },
        resumeContext: {
          providerId: "acp-agy",
          providerThreadId: `native:${nativeId}`,
        },
      });
    },
  );
});

it("never turns a missing or ambiguous native identity into a new session", async () => {
  await withTestHarness(async (harness) => {
    const { deps, db } = harness;
    const { thread, environment } = seedThreadFixture(harness, {
      thread: { providerId: "acp-antigravity" },
    });
    const missing = seedThreadFixture(harness, {
      thread: { providerId: "acp-antigravity" },
    });
    seedThreadIdentity(deps, {
      threadId: thread.id,
      environmentId: environment.id,
      providerThreadId: "ambiguous",
    });
    migrateAntigravity(db);
    for (const source of [thread, missing.thread]) {
      expect(() =>
        requireDispatchableProviderThreadId(deps, source.id),
      ).toThrow(/identity/);
      expect(() =>
        resolveThreadForkPoint(deps, {
          sourceThread: { ...source, providerId: "acp-agy" },
          sourceSeqEnd: undefined,
        }),
      ).toThrow(/identity/);
    }
  });
});

it("keeps account selection and leaves unrecognized launch variables recoverable", async () => {
  await withTestHarness(async ({ db }) => {
    const customAgents = JSON.stringify(
      JSON.stringify([
        {
          id: "agy",
          command: "bb-agy",
          env: { HOME: "/old/account", AGY_BIN: "/old/agy", CUSTOM: "legacy" },
        },
      ]),
    );
    setPluginSettingsValues(db, "provider-acp", { customAgents });
    setPluginSettingsValues(db, "bb--provider-antigravity", {
      cliPath: JSON.stringify("/chosen/agy"),
    });
    migrateAntigravity(db);
    expect(
      getPluginSettingsValues(db, "bb--provider-antigravity"),
    ).toMatchObject({
      cliPath: JSON.stringify("/chosen/agy"),
      accountHome: JSON.stringify("/old/account"),
    });
    expect(getPluginSettingsValues(db, "provider-acp").customAgents).toBe(
      customAgents,
    );
  });
});

it("adopts recognized AGY settings once, leaving manual agents and later choices alone", async () => {
  await withTestHarness(async ({ db }) => {
    const other = { id: "other", command: "other" };
    const customAgents = JSON.stringify(
      JSON.stringify([
        other,
        {
          id: "agy",
          command: "/old/bin/bun",
          args: ["/home/user/bb-plugins/tools/agy-launch/agy-entry.mjs"],
          dialect: "agy",
          permissionModes: ["full"],
          env: { AGY_BIN: "/opt/google/agy" },
        },
      ]),
    );
    setPluginSettingsValues(db, "provider-acp", { customAgents });
    setDisabledProviderIds(db, ["acp-antigravity", "other"]);
    migrateAntigravity(db);
    expect(
      getPluginSettingsValues(db, "bb--provider-antigravity").cliPath,
    ).toBe(JSON.stringify("/opt/google/agy"));
    expect(getPluginSettingsValues(db, "provider-acp").customAgents).toBe(
      JSON.stringify(JSON.stringify([other])),
    );
    expect(getDisabledProviderIds(db)).toEqual(["acp-agy", "other"]);
    setDisabledProviderIds(db, ["other"]);
    migrateAntigravity(db);
    expect(getDisabledProviderIds(db)).toEqual(["other"]);
  });
});

it("keeps migrated threads readable and refuses dispatch when Antigravity plugin is disabled", async () => {
  await withTestHarness(async (harness) => {
    const { deps, db, app } = harness;
    const { thread, environment } = seedThreadFixture(harness, {
      thread: { providerId: "acp-antigravity" },
    });
    seedThreadRuntimeState(deps, {
      threadId: thread.id,
      providerThreadId: nativeId,
      environmentId: environment.id,
      permissionMode: "workspace-write",
      inputText: "disabled-plugin-marker",
    });
    migrateAntigravity(db);
    const timeline = await app.request(`/api/v1/threads/${thread.id}/timeline`);
    expect(timeline.status).toBe(200);
    const body = await timeline.text();
    expect(body).toContain("disabled-plugin-marker");
    expect(() => requireDispatchableProviderThreadId(deps, thread.id)).toThrow(
      /Full access/,
    );
  });
});
