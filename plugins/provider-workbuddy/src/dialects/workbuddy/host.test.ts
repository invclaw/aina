import { it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { experimental_createBridgeJsonRpcTestHarness as harness } from "@get-bb/plugin-sdk/provider-bridge/testing";
import { experimental_providerBridge as bridge } from "../../host.js";

it("routes a full-access question through the user, forks its checkpoint and stops a cross-turn command", async () => {
  const rpc = harness((line) => bridge.handleLine(line));
  const options = {
    permissionMode: "full",
    permissionScope: "full",
    approvalReviewer: null,
    permissionEscalation: null,
  };
  const launch = {
    cwd: process.cwd(),
    instructionMode: "append",
    options: {
      ...options,
      providerOptions: {
        acpDialect: "workbuddy",
        acpLaunchSpec: {
          displayName: "WorkBuddy",
          command: process.execPath,
          args: [
            fileURLToPath(new URL("./agent.fixture.mjs", import.meta.url)),
          ],
          env: {},
        },
      },
    },
  };
  const source = { threadId: "thread-source", providerThreadId: "source" };
  let id = 0;
  const request = async (
    method: string,
    params: Parameters<typeof rpc.sendRequest>[2],
  ) => {
    const key = ++id;
    rpc.sendRequest(key, method, params);
    const reply = await rpc.waitForResponse(key);
    expect(reply.error).toBeUndefined();
    return reply.result;
  };
  const turn = (text: string) =>
    request("turn/start", {
      ...source,
      clientRequestId: "creq_abcdefghjk",
      input: [{ type: "text", text, mentions: [] }],
      options,
    });
  try {
    expect(
      await request("thread/start", { ...launch, threadId: source.threadId }),
    ).toMatchObject({ providerThreadId: "source" });
    await turn("question");
    await expect
      .poll(() =>
        rpc.messages.find(
          (message) => message.method === "interaction/request",
        ),
      )
      .toBeDefined();
    const interaction = rpc.messages.find(
      (message) => message.method === "interaction/request",
    );
    expect(interaction?.params).toMatchObject({
      payload: { kind: "user_question", questions: [{ prompt: "Database?" }] },
    });
    bridge.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: interaction?.id,
        result: {
          kind: "user_answer",
          answers: { q_0: { selected: ["SQLite"] } },
        },
      }),
    );
    await expect
      .poll(() => JSON.stringify(rpc.messages))
      .toContain("checkpoint-A");
    for (const action of ["skip", "cancel"]) {
      const from = rpc.messages.length;
      await turn(action);
      await expect
        .poll(() =>
          rpc.messages
            .slice(from)
            .find((m) => m.method === "interaction/request"),
        )
        .toBeDefined();
      const question = rpc.messages
        .slice(from)
        .find((m) => m.method === "interaction/request");
      bridge.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: question?.id,
          ...(action === "skip"
            ? { result: { kind: "user_answer", answers: {} } }
            : { error: { code: -32800, message: "Cancelled" } }),
        }),
      );
      await expect
        .poll(() => JSON.stringify(rpc.messages.slice(from)))
        .toContain("checkpoint-A");
    }
    for (const checkpoint of ["broken", "unremovable", "duplicate"]) {
      const key = ++id;
      rpc.sendRequest(key, "thread/fork", {
        ...launch,
        threadId: "bad-" + checkpoint,
        sourceProviderThreadId: "source",
        sourceProviderCheckpointId: checkpoint,
      });
      const failure = await rpc.waitForResponse(key);
      expect(failure.error?.message).toContain(
        checkpoint === "duplicate" ? "active session ID" : "load refused",
      );
    }
    const fork = z.object({ providerThreadId: z.string() }).parse(
      await request("thread/fork", {
        ...launch,
        threadId: "thread-branch",
        sourceProviderThreadId: "source",
        sourceProviderCheckpointId: "checkpoint-A",
      }),
    );
    expect(fork.providerThreadId).toBe("branch");
    await request("thread/stop", {
      threadId: "thread-branch",
      ...fork,
      intent: "interrupt",
      activeTurnId: null,
    });
    await turn("background");
    await expect.poll(() => JSON.stringify(rpc.messages)).toContain("shell-A");
    await expect.poll(() => JSON.stringify(rpc.messages)).toContain("SGVsbG8K");
    expect(
      await request("thread/backgroundTask/stop", {
        ...source,
        familyId: "shell-A",
      }),
    ).toEqual({});
    await turn("expire");
    await expect
      .poll(() => JSON.stringify(rpc.messages))
      .toContain("Authentication required");
    const count = rpc.messages.length;
    await turn("after-login");
    await expect
      .poll(() => JSON.stringify(rpc.messages.slice(count)))
      .toContain("checkpoint-A");
  } finally {
    try {
      await request("thread/stop", {
        ...source,
        intent: "interrupt",
        activeTurnId: null,
      });
    } finally {
      rpc.restore();
    }
  }
}, 30000);
