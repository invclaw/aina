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

function fakeAgy(opts: {
  version?: string;
  pluginList: string;
  acpFork?: "default" | "none" | "fail";
  logFile?: string;
}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capability-test-"));
  dirs.push(dir);
  const binary = path.join(dir, "agy");
  const version = opts.version ?? "1.5.28";
  const acpFork = opts.acpFork ?? "default";
  const logLine = opts.logFile
    ? `printf '%s|%s|%s\\n' "$0" "$HOME" "$*" >> ${JSON.stringify(opts.logFile)}`
    : "";
  const acpBody =
    acpFork === "fail"
      ? "exit 1"
      : acpFork === "none"
        ? `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{}}}}\\n' ${JSON.stringify(version)}`
        : `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n' ${JSON.stringify(version)}`;
  fs.writeFileSync(
    binary,
    `#!/bin/sh
${logLine}
if [ "$1" = "--version" ]; then
  echo ${JSON.stringify(version)}
  exit 0
fi
if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then
  printf '%s\\n' '${opts.pluginList}'
  exit 0
fi
if [ "$1" = "models" ]; then
  printf 'model-one Model One\\n'
  exit 0
fi
if [ "$1" = "acp" ]; then
  ${acpBody}
  exit 0
fi
exit 0
`,
    { mode: 0o755 },
  );
  return binary;
}

function agentFor(binary: string, dir: string, env?: NodeJS.ProcessEnv) {
  return new AgyAcpAgent({
    binary,
    conversationsDir: dir,
    workingDir: dir,
    skipNarration: false,
    version: "test",
    stateDir: path.join(dir, "state"),
    env,
  });
}

describe.skipIf(process.platform === "win32")(
  "steering and fork capability negotiation",
  () => {
    test("advertises native steering and checkpoint fork only when probed on the resolved binary", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capability-cwd-"));
      dirs.push(dir);
      const logFile = path.join(dir, "calls.log");
      const accountHome = path.join(dir, "account-home");
      fs.mkdirSync(accountHome, { recursive: true });
      const binary = fakeAgy({
        version: "1.6.1",
        pluginList:
          '[{"name":"agy-acp-steer","enabled":true,"hooks":["agy-acp-steer"]}]',
        logFile,
      });
      const result = await agentFor(binary, dir, {
        HOME: accountHome,
        PATH: "/usr/bin:/bin",
      }).initialize();
      expect((result as any)._meta?.midTurnSteering).toBe(true);
      expect(
        (result.agentCapabilities?.sessionCapabilities?.fork as any)?._meta?.[
          "cursor-acp/checkpoint"
        ],
      ).toBe(true);
      const lines = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("|"));
      for (const [invokedBin, invokedHome] of lines) {
        expect(invokedBin).toBe(binary);
        expect(invokedHome).toBe(accountHome);
      }
    });

    test("does not advertise native steering when the plugin is disabled or absent", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capability-cwd-"));
      dirs.push(dir);
      const binary = fakeAgy({
        pluginList:
          '[{"name":"agy-acp-steer","enabled":false,"hooks":["agy-acp-steer"]}]',
      });
      const result = await agentFor(binary, dir).initialize();
      expect((result as any)._meta?.midTurnSteering).not.toBe(true);
      expect(
        (result.agentCapabilities?.sessionCapabilities?.fork as any)?._meta?.[
          "cursor-acp/checkpoint"
        ],
      ).toBe(true);
    });

    test("does not advertise fork when real ACP probe omits fork even on version >= 1.5.28", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capability-cwd-"));
      dirs.push(dir);
      const binary = fakeAgy({
        version: "2.0.0",
        acpFork: "none",
        pluginList:
          '[{"name":"agy-acp-steer","enabled":true,"hooks":["agy-acp-steer"]}]',
      });
      const result = await agentFor(binary, dir).initialize();
      expect(
        result.agentCapabilities?.sessionCapabilities?.fork,
      ).toBeUndefined();
      expect((result as any)._meta?.midTurnSteering).toBe(true);
    });
    test("forwards upstream mcpCapabilities, audio prompt capability, and antigravity systemPrompt.append metadata", async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-capability-mcp-"));
      dirs.push(dir);
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
if [ "$1" = "--version" ]; then echo "1.6.7"; exit 0; fi
if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then
  printf '%s\\n' '[{"name":"agy-acp-steer","enabled":true,"hooks":["agy-acp-steer"]}]'
  exit 0
fi
if [ "$1" = "models" ]; then printf 'gemini-4-neon-high\\tGemini Neon (High)\\n'; exit 0; fi
if [ "$1" = "acp" ]; then
  read -r _line
  printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"1.6.7"},"agentCapabilities":{"loadSession":true,"promptCapabilities":{"image":true,"audio":true,"embeddedContext":true},"mcpCapabilities":{"http":true},"sessionCapabilities":{"fork":{},"resume":{}},"_meta":{"antigravity":{"systemPrompt":{"append":true},"turnUsage":true}}}}}\\n'
  exit 0
fi
exit 0
`,
        { mode: 0o755 },
      );
      const result = await agentFor(binary, dir).initialize();
      expect((result.agentCapabilities as any)?.mcpCapabilities).toEqual({
        http: true,
      });
      expect(result.agentCapabilities?.promptCapabilities?.audio).toBe(true);
      expect(
        (result.agentCapabilities as any)?._meta?.antigravity?.systemPrompt
          ?.append,
      ).toBe(true);
      expect((result as any)._meta?.midTurnSteering).toBe(true);
      expect(
        (result.agentCapabilities?.sessionCapabilities?.fork as any)?._meta?.[
          "cursor-acp/checkpoint"
        ],
      ).toBe(true);
    });
  },
);
