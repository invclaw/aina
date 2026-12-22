import { it, expect } from "vitest";
import {
  experimental_acpAgentProbeSchema as acpAgentProbeSchema,
  experimental_probeAcpAgent as probeAcpAgent,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import "../../host.js";
it("probes codebuddy dialect _codebuddy.ai/conversations/fork support when session/fork is absent", async () => {
  const probe = await probeAcpAgent({
    command: process.execPath,
    dialectId: "workbuddy",
    args: [
      "-e",
      `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
          const req = JSON.parse(line);
          if (req.method === "initialize") {
            process.stdout.write(JSON.stringify({
              jsonrpc: "2.0",
              id: req.id,
              result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
            }) + "\\n");
            return;
          }
          if (req.method === "_codebuddy.ai/conversations/fork") {
            process.stdout.write(JSON.stringify({
              jsonrpc: "2.0",
              id: req.id,
              error: { code: -32602, message: "Fork requires this connection to own the source session" },
            }) + "\\n");
          }
        });`,
    ],
    cwd: process.cwd(),
    timeoutMs: 10_000,
  });

  expect(acpAgentProbeSchema.parse(probe)).toEqual({
    reachable: true,
    fork: true,
    checkpointFork: true,
  });
});

it("reports codebuddy fork as unsupported when an older CLI answers method not found", async () => {
  const probe = await probeAcpAgent({
    command: process.execPath,
    dialectId: "workbuddy",
    args: [
      "-e",
      `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
          const req = JSON.parse(line);
          if (req.method === "initialize") {
            process.stdout.write(JSON.stringify({
              jsonrpc: "2.0",
              id: req.id,
              result: { protocolVersion: 1, agentCapabilities: { loadSession: true } },
            }) + "\\n");
            return;
          }
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: req.id,
            error: { code: -32601, message: "Method not found" },
          }) + "\\n");
        });`,
    ],
    cwd: process.cwd(),
    timeoutMs: 10_000,
  });

  expect(probe).toEqual({
    reachable: true,
    fork: false,
    checkpointFork: false,
  });
});

it("reports codebuddy fork as unsupported when loadSession is false", async () => {
  const probe = await probeAcpAgent({
    command: process.execPath,
    dialectId: "workbuddy",
    args: [
      "-e",
      `require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
          const req = JSON.parse(line);
          if (req.method === "initialize") {
            process.stdout.write(JSON.stringify({
              jsonrpc: "2.0",
              id: req.id,
              result: { protocolVersion: 1, agentCapabilities: { loadSession: false } },
            }) + "\\n");
            return;
          }
          process.stdout.write(JSON.stringify({
            jsonrpc: "2.0",
            id: req.id,
            error: { code: -32602, message: "should not be called" },
          }) + "\\n");
        });`,
    ],
    cwd: process.cwd(),
    timeoutMs: 10_000,
  });

  expect(probe).toEqual({
    reachable: true,
    fork: false,
    checkpointFork: false,
  });
});
