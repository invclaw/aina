import { installWorkBuddy } from "../../helpers/workbuddy.js";
import { fileURLToPath } from "node:url";
import { isUserQuestionPendingInteraction } from "@bb/domain";
import { expect, it } from "vitest";
import {
  createHostThread,
  listThreadInteractions,
  resolveThreadInteraction,
  getThreadEvents,
} from "../../helpers/api.js";
import {
  waitForEventType,
  waitForThreadStatus,
} from "../../helpers/assertions.js";
import { createProjectFixture } from "../../helpers/fixtures.js";
import { createIntegrationHarness } from "../../helpers/harness.js";

it.each(["question", "skip"])(
  "resumes a full-access WorkBuddy turn after a native interaction (%s)",
  async (action) => {
    const harness = await createIntegrationHarness({
      builtinPlugins: ["ask-user-question"],
    });
    try {
      await installWorkBuddy(harness.serverUrl);
      const agent = {
        id: "workbuddy",
        supportsNativeUserQuestion: true,
        displayName: "WorkBuddy",
        command: process.execPath,
        args: [
          fileURLToPath(
            new URL(
              "../../../../plugins/provider-workbuddy/src/dialects/workbuddy/agent.fixture.mjs",
              import.meta.url,
            ),
          ),
        ],
      };
      const settings = await fetch(
        harness.serverUrl + "/api/v1/plugins/provider-workbuddy/settings",
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            values: { customAgents: JSON.stringify([agent]) },
          }),
        },
      );
      expect(settings.status, await settings.clone().text()).toBe(200);
      const project = await createProjectFixture(harness, {
        name: "WorkBuddy questions",
      });
      const thread = await createHostThread(harness.api, {
        projectId: project.id,
        hostId: harness.hostId,
        providerId: "acp-workbuddy",
        execution: { model: "acp-default", permissionMode: "full" },
        workspace: { type: "unmanaged", path: harness.repoDir },
        input: [{ type: "text", text: action, mentions: [] }],
      });
      await waitForEventType(
        harness.api,
        thread.id,
        "system/interaction/lifecycle",
        10000,
      ).catch(async (error) => {
        throw new Error(
          JSON.stringify(
            (await getThreadEvents(harness.api, thread.id)).slice(-2),
          ),
          { cause: error },
        );
      });
      const interactions = await listThreadInteractions(harness.api, thread.id);
      expect(interactions).toHaveLength(1);
      const question = interactions.find(isUserQuestionPendingInteraction);
      if (!question) throw new Error("Missing native question");
      expect(question.payload.questions[0]?.prompt).toBe(
        action === "skip" ? "Continue?" : "Database?",
      );
      await resolveThreadInteraction({
        api: harness.api,
        threadId: thread.id,
        interactionId: question.id,
        resolution: {
          kind: "user_answer",
          answers: action === "skip" ? {} : { q_0: { selected: ["SQLite"] } },
        },
      });
      await waitForThreadStatus(harness.api, thread.id, "idle", 20000);
      expect(await listThreadInteractions(harness.api, thread.id)).toEqual([]);
      const events = await getThreadEvents(harness.api, thread.id);
      expect(events.find((e) => e.type === "turn/completed")?.data.status).toBe(
        "completed",
      );
    } finally {
      await harness.cleanup();
    }
  },
);
