import { describe, expect, it, vi } from "vitest";
import {
  collectLogPayloads,
  runCommand,
  setupCommandOutputTestEnvironment,
  stubServerApi,
  type CommandRegistrar,
} from "../helpers/command-output-harness.js";
import { registerThreadCommands } from "../../commands/thread/index.js";

describe("bb thread pane command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerThreadCommands(program, () => "http://server");

  it("rejects an unknown action before sending a request", async () => {
    const paneAction = vi.fn(async () => ({ delivered: 1 }));
    stubServerApi({ "v1.threads.:id.pane-action.$post": paneAction });

    await expect(
      runCommand(["thread", "pane", "expand", "thr_explicit"], register),
    ).rejects.toThrow();
    expect(paneAction).not.toHaveBeenCalled();
  });

  it.each(["pin", "unpin", "toggle-pin"] as const)(
    "sends the %s pane action and prints the result",
    async (action) => {
      const paneAction = vi.fn(async () => ({ delivered: 2 }));
      stubServerApi({ "v1.threads.:id.pane-action.$post": paneAction });
      const logSpy = vi.mocked(console.log);

      await runCommand(
        ["thread", "pane", action, "thr_explicit", "--json"],
        register,
      );

      expect(paneAction).toHaveBeenCalledWith({
        param: { id: "thr_explicit" },
        json: { action },
      });
      expect(JSON.parse(collectLogPayloads(logSpy).join("\n"))).toEqual({
        threadId: "thr_explicit",
        action,
        delivered: 2,
      });
    },
  );
});
