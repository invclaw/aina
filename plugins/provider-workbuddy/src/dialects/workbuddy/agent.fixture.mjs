import { createInterface } from "node:readline";
const send = (message) =>
  console.log(JSON.stringify({ jsonrpc: "2.0", ...message }));
let prompt;
let expectDenial = false;
let pendingDiscard;
let restored = false;
let caps;
const done = () =>
  send({
    id: prompt,
    result: {
      stopReason: "end_turn",
      _meta: { "codebuddy.ai/conversationRequestId": "checkpoint-A" },
    },
  });
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  switch (method) {
    case "initialize":
      caps = params.clientCapabilities._meta?.["codebuddy.ai"];
      reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
      break;
    case "_codebuddy.ai/getUserInfo":
      reply({ userInfo: { token: "fixture" } });
      break;
    case "session/new":
      reply({ sessionId: "source" });
      break;
    case "session/load":
      if (params.sessionId === "broken" || params.sessionId === "unremovable") {
        send({ id, error: { code: -32603, message: "load refused" } });
        break;
      }
      restored = true;
      reply({});
      break;
    case "session/prompt": {
      prompt = id;
      if (params.prompt.some((b) => b.text === "expire")) {
        reply({
          stopReason: "end_turn",
          _meta: { "codebuddy.ai/errorMessage": "Authentication required" },
        });
        break;
      }
      if (params.prompt.some((b) => b.text === "after-login") && !restored) {
        send({
          id,
          error: { code: -32603, message: "session was not rebuilt" },
        });
        break;
      }
      const sessionId = params.sessionId;
      const update = (update) =>
        send({ method: "session/update", params: { sessionId, update } });
      if (params.prompt.some((b) => ["skip", "cancel"].includes(b.text))) {
        expectDenial = true;
        update({
          sessionUpdate: "interruption_request",
          toolCallId: "skip-" + id,
          toolName: "AskUserQuestion",
          toolInput: {
            questions: [{ question: "Continue?", options: ["Yes", "No"] }],
          },
        });
        break;
      }
      if (
        params.prompt.some((block) => block.text === "question") &&
        caps?.question
      ) {
        const toolCall = {
          toolCallId: "ask",
          rawInput: {
            questions: [
              { question: "Database?", options: ["SQLite", "Postgres"] },
            ],
          },
          _meta: { "codebuddy.ai/toolName": "AskUserQuestion" },
        };
        update({
          sessionUpdate: "tool_call",
          title: "AskUserQuestion",
          kind: "other",
          status: "in_progress",
          ...toolCall,
        });
        send({
          id: "permission",
          method: "session/request_permission",
          params: {
            sessionId,
            toolCall,
            options: [
              { optionId: "yes", name: "Allow", kind: "allow_once" },
              { optionId: "no", name: "Reject", kind: "reject_once" },
            ],
          },
        });
      } else {
        if (caps?.terminalOutput)
          update({
            sessionUpdate: "terminal_update",
            terminalId: "shell-A",
            command: "sleep 60",
            cwd: process.cwd(),
          });
        update({
          sessionUpdate: "terminal_output_chunk",
          terminalId: "shell-A",
          data: "SGVsbG8K",
        });
        done();
      }
      break;
    }
    case "_codebuddy.ai/resolveInterruption":
      reply({ resolved: true });
      if (expectDenial) {
        expectDenial = false;
        if (params.decision === "deny") done();
        break;
      }
      if (
        params.decision === "allow" &&
        Object.values(params.answers).includes("SQLite")
      )
        done();
      break;
    case "_codebuddy.ai/session/cancelBackgroundTask":
      reply({
        outcome: params.terminalId === "shell-A" ? "cancelled" : "not_found",
      });
      break;
    case "_codebuddy.ai/conversations/fork":
      if (params.discardSessionId === pendingDiscard && pendingDiscard) {
        pendingDiscard = undefined;
        if (params.discardSessionId === "unremovable")
          send({ id, error: { code: -32603, message: "cleanup refused" } });
        else reply({});
      } else if (pendingDiscard)
        send({ id, error: { code: -32603, message: "unclean fork" } });
      else if (["broken", "unremovable"].includes(params.requestId)) {
        pendingDiscard = params.requestId;
        reply({ sessionId: pendingDiscard });
      } else if (params.requestId === "duplicate")
        reply({ sessionId: "source" });
      else if (
        params.sessionId === "source" &&
        params.requestId === "checkpoint-A"
      )
        reply({ sessionId: "branch" });
      else send({ id, error: { code: -32602, message: "invalid source" } });
      break;
    default:
      if (method && id !== undefined)
        send({ id, error: { code: -32601, message: "unsupported" } });
  }
}
