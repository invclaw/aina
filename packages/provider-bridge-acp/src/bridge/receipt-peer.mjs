import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const receipts = process.env.FAKE_ACP_RECEIPTS.split(",");
const batch = [];
let primary;
function reply(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function record(request) {
  const text = request.params.prompt.map((block) => block.text).join("\n");
  appendFileSync(process.env.FAKE_ACP_PROMPT_LOG, JSON.stringify(text) + "\n");
}
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  appendFileSync(process.env.FAKE_ACP_REQUEST_LOG, line + "\n");
  const { id, method, params } = message;
  if (method === "initialize") {
    reply(id, {
      protocolVersion: 1,
      agentCapabilities: {},
      _meta: { midTurnSteering: true, "bb/steerReceipts": true },
    });
  } else if (method === "session/new") {
    reply(id, { sessionId: "receipt-session" });
  } else if (method === "session/prompt") {
    if (params._meta?.["bb/steerReceipts"] === "primary") {
      record(message);
      if (primary && receipts[0] === "continue") {
        primary = message;
        batch.length = 0;
        receipts[0] = "confirmed";
      } else if (primary) reply(id, { stopReason: "end_turn" });
      else primary = message;
    } else {
      batch.push(message);
      if (batch.length !== receipts.length || receipts[0].startsWith("stop"))
        continue;
      batch.forEach((request, index) => {
        if (receipts[index] === "confirmed") record(request);
      });
      reply(primary.id, { stopReason: "end_turn" });
      for (let i = batch.length - 1; i >= 0; i--)
        reply(batch[i].id, {
          stopReason: "end_turn",
          _meta: {
            "bb/steerReceipt":
              receipts[i] === "continue" ? "queueRequired" : receipts[i],
          },
        });
    }
  } else if (method === "session/cancel") {
    batch.forEach(
      (request, index) =>
        (receipts[0] !== "stopTimeout" || index !== 0) &&
        reply(request.id, {
          stopReason: "end_turn",
          _meta: { "bb/steerReceipt": index === 0 ? "unknown" : "notSent" },
        }),
    );
    if (primary) reply(primary.id, { stopReason: "cancelled" });
  } else if (id !== undefined) reply(id, {});
}
