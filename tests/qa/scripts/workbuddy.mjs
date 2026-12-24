import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
function bb(...args) {
  return JSON.parse(
    execFileSync("bb", [...args, "--json"], {
      encoding: "utf8",
      timeout: 90000,
      maxBuffer: 8 * 1024 * 1024,
    }),
  );
}
const project = process.argv[2] ?? process.env.BB_PROJECT_ID;
const environment = process.argv[3] ?? process.env.BB_ENVIRONMENT_ID;
assert(
  project && environment,
  "Pass the project ID and environment ID as arguments or run in a bb thread.",
);
const model = "hy4std";
const provider = "acp-codebuddy";
const config = JSON.parse(
  bb("plugin", "config", "provider-workbuddy").values.customAgents,
);
const agent = config.find((a) => a.id === "codebuddy");
assert.equal(agent?.dialect, "workbuddy");
assert.equal(agent.command, "codebuddy");
assert.deepEqual(agent.args, ["--acp"]);
assert(
  bb("provider", "models", provider).some((m) => m.id === model),
  "HY4 unavailable",
);
const token = randomUUID().slice(0, 8);
const thread = bb(
  "thread",
  "spawn",
  "--project",
  project,
  "--environment",
  environment,
  "--provider",
  provider,
  "--model",
  model,
  "--permission-mode",
  "accept-edits",
  "--prompt",
  "Do not use tools. Remember the code " + token + ". Reply only READY.",
);
async function verify(turn, answer) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const events = bb("thread", "log", thread.id, "--all");
    const end = events.filter((e) => e.type === "turn/completed")[turn];
    if (end) {
      assert.equal(end.data.status, "completed");
      const text = events
        .filter(
          (e) =>
            e.scope?.turnId === end.scope.turnId &&
            e.type === "item/agentMessage/delta",
        )
        .map((e) => e.data.delta)
        .join("");
      assert(
        text.includes(answer),
        "Expected response not found in turn " + (turn + 1),
      );
      const info = bb("thread", "show", thread.id);
      assert.equal(info.executionOptions.model, model);
      console.log("Verified", provider, model, thread.id, "turn", turn + 1);
      return;
    }
    await sleep(1500);
  }
  throw new Error("No completed turn on " + thread.id);
}
try {
  await verify(0, "READY");
  bb(
    "thread",
    "tell",
    thread.id,
    "Without tools, reply only with the code I asked you to remember.",
    "--model",
    model,
    "--mode",
    "queue",
  );
  await verify(1, token);
} finally {
  bb("thread", "archive", thread.id);
}
