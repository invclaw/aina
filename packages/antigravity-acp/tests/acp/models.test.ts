import { afterEach, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { AgyAcpAgent } from "../../src/acp/agent";

let dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

interface FakeAgyOptions {
  dir: string;
  name?: string;
  version?: string;
  modelsOutput?: string;
  modelsStderr?: string;
  modelsExitCode?: number;
  logFile?: string;
}

function writeFakeAgy(opts: FakeAgyOptions): string {
  const binary = path.join(opts.dir, opts.name ?? "agy");
  const script = path.join(opts.dir, `${opts.name ?? "agy"}.fake.mjs`);
  const version = opts.version ?? "1.6.1";
  const modelsFile = path.join(opts.dir, `${opts.name ?? "agy"}.models.out`);
  const stderrFile = path.join(opts.dir, `${opts.name ?? "agy"}.models.err`);
  fs.writeFileSync(modelsFile, opts.modelsOutput ?? "", "utf8");
  fs.writeFileSync(stderrFile, opts.modelsStderr ?? "", "utf8");
  const modelsExitCode = opts.modelsExitCode ?? 0;
  fs.writeFileSync(
    script,
    `
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const args = process.argv.slice(2);
const logFile = ${JSON.stringify(opts.logFile ?? null)};
if (logFile) appendFileSync(logFile, process.argv[1] + "|" + args.join(" ") + "\\n");

if (args[0] === "--version") {
  console.log(${JSON.stringify(version)});
  process.exit(0);
}
if (args[0] === "models") {
  if (existsSync(${JSON.stringify(stderrFile)})) {
    const err = readFileSync(${JSON.stringify(stderrFile)}, "utf8");
    if (err) process.stderr.write(err);
  }
  if (existsSync(${JSON.stringify(modelsFile)})) {
    const out = readFileSync(${JSON.stringify(modelsFile)}, "utf8");
    if (out) process.stdout.write(out);
  }
  process.exit(${modelsExitCode});
}
if (args[0] === "plugin" && args[1] === "list") {
  console.log("[]");
  process.exit(0);
}
if (args[0] === "acp") {
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (logFile) appendFileSync(logFile, "rpc:" + msg.method + ":" + JSON.stringify(msg.params ?? {}) + "\\n");
    if (msg.method === "initialize") {
      console.log(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: "Antigravity ACP Server", version: ${JSON.stringify(version)} },
          agentCapabilities: { sessionCapabilities: { fork: {}, resume: {} } },
        },
      }));
    } else if (msg.method === "session/new") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "conv-" + randomUUID().slice(0, 8) } }));
    } else if (msg.method === "session/resume" || msg.method === "session/load") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: msg.params.sessionId } }));
    } else if (msg.method === "session/set_config_option") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }));
    } else if (msg.method === "session/prompt") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }));
    } else if (msg.id !== undefined) {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
    }
  });
}
`,
    "utf8",
  );
  fs.writeFileSync(
    binary,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return binary;
}

const FULL_ACCOUNT_MODELS = [
  "gemini-4-neon-high\tGemini Neon (High)",
  "gemini-4-neon-xhigh\tGemini Neon (XHigh)",
  "gemini-4-neon-medium\tGemini Neon (Medium)",
  "gemini-4-neon-low\tGemini Neon (Low)",
  "gemini-4-carbon-medium\tGemini Carbon (Medium)",
  "gemini-4-carbon-high\tGemini Carbon (High)",
  "gemini-4-carbon-low\tGemini Carbon (Low)",
  "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
  "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
  "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
  "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
  "future-nova-9-low\tFuture Nova 9 (Low)",
  "future-nova-9-high\tFuture Nova 9 (High)",
].join("\n");

const GEMINI_ONLY_MODELS = [
  "gemini-4-neon-high\tGemini Neon (High)",
  "gemini-4-neon-medium\tGemini Neon (Medium)",
  "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
].join("\n");

function writeOAuthToken(homeDir: string, token: string): void {
  const tokenPath = path.join(
    homeDir,
    ".gemini",
    "antigravity-cli",
    "antigravity-oauth-token",
  );
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
  fs.writeFileSync(tokenPath, token, { mode: 0o600 });
}

function makeClient() {
  return {
    updates: [] as unknown[],
    async update(_sessionId: string, update: unknown) {
      this.updates.push(update);
    },
  };
}

describe.skipIf(process.platform === "win32")(
  "account model discovery, context-scoped caching, and reasoning controls",
  () => {
    test("discovers Gemini, Claude, and unlisted models from agy models with per-family reasoning controls and omits ineffective thought_level", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-models-disc-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      writeOAuthToken(home, "account-a-token");
      const binary = writeFakeAgy({
        dir: work,
        modelsOutput: FULL_ACCOUNT_MODELS,
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: path.join(
          home,
          ".gemini",
          "antigravity-cli",
          "conversations",
        ),
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const client = makeClient();
      const created = await agent.newSession({ cwd: work }, client as never);

      const modelOption = created.configOptions?.find(
        (opt) => opt.id === "model",
      ) as any;
      expect(modelOption?.currentValue).toBe("gemini-4-neon");
      expect(modelOption?.options.map((o: any) => o.value)).toEqual([
        "gemini-4-neon",
        "gemini-4-carbon",
        "gemini-pro-orchestrator-neon",
        "claude-opus-5-5",
        "future-nova-9",
      ]);

      const neonThought = created.configOptions?.find(
        (opt) => opt.id === "thought_level",
      ) as any;
      expect(neonThought?.currentValue).toBe("high");
      expect(neonThought?.options.map((o: any) => o.value)).toEqual([
        "low",
        "medium",
        "high",
        "xhigh",
      ]);

      const claudeState = await agent.setConfigOption({
        sessionId: created.sessionId,
        configId: "model",
        value: "claude-opus-5-5",
      });
      const claudeThought = claudeState.configOptions?.find(
        (opt) => opt.id === "thought_level",
      ) as any;
      expect(claudeThought?.currentValue).toBe("medium");
      expect(claudeThought?.options.map((o: any) => o.value)).toEqual([
        "low",
        "medium",
        "high",
      ]);

      await expect(
        agent.setConfigOption({
          sessionId: created.sessionId,
          configId: "thought_level",
          value: "xhigh",
        }),
      ).rejects.toThrow(/xhigh/i);

      const orchestratorState = await agent.setConfigOption({
        sessionId: created.sessionId,
        configId: "model",
        value: "gemini-pro-orchestrator-neon",
      });
      expect(
        orchestratorState.configOptions?.find(
          (opt) => opt.id === "thought_level",
        ),
      ).toBeUndefined();

      await expect(
        agent.setConfigOption({
          sessionId: created.sessionId,
          configId: "thought_level",
          value: "medium",
        }),
      ).rejects.toThrow(/reasoning|thought_level/i);

      const sessionModels = (created as any).models?.availableModels as any[];
      const orchMeta = sessionModels?.find(
        (m) => m.modelId === "gemini-pro-orchestrator-neon",
      )?._meta?.antigravity;
      expect(orchMeta?.reasoningEfforts).toEqual([]);
      const claudeMeta = sessionModels?.find(
        (m) => m.modelId === "claude-opus-5-5",
      )?._meta?.antigravity;
      expect(claudeMeta?.reasoningEfforts?.map((e: any) => e.value)).toEqual([
        "low",
        "medium",
        "high",
      ]);
      expect(claudeMeta?.reasoningEffort).toBe("medium");
    });

    test("never invents hardcoded DEFAULT_MODELS when agy models fails without a matching cache", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-models-empty-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      fs.mkdirSync(home, { recursive: true });
      const binary = writeFakeAgy({
        dir: work,
        modelsExitCode: 1,
        modelsStderr: "Error: network unreachable",
      });

      const agent = new AgyAcpAgent({
        binary,
        conversationsDir: path.join(home, "conversations"),
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env: { HOME: home, PATH: "/usr/bin:/bin" },
      });

      const listed = await agent.listModels();
      expect(listed.models).toEqual([]);
      expect(listed.currentModelId).toBeUndefined();
    });

    test("refreshes on account credential and CLI version changes, isolates caches, and uses cache only for temporary outages", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-models-cache-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const convDir = path.join(
        home,
        ".gemini",
        "antigravity-cli",
        "conversations",
      );
      writeOAuthToken(home, "account-a-token");

      const binary = writeFakeAgy({
        dir: work,
        version: "1.6.0",
        modelsOutput: FULL_ACCOUNT_MODELS,
      });

      const makeAgent = () =>
        new AgyAcpAgent({
          binary,
          conversationsDir: convDir,
          workingDir: work,
          skipNarration: false,
          version: "test",
          stateDir,
          env: { HOME: home, PATH: "/usr/bin:/bin" },
        });

      const client = makeClient();
      const first = await makeAgent().newSession(
        { cwd: work },
        client as never,
      );
      const firstIds = (
        first.configOptions?.find((o) => o.id === "model") as any
      )?.options.map((o: any) => o.value);
      expect(firstIds).toContain("claude-opus-5-5");

      writeFakeAgy({
        dir: work,
        version: "1.6.0",
        modelsExitCode: 1,
        modelsStderr: "dial tcp: temporary failure in name resolution",
      });
      const duringOutage = await makeAgent().newSession(
        { cwd: work },
        client as never,
      );
      const outageIds = (
        duringOutage.configOptions?.find((o) => o.id === "model") as any
      )?.options.map((o: any) => o.value);
      expect(outageIds).toContain("claude-opus-5-5");

      writeOAuthToken(home, "account-b-token");
      const switchedOutage = await makeAgent().newSession(
        { cwd: work },
        client as never,
      );
      expect(
        switchedOutage.configOptions?.find((o) => o.id === "model"),
      ).toBeUndefined();

      writeFakeAgy({
        dir: work,
        version: "1.6.0",
        modelsOutput: GEMINI_ONLY_MODELS,
      });
      const accountB = await makeAgent().newSession(
        { cwd: work },
        client as never,
      );
      const accountBIds = (
        accountB.configOptions?.find((o) => o.id === "model") as any
      )?.options.map((o: any) => o.value);
      expect(accountBIds).toEqual([
        "gemini-4-neon",
        "gemini-pro-orchestrator-neon",
      ]);

      writeFakeAgy({
        dir: work,
        version: "1.6.1",
        modelsExitCode: 1,
        modelsStderr: "temporary backend timeout",
      });
      const upgradedOutage = await makeAgent().newSession(
        { cwd: work },
        client as never,
      );
      expect(
        upgradedOutage.configOptions?.find((o) => o.id === "model"),
      ).toBeUndefined();
    });

    test("clears cached models and raises Authentication required when agy models reports signed-out state", async () => {
      const work = fs.mkdtempSync(path.join(os.tmpdir(), "agy-models-auth-"));
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      writeOAuthToken(home, "account-a-token");
      const binary = writeFakeAgy({
        dir: work,
        modelsOutput: FULL_ACCOUNT_MODELS,
      });

      const makeAgent = () =>
        new AgyAcpAgent({
          binary,
          conversationsDir: path.join(home, "conversations"),
          workingDir: work,
          skipNarration: false,
          version: "test",
          stateDir,
          env: { HOME: home, PATH: "/usr/bin:/bin" },
        });

      const client = makeClient();
      await makeAgent().newSession({ cwd: work }, client as never);

      writeFakeAgy({
        dir: work,
        modelsExitCode: 1,
        modelsStderr: "Error: Please sign in to list available models.",
      });
      await expect(
        makeAgent().newSession({ cwd: work }, client as never),
      ).rejects.toThrow(/Authentication required/i);
    });

    test("reports unavailable selections without substitution on setConfigOption and resumed session prompt, and executes concrete variant IDs", async () => {
      const work = fs.mkdtempSync(
        path.join(os.tmpdir(), "agy-models-unavail-"),
      );
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      const logFile = path.join(work, "agy.log");
      writeOAuthToken(home, "account-a-token");
      const binary = writeFakeAgy({
        dir: work,
        modelsOutput: FULL_ACCOUNT_MODELS,
        logFile,
      });

      const env = { HOME: home, PATH: "/usr/bin:/bin" };
      const convDir = path.join(home, "conversations");
      const client = makeClient();

      const agentA = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env,
      });

      const created = await agentA.newSession({ cwd: work }, client as never);
      await agentA.setConfigOption({
        sessionId: created.sessionId,
        configId: "model",
        value: "claude-opus-5-5",
      });
      await agentA.setConfigOption({
        sessionId: created.sessionId,
        configId: "thought_level",
        value: "high",
      });

      await agentA.prompt(
        {
          sessionId: created.sessionId,
          prompt: [{ type: "text", text: "hello" }],
        },
        client as never,
      );
      const logLines = fs.readFileSync(logFile, "utf8");
      expect(logLines).toContain(
        '"configId":"model","value":"claude-opus-5-5"',
      );
      expect(logLines).toContain('"configId":"thought_level","value":"high"');

      const legacySet = await agentA.setConfigOption({
        sessionId: created.sessionId,
        configId: "model",
        value: "claude-opus-5-5-low",
      });
      const legacyModelOpt = legacySet.configOptions?.find(
        (o) => o.id === "model",
      ) as any;
      expect(legacyModelOpt?.currentValue).toBe("claude-opus-5-5-low");

      writeOAuthToken(home, "account-b-token");
      writeFakeAgy({
        dir: work,
        modelsOutput: GEMINI_ONLY_MODELS,
        logFile,
      });

      const agentB = new AgyAcpAgent({
        binary,
        conversationsDir: convDir,
        workingDir: work,
        skipNarration: false,
        version: "test",
        stateDir,
        env,
      });

      const logCountBefore = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n").length;
      await expect(
        agentB.prompt(
          {
            sessionId: created.sessionId,
            prompt: [{ type: "text", text: "continue" }],
          },
          client as never,
        ),
      ).rejects.toThrow(/claude-opus-5-5/i);
      const callsAfter = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .slice(logCountBefore);
      expect(
        callsAfter.some((line) => line.includes("rpc:session/prompt")),
      ).toBe(false);

      const freshB = await agentB.newSession({ cwd: work }, client as never);
      await expect(
        agentB.setConfigOption({
          sessionId: freshB.sessionId,
          configId: "model",
          value: "claude-opus-5-5",
        }),
      ).rejects.toThrow(/claude-opus-5-5/i);

      const resumedB = await agentB.resumeSession(
        { sessionId: created.sessionId, cwd: work },
        client as never,
      );
      const resumedModelOpt = resumedB.configOptions?.find(
        (o) => o.id === "model",
      ) as any;
      expect(resumedModelOpt?.currentValue).toBe("claude-opus-5-5-low");
      expect(resumedModelOpt?.options.map((o: any) => o.value)).not.toContain(
        "claude-opus-5-5-low",
      );
      expect(
        resumedB.configOptions?.find((o) => o.id === "thought_level"),
      ).toBeUndefined();
    });

    test("retries live discovery on a live agent after a temporary outage and clears cache on stdout sign-in errors", async () => {
      const work = fs.mkdtempSync(
        path.join(os.tmpdir(), "agy-models-recover-"),
      );
      dirs.push(work);
      const home = path.join(work, "home");
      const stateDir = path.join(work, "state");
      writeOAuthToken(home, "account-a-token");
      const binary = writeFakeAgy({
        dir: work,
        version: "1.6.1",
        modelsOutput: FULL_ACCOUNT_MODELS,
      });

      const makeAgent = () =>
        new AgyAcpAgent({
          binary,
          conversationsDir: path.join(home, "conversations"),
          workingDir: work,
          skipNarration: false,
          version: "test",
          stateDir,
          env: { HOME: home, PATH: "/usr/bin:/bin" },
        });

      const client = makeClient();
      await makeAgent().newSession({ cwd: work }, client as never);

      writeFakeAgy({
        dir: work,
        version: "1.6.1",
        modelsExitCode: 1,
        modelsStderr: "temporary network error",
      });
      const liveAgent = makeAgent();
      const cachedSession = await liveAgent.newSession(
        { cwd: work },
        client as never,
      );
      expect(
        (
          cachedSession.configOptions?.find((o) => o.id === "model") as any
        )?.options.map((o: any) => o.value),
      ).toContain("claude-opus-5-5");

      writeFakeAgy({
        dir: work,
        version: "1.6.1",
        modelsOutput: GEMINI_ONLY_MODELS,
      });
      const recovered = await liveAgent.newSession(
        { cwd: work },
        client as never,
      );
      expect(
        (
          recovered.configOptions?.find((o) => o.id === "model") as any
        )?.options.map((o: any) => o.value),
      ).toEqual(["gemini-4-neon", "gemini-pro-orchestrator-neon"]);

      writeFakeAgy({
        dir: work,
        version: "1.6.1",
        modelsExitCode: 0,
        modelsOutput: "Please sign in to list available models.",
      });
      await expect(
        makeAgent().newSession({ cwd: work }, client as never),
      ).rejects.toThrow(/Authentication required/i);
    });
  },
);
