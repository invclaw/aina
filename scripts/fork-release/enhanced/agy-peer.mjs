import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

if (process.argv[2] === "--version") {
  console.log("1.5.28");
  process.exit(0);
}
if (process.argv[2] === "status") {
  console.log(
    JSON.stringify({
      status: "ready",
      installedVersion: "1.5.28",
      statusMessage: null,
    }),
  );
  process.exit(0);
}
const native = process.argv.includes("acp");
const checkpoint = "cursor-acp/checkpoint";
const send = (message) =>
  console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const file = (id) => join(process.env.HOME, `baseline-${id}.json`);
const load = (id) => JSON.parse(readFileSync(file(id), "utf8"));
const save = (id, state) => writeFileSync(file(id), JSON.stringify(state));
const models = (state) => ({
  models: {
    currentModelId: state.model,
    availableModels: ["default", "selected"].map((modelId) => ({
      modelId,
      name: modelId,
    })),
  },
});
let pending;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params: p } = JSON.parse(line);
  if (id === undefined) continue;
  const reply = (result) => send({ id, result });
  if (method === "initialize") {
    reply({
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: {
          resume: {},
          fork: native ? {} : { _meta: { [checkpoint]: true } },
        },
      },
      ...(!native && { _meta: { midTurnSteering: true } }),
    });
  } else if (method === "session/new" || method === "session/fork") {
    const state =
      method === "session/new"
        ? { model: "default", turns: [] }
        : load(p.sessionId);
    const point = p._meta?.[checkpoint];
    if (point) state.turns = state.turns.slice(0, Number(point));
    const sessionId = randomUUID();
    save(sessionId, state);
    reply({ sessionId, ...models(state) });
  } else if (method === "session/load" || method === "session/resume") {
    reply(models(load(p.sessionId)));
  } else if (method === "session/set_model") {
    const state = load(p.sessionId);
    state.model = p.modelId;
    save(p.sessionId, state);
    reply(models(state));
  } else if (method === "session/prompt") {
    const state = load(p.sessionId);
    const text = p.prompt.map((part) => part.text).join("\n");
    if (text.includes("Run sleep 12")) {
      pending = { id, sessionId: p.sessionId };
      continue;
    }
    const remember = text.match(/Remember token ([0-9A-F]{10})/);
    const correction = text.match(/Reply ([0-9A-F]{10}) exactly once instead/);
    const scheduled = text.match(/Reply only ([0-9A-F]{10})/);
    if (correction && pending?.sessionId !== p.sessionId)
      throw Error("No running prompt");
    const answer =
      state.model !== "selected"
        ? "Wrong model"
        : (remember?.[1] ??
          correction?.[1] ??
          scheduled?.[1] ??
          state.turns.filter(Boolean).join(" "));
    state.turns.push(remember?.[1] ?? null);
    save(p.sessionId, state);
    send({
      method: "session/update",
      params: {
        sessionId: p.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: answer || "No tokens" },
        },
      },
    });
    if (correction) reply({ stopReason: "end_turn" });
    send({
      id: pending?.id ?? id,
      result: {
        stopReason: "end_turn",
        ...(!native && { _meta: { [checkpoint]: String(state.turns.length) } }),
      },
    });
    pending = undefined;
  } else send({ id, error: { code: -32601, message: method } });
}
