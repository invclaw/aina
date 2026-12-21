import { waitForThreadStatus } from "../helpers/assertions.js";
import { randomUUID } from "node:crypto";
import { it, expect } from "vitest";
import { getThreadEvents, sendTextMessage } from "../helpers/api.js";
import {
  createProjectFixture,
  createReadyHostThread,
} from "../helpers/fixtures.js";
import { createIntegrationHarness } from "../helpers/harness.js";
import { threadResponseSchema } from "@bb/server-contract";

it.skipIf(process.env.BB_TEST_WORKBUDDY !== "1")(
  "preserves CodeBuddy Code context through an offline checkpoint fork",
  async () => {
    const harness = await createIntegrationHarness({
      builtinPlugins: ["provider-acp"],
    });
    try {
      const agent = {
        id: "codebuddy",
        displayName: "CodeBuddy Code",
        dialect: "workbuddy",
        command: "codebuddy",
        args: ["--acp"],
        permissionCli: {
          workspaceWrite: ["--permission-mode", "acceptEdits"],
          full: ["--permission-mode", "bypassPermissions"],
        },
      };
      const settings = await fetch(
        harness.serverUrl + "/api/v1/plugins/provider-acp/settings",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            values: { customAgents: JSON.stringify([agent]) },
          }),
        },
      );
      expect(settings.status, await settings.clone().text()).toBe(200);
      const execution = {
        model: "hy4std",
        permissionMode: "accept-edits" as const,
      };
      const project = await createProjectFixture(harness, {
        name: "WorkBuddy",
      });
      const workspace = { type: "unmanaged" as const, path: harness.repoDir };
      const token = randomUUID().slice(0, 8);
      const { thread } = await createReadyHostThread(harness, {
        execution,
        projectId: project.id,
        providerId: "acp-codebuddy",
        workspace,
        timeoutMs: 90000,
        input: [
          {
            type: "text",
            text:
              "Remember the code " +
              token +
              ". Reply only READY. Do not use tools.",
            mentions: [],
          },
        ],
      });
      const first = await getThreadEvents(harness.api, thread.id);
      const end = first.find((e) => e.type === "turn/completed");
      expect(end?.data).toMatchObject({
        status: "completed",
        providerCheckpointId: expect.any(String),
      });
      async function ask(id: string, text: string, expected: string) {
        const seq = (await getThreadEvents(harness.api, id)).at(-1)?.seq ?? 0;
        await sendTextMessage(harness.api, id, { execution, text });
        await waitForThreadStatus(harness.api, id, "idle", 90000);
        const events = (await getThreadEvents(harness.api, id)).filter(
          (e) => e.seq > seq,
        );
        expect(
          events.find((e) => e.type === "turn/completed")?.data.status,
        ).toBe("completed");
        const reply = events
          .flatMap((e) =>
            e.type === "item/completed" && e.data.item.type === "agentMessage"
              ? [e.data.item.text]
              : [],
          )
          .join("");
        expect(reply).toContain(expected);
      }
      const later = randomUUID().slice(0, 8);
      await ask(
        thread.id,
        "Replace the code with " +
          later +
          ". Reply only ACK. Do not use tools.",
        "ACK",
      );
      await harness.restartDaemon("offline-checkpoint");
      const response = await harness.api.threads.fork.$post({
        json: {
          sourceThreadId: thread.id,
          sourceSeqEnd: end?.seq,
          visibility: "visible",
          origin: "sdk",
          environment: { type: "host", hostId: harness.hostId, workspace },
        },
      });
      expect(response.status, await response.clone().text()).toBe(201);
      const child = threadResponseSchema.parse(await response.json());
      await waitForThreadStatus(harness.api, child.id, "idle", 90000);
      const history = JSON.stringify(
        await getThreadEvents(harness.api, child.id),
      );
      expect(history).toContain(token);
      expect(history).not.toContain(later);
      const recall = "Without tools, reply only with the current code.";
      await ask(child.id, recall, token);
      await ask(thread.id, recall, later);
    } finally {
      await harness.cleanup();
    }
  },
  420000,
);
