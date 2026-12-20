import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const [project, machine, provider, model] = process.argv.slice(2);
const url = new URL(process.env.BB_SERVER_URL);
assert.ok(
  project &&
    machine &&
    model &&
    ["acp-agy", "acp-cursor-sdk"].includes(provider),
);
const bb = (...args) =>
  JSON.parse(
    execFileSync("bb", [...args, "--json"], {
      encoding: "utf8",
      timeout: 155000,
      maxBuffer: 8000000,
    }),
  );
const log = (id) => bb("thread", "log", id, "--all");
const turn = (e) =>
  e.type === "turn/completed" && e.data.status === "completed";
const replies = (events) =>
  events
    .filter(
      (e) => e.type === "item/completed" && e.data.item.type === "agentMessage",
    )
    .map((e) => e.data.item.text);
function finish(id) {
  bb("thread", "wait", id, "--timeout", "140s");
  const events = log(id);
  const last = events.findLast((e) => e.type === "turn/completed");
  assert.ok(last && turn(last), id);
  const previous = events.findLast(
    (e) => e.type === "turn/completed" && e.seq < last.seq,
  );
  const reply = replies(
    events.filter((e) => e.seq > (previous?.seq ?? -1) && e.seq < last.seq),
  ).at(-1);
  assert.ok(reply, `No new reply in ${id}`);
  return { last, reply };
}
const tell = (id, prompt, mode = "auto") =>
  bb("thread", "tell", id, prompt, "--mode", mode);
const token = () => randomBytes(5).toString("hex").toUpperCase();
const first = token(),
  second = token(),
  extra = token();
const remember = (t) =>
  "Remember token " + t + ". Reply only " + t + ". No tools.";
const recall =
  "List only the exact tokens you were asked to remember. No tools.";
const providerModels = bb("provider", "models", provider, "--machine", machine);
if (!providerModels.some((entry) => entry.model === model)) {
  console.error("Provider models:", JSON.stringify(providerModels));
}
assert.ok(providerModels.some((entry) => entry.model === model));
const { id } = bb(
  "thread",
  "spawn",
  "--project",
  project,
  "--machine",
  machine,
  "--provider",
  provider,
  "--model",
  model,
  "--prompt",
  remember(first),
);
const { last, reply } = finish(id);
const execution = log(id).find(
  (event) => event.type === "client/turn/requested",
).data.execution;
assert.equal(execution.model, model);
assert.equal(
  execution.permissionMode,
  provider === "acp-agy" ? "full" : "accept-edits",
);
assert.ok(last.data.providerCheckpointId, id);
assert.ok(reply.includes(first), id);
tell(id, remember(second));
const next = finish(id);
assert.ok(next.reply.includes(second));
if (provider !== "acp-cursor-sdk") {
  bb("thread", "stop", id);
  tell(id, recall);
  const resumed = finish(id);
  assert.ok(
    resumed.last.seq > next.last.seq &&
      resumed.reply.includes(first) &&
      resumed.reply.includes(second),
    id,
  );
  console.log(
    "Verified chat, model and resume",
    provider,
    model,
    id,
    first,
    second,
  );
}
const history = bb(
  "thread",
  "fork",
  id,
  "--source-seq-end",
  String(last.seq),
  "--prompt",
  recall,
).id;
const historical = finish(history).reply;
assert.ok(historical.includes(first) && !historical.includes(second), history);
const response = await fetch(
  new URL("/api/v1/plugins/side-chat/rpc/createSideChat", url),
  {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: url.origin },
    body: JSON.stringify({
      sourceThreadId: id,
      sourceSeqEnd: last.seq,
      anchorText: "Remembered tokens",
    }),
  },
);
const side = (await response.json()).result.threadId;
bb("thread", "wait", side, "--timeout", "140s");
tell(side, recall);
const sideReply = finish(side).reply;
assert.ok(sideReply.includes(first) && !sideReply.includes(second), side);
console.log("Verified checkpoint and Side Chat", id, last.seq, history, side);
tell(history, remember(extra));
assert.ok(finish(history).reply.includes(extra));
tell(side, recall);
const independent = finish(side).reply;
assert.ok(
  independent.includes(first) &&
    !independent.includes(second) &&
    !independent.includes(extra),
  side,
);
const tip = bb("thread", "fork", id, "--prompt", recall).id;
tell(id, recall);
for (const branch of [tip, id]) {
  const { reply } = finish(branch);
  assert.ok(
    reply.includes(first) && reply.includes(second) && !reply.includes(extra),
    branch,
  );
}
if (provider === "acp-agy") {
  const fixture = process.argv.includes("--fixture");
  if (!fixture) {
    const usage = bb("settings", "usage")[provider];
    assert.equal(usage.status, "ok");
    assert.ok(usage.windows.length > 0);
  }
  const marker = token();
  const secondMarker = token();
  const before = log(id).at(-1).seq;
  tell(id, "Run sleep 12 in a shell and then reply DONE.");
  if (fixture) {
    const deadline = Date.now() + 30000;
    while (
      !log(id).some(
        (e) =>
          e.seq > before &&
          (e.type === "item/agentMessage/delta" ||
            (e.type === "item/started" && e.data.item.type === "agentMessage")),
      )
    ) {
      assert.ok(Date.now() < deadline, "Peer did not begin its reply");
      await sleep(250);
    }
  } else await sleep(5000);
  assert.equal(
    tell(id, "Reply " + marker + " exactly once instead.", "steer").mode,
    "steer",
  );
  assert.equal(
    tell(
      id,
      "Also reply " + secondMarker + " after " + marker + " exactly once.",
      "steer",
    ).mode,
    "steer",
  );
  finish(id);
  const events = log(id).filter((e) => e.seq > before);
  assert.equal(events.filter((e) => e.type === "turn/completed").length, 1);
  const sent = events.filter(
    (event) =>
      event.type === "client/turn/requested" &&
      event.data.target.kind === "steer",
  );
  assert.equal(sent.length, 2);
  for (const request of sent) {
    assert.equal(
      events.filter(
        (event) =>
          event.type === "turn/input/delivery" &&
          event.data.delivery === "steer" &&
          event.data.clientRequestId === request.data.requestId,
      ).length,
      1,
    );
  }
  const combinedReply = replies(events).join("");
  assert.equal(combinedReply.split(marker).length, 2);
  assert.equal(combinedReply.split(secondMarker).length, 2);
  assert.ok(
    combinedReply.indexOf(marker) < combinedReply.indexOf(secondMarker),
    "Consecutive steers must preserve FIFO order",
  );
  console.log(
    "Verified consecutive same-turn steers",
    id,
    sent.map((request) => request.data.requestId).join(","),
    marker,
    secondMarker,
  );
  const scheduled = token();
  const scheduledAfter = events.at(-1).seq;
  if (process.env.BB_LIVE_SCHEDULE_TOOL === "1") {
    tell(
      id,
      `Call the schedule tool now with DurationSeconds 30 and Prompt "Reply only ${scheduled}. No tools." Do not call any other tool.`,
    );
    finish(id);
    const scheduleTurnEnd = log(id).at(-1).seq;
    for (
      let n = 0;
      n < 40 && !replies(log(id)).join("").includes(scheduled);
      n++
    )
      await sleep(3000);
    finish(id);
    const continuation = log(id).filter((e) => e.seq > scheduleTurnEnd);
    assert.equal(
      continuation.filter((e) => e.type === "turn/completed").length,
      1,
    );
    assert.equal(replies(continuation).join("").split(scheduled).length, 2);
    console.log("Verified schedule tool hook", id, scheduled);
  } else {
    bb(
      "automation",
      "create",
      "--project",
      project,
      "--target-thread",
      id,
      "--provider",
      provider,
      "--model",
      model,
      "--name",
      "Enhanced QA",
      "--in",
      "30s",
      "--prompt",
      "Reply only " + scheduled + ". No tools.",
    );
    for (
      let n = 0;
      n < 30 && !replies(log(id)).at(-1)?.includes(scheduled);
      n++
    )
      await sleep(4000);
    finish(id);
    const continuation = log(id).filter((e) => e.seq > scheduledAfter);
    assert.equal(
      continuation.filter((e) => e.type === "turn/completed").length,
      1,
    );
    assert.equal(replies(continuation).join("").split(scheduled).length, 2);
    console.log("Verified scheduled continuation", id, scheduled);
  }
}
console.log("Verified", provider, model, id, history, side, tip);
