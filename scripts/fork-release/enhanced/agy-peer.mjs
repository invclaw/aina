import assert from "node:assert/strict";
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
assert.ok(
  process.argv.length === 2,
  `Unexpected CLI command ${process.argv[2]}`,
);
const checkpoint = "cursor-acp/checkpoint";
const send = (message) =>
  console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
const file = (id) => join(process.env.HOME, `baseline-${id}.json`);
function load(id) {
  assert.match(id, /^[a-f0-9-]{36}$/);
  const state = JSON.parse(readFileSync(file(id), "utf8"));
  assert.ok(["default", "selected"].includes(state.model));
  assert.ok(
    Array.isArray(state.turns) &&
      state.turns.every(
        (turn) =>
          Array.isArray(turn) &&
          turn.every((token) => typeof token === "string"),
      ),
  );
  return state;
}
function message(sessionId, text) {
  send({
    method: "session/update",
    params: {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text },
      },
    },
  });
}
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
const sessions = new Set();
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params: p } = JSON.parse(line);
  if (id === undefined) continue;
  assert.equal(typeof method, "string");
  const reply = (result) => send({ id, result });
  if (method === "initialize") {
    reply({
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: {
          resume: {},
          fork: { _meta: { [checkpoint]: true } },
        },
      },
      _meta: { midTurnSteering: true },
    });
  } else if (method === "session/new" || method === "session/fork") {
    const state =
      method === "session/new"
        ? { model: "default", turns: [] }
        : load(p.sessionId);
    const point = p._meta?.[checkpoint];
    if (point !== undefined) {
      assert.match(point, /^[1-9][0-9]*$/);
      assert.ok(Number(point) <= state.turns.length);
      state.turns = state.turns.slice(0, Number(point));
    }
    const sessionId = randomUUID();
    sessions.add(sessionId);
    save(sessionId, state);
    reply({ sessionId, ...models(state) });
  } else if (method === "session/load" || method === "session/resume") {
    sessions.add(p.sessionId);
    reply(models(load(p.sessionId)));
  } else if (method === "session/set_model") {
    const state = load(p.sessionId);
    assert.ok(["selected", "default"].includes(p.modelId));
    state.model = p.modelId;
    save(p.sessionId, state);
    reply(models(state));
  } else if (method === "session/prompt") {
    const state = load(p.sessionId);
    assert.ok(sessions.has(p.sessionId), "Prompt without new, fork or resume");
    assert.ok(Array.isArray(p.prompt));
    const text = p.prompt
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    if (text.includes("Run sleep 12")) {
      pending = { id, sessionId: p.sessionId, corrections: [] };
      message(p.sessionId, "Ready for correction. ");
      continue;
    }
    const remember = text.match(/Remember token ([0-9A-F]{10})/);
    const correction = text.match(/Reply ([0-9A-F]{10}) exactly once instead/);
    const correction2 = text.match(
      /Also reply ([0-9A-F]{10}) after ([0-9A-F]{10}) exactly once/,
    );
    const scheduled = text.match(/Reply only ([0-9A-F]{10})/);
    if ((correction || correction2) && pending?.sessionId !== p.sessionId) {
      send({ id, error: { code: -32000, message: "No running prompt" } });
      continue;
    }
    if (correction) {
      pending.corrections.push(correction[1]);
      reply({ stopReason: "end_turn" });
      continue;
    }
    if (correction2) {
      pending.corrections.push(correction2[1]);
      const answer =
        state.model !== "selected"
          ? "Wrong model"
          : pending.corrections.join(" ");
      state.turns.push([]);
      save(p.sessionId, state);
      message(p.sessionId, answer);
      reply({ stopReason: "end_turn" });
      send({
        id: pending.id,
        result: {
          stopReason: "end_turn",
          _meta: { [checkpoint]: String(state.turns.length) },
        },
      });
      pending = undefined;
      continue;
    }
    const answer =
      state.model !== "selected"
        ? "Wrong model"
        : (remember?.[1] ?? scheduled?.[1] ?? state.turns.flat().join(" "));
    state.turns.push(remember ? [remember[1]] : []);
    save(p.sessionId, state);
    message(p.sessionId, answer || "No tokens");
    send({
      id: pending?.id ?? id,
      result: {
        stopReason: "end_turn",
        _meta: { [checkpoint]: String(state.turns.length) },
      },
    });
    pending = undefined;
  } else send({ id, error: { code: -32601, message: method } });
}
