import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const launcher = process.argv[2];
const cwd = await mkdtemp(path.join(tmpdir(), "workbuddy-wire-"));
const command = launcher ? process.execPath : "codebuddy";
const args = launcher
  ? [path.resolve(launcher), "--serve", "--acp", "--acp-transport", "stdio"]
  : ["--acp"];
const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "ignore"] });
const lines = createInterface({ input: child.stdout });
const pending = new Map();
const events = new Set();
const answered = new Set();
const stopped = new Set();
let id = 0;
const send = (packet) =>
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
function call(method, params) {
  const key = ++id;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(key);
      reject(new Error(method + " timed out"));
    }, 60000);
    pending.set(key, (reply) => {
      clearTimeout(timer);
      pending.delete(key);
      if (reply.error)
        reject(new Error(method + " returned " + reply.error.code));
      else resolve(reply.result);
    });
    send({ method, id: key, params });
  });
}
const actions = [];
function answer(sessionId, toolCallId, input) {
  if (!toolCallId || answered.has(toolCallId) || !input?.questions?.length)
    return;
  answered.add(toolCallId);
  const answers = Object.fromEntries(
    input.questions.map((q) => [q.question, "SQLite"]),
  );
  actions.push(
    call("_codebuddy.ai/resolveInterruption", {
      sessionId,
      toolCallId,
      decision: "allow",
      answers,
    }).then((result) => {
      console.log("answer", result.resolved);
      assert.equal(result.resolved, true);
    }),
  );
}
lines.on("line", (line) => {
  if (!line.trim().startsWith("{")) return;
  const message = JSON.parse(line);
  if (!message.method) {
    pending.get(message.id)?.(message);
    return;
  }
  const { sessionId, update, toolCall, options } = message.params ?? {};
  if (message.method === "session/request_permission") {
    const question =
      toolCall?._meta?.["codebuddy.ai/toolName"] === "AskUserQuestion";
    if (question) answer(sessionId, toolCall.toolCallId, toolCall.rawInput);
    const option = options.find(
      (o) => o.kind === (question ? "allow_once" : "reject_once"),
    );
    send({
      id: message.id,
      result: {
        outcome: option
          ? { outcome: "selected", optionId: option.optionId }
          : { outcome: "cancelled" },
      },
    });
  }
  if (!update) return;
  events.add(update.sessionUpdate);
  const tool = update._meta?.["codebuddy.ai/toolName"];
  if (tool) events.add(tool);
  const req =
    update.sessionUpdate === "interruption_request"
      ? update
      : update._meta?.["codebuddy.ai/interruptionRequest"];
  if (req?.toolName === "AskUserQuestion")
    answer(
      sessionId,
      req.toolCallId ?? req.interruptionId?.replace(/^ir-/, ""),
      req.toolInput,
    );
  if (
    update.sessionUpdate === "terminal_update" &&
    update.terminalId &&
    update.command === "sleep 20" &&
    !stopped.has(update.terminalId)
  ) {
    stopped.add(update.terminalId);
    actions.push(
      call("_codebuddy.ai/session/cancelBackgroundTask", {
        sessionId,
        terminalId: update.terminalId,
      }).then((r) => {
        console.log("stop", r.outcome);
        assert.equal(r.outcome, "cancelled");
      }),
    );
  }
});
try {
  console.log("launch", command, ...args);
  await call("initialize", {
    protocolVersion: 1,
    clientCapabilities: {
      _meta: { "codebuddy.ai": { question: true, terminalOutput: true } },
    },
  });
  const { sessionId, models } = await call("session/new", {
    cwd,
    mcpServers: [],
  });
  const modelId = "hy4std";
  assert(
    models?.availableModels.some((m) => m.modelId === modelId),
    "Free model unavailable",
  );
  assert.equal(
    (await call("session/set_model", { sessionId, modelId })).modelId,
    modelId,
  );
  async function prompt(text) {
    const result = await call("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text }],
    });
    assert.equal(result.stopReason, "end_turn");
    assert(
      !result._meta?.["codebuddy.ai/errorMessage"],
      "Prompt returned a vendor error",
    );
    console.log(
      "completed",
      modelId,
      result._meta?.compact?.status ?? "",
      Array.from(events),
    );
    events.clear();
  }
  const marker = randomUUID();
  const missing = await call("_codebuddy.ai/session/cancelBackgroundTask", {
    sessionId,
    terminalId: marker,
  });
  assert.equal(missing.outcome, "not_found");
  const idle = await call("session/steer", {
    sessionId,
    contentBlocks: [{ type: "text", text: "probe" }],
  });
  assert.equal(idle.steered, false);
  await prompt("Do not use tools. Reply only READY.");
  const method = "_codebuddy.ai/conversations/fork";
  const fork = await call(method, { sessionId });
  assert(fork.sessionId && fork.sessionId !== sessionId);
  await call(method, { sessionId, discardSessionId: fork.sessionId });
  console.log("tip fork and discard succeeded");
  if (process.env.BB_WORKBUDDY_INTERACTIVE === "1") {
    await prompt(
      "Use the native AskUserQuestion tool now. Ask Database? with options SQLite and Postgres. Do not answer yourself. After receiving an answer reply OK.",
    );
    await prompt(
      "Use Bash with run_in_background=true to execute exactly sleep 20. Do nothing else. If denied do not retry.",
    );
    await prompt("/compact");
    await Promise.all(actions);
    assert(answered.size > 0, "No native question observed");
    assert(stopped.size > 0, "No stoppable background task observed");
    console.log(
      "questions",
      answered.size,
      "terminal stops requested",
      stopped.size,
    );
  }
} finally {
  lines.close();
  child.kill();
  await rm(cwd, { recursive: true, force: true });
}
