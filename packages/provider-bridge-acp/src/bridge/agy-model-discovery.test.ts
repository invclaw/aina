import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureBridgeJsonRpcOutput } from "@bb/provider-bridge-protocol/testing";
import { handleLine } from "./bridge.js";

let tempDir: string;
let command: string;
let stateFile: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "bb-agy-bridge-models-"));
  stateFile = path.join(tempDir, "state.json");
  const script = path.join(tempDir, "bb-agy-fake.mjs");
  await fs.writeFile(
    script,
    `
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const state = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const rl = createInterface({ input: process.stdin });

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "Antigravity", version: "0.1.0" },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { list: {}, delete: {}, resume: {}, close: {} },
        },
        authMethods: [
          {
            id: "agy-agent",
            name: "Google Sign In",
            description: "Run \`agy login\` to sign in.",
          },
        ],
      },
    }));
  } else if (msg.method === "session/new") {
    if (state.unauthenticated) {
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32000,
          message: "Authentication required. Run \`agy login\` on the machine to sign in.",
        },
      }));
      return;
    }
    const families = state.families;
    const first = families[0];
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        sessionId: "sess-1",
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: first.id,
            options: families.map((f) => ({ value: f.id, name: f.name })),
          },
          ...(first.efforts.length > 0
            ? [
                {
                  id: "thought_level",
                  name: "Thinking Level",
                  category: "thought_level",
                  type: "select",
                  currentValue: first.defaultEffort,
                  options: first.efforts.map((e) => ({
                    value: e.value,
                    name: e.label,
                  })),
                },
              ]
            : []),
        ],
        models: {
          currentModelId: first.id,
          availableModels: families.map((f) => ({
            modelId: f.id,
            name: f.name,
            _meta: {
              antigravity: {
                supportsReasoningEffort: f.efforts.length > 0,
                reasoningEfforts: f.efforts,
                ...(f.defaultEffort ? { reasoningEffort: f.defaultEffort } : {}),
              },
            },
          })),
        },
      },
    }));
  } else if (msg.method === "session/delete") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
  }
});
`,
  );
  command = path.join(tempDir, "bb-agy");
  await fs.writeFile(
    command,
    `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${script.replaceAll("'", "'\\''")}' "$@"\n`,
    { mode: 0o755 },
  );
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")(
  "AGY ACP dialect model discovery",
  () => {
    it("populates per-model reasoning efforts immediately and refreshes across back-to-back model/list calls when account models change", async () => {
      await fs.writeFile(
        stateFile,
        JSON.stringify({
          families: [
            {
              id: "gemini-4-neon",
              name: "Gemini Neon",
              defaultEffort: "high",
              efforts: [
                { value: "low", label: "Low" },
                { value: "medium", label: "Medium" },
                { value: "high", label: "High", default: true },
                { value: "xhigh", label: "Extra" },
              ],
            },
            {
              id: "gemini-pro-orchestrator-neon",
              name: "Orchestrator (Neon)",
              defaultEffort: null,
              efforts: [],
            },
            {
              id: "claude-opus-5-5",
              name: "Claude Opus 5.5",
              defaultEffort: "medium",
              efforts: [
                { value: "low", label: "Low" },
                { value: "medium", label: "Medium", default: true },
                { value: "high", label: "High" },
              ],
            },
          ],
        }),
      );

      const output = captureBridgeJsonRpcOutput();
      try {
        const sendList = (id: string) =>
          handleLine(
            JSON.stringify({
              jsonrpc: "2.0",
              id,
              method: "model/list",
              params: {
                envVars: {},
                providerOptions: {
                  acpDialect: "agy",
                  acpLaunchSpec: {
                    displayName: "Antigravity",
                    command,
                    args: [],
                    env: {},
                  },
                },
              },
            }),
          );

        sendList("list-1");
        await vi.waitFor(() =>
          expect(output.messages.some((m) => m.id === "list-1")).toBe(true),
        );
        const firstResult = output.messages.find((m) => m.id === "list-1")
          ?.result as any;
        expect(firstResult.models.map((m: any) => m.id)).toEqual([
          "gemini-4-neon",
          "gemini-pro-orchestrator-neon",
          "claude-opus-5-5",
        ]);
        const orchestrator = firstResult.models.find(
          (m: any) => m.id === "gemini-pro-orchestrator-neon",
        );
        expect(orchestrator.reasoningDiscovery).toBe("known");
        expect(orchestrator.supportedReasoningEfforts).toEqual([]);

        const claude = firstResult.models.find(
          (m: any) => m.id === "claude-opus-5-5",
        );
        expect(claude.reasoningDiscovery).toBe("known");
        expect(
          claude.supportedReasoningEfforts.map((e: any) => e.reasoningEffort),
        ).toEqual(["low", "medium", "high"]);
        expect(claude.defaultReasoningEffort).toBe("medium");

        await fs.writeFile(
          stateFile,
          JSON.stringify({
            families: [
              {
                id: "gemini-4-neon",
                name: "Gemini Neon",
                defaultEffort: "high",
                efforts: [
                  { value: "low", label: "Low" },
                  { value: "high", label: "High", default: true },
                ],
              },
            ],
          }),
        );

        sendList("list-2");
        await vi.waitFor(() =>
          expect(output.messages.some((m) => m.id === "list-2")).toBe(true),
        );
        const secondResult = output.messages.find((m) => m.id === "list-2")
          ?.result as any;
        expect(secondResult.models.map((m: any) => m.id)).toEqual([
          "gemini-4-neon",
        ]);

        await fs.writeFile(
          stateFile,
          JSON.stringify({ unauthenticated: true, families: [] }),
        );
        sendList("list-3");
        await vi.waitFor(() =>
          expect(output.messages.some((m) => m.id === "list-3")).toBe(true),
        );
        const authError = output.messages.find((m) => m.id === "list-3")
          ?.error as any;
        expect(authError?.data?.recovery?.kind).toBe("authRequired");
      } finally {
        output.restore();
      }
    });
  },
);
