import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { buildAntigravityAcp } from "../scripts/build.mjs";

async function initializeAdapter(
  entry: string,
  env: Record<string, string | undefined>,
): Promise<Record<string, unknown>> {
  const proc = Bun.spawn([process.execPath, entry], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  try {
    proc.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      })}\n`,
    );
    await proc.stdin.flush();
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = JSON.parse(line) as {
          id?: number;
          result?: Record<string, unknown>;
        };
        if (message.id === 1 && message.result) {
          reader.releaseLock();
          return message.result;
        }
      }
    }
    const stderr = await new Response(proc.stderr).text();
    throw new Error(`No initialize response from ${entry}: ${stderr}`);
  } finally {
    proc.kill();
    await proc.exited;
  }
}

describe("workspace antigravity-acp build", () => {
  test("bundles self-contained adapter, adapts hooks for bundled Bun, and preserves protocol fields", async () => {
    const work = mkdtempSync(join(tmpdir(), "bb-agy-build-"));
    try {
      const outDir = join(work, "staged");
      const home = join(work, "home");
      const stateDir = join(work, "state");
      await buildAntigravityAcp({ outDir, esbuildBuild: build });

      const entry = join(outDir, "agy-entry.mjs");
      const pluginDir = join(outDir, "plugin");
      expect(existsSync(entry)).toBe(true);
      expect(existsSync(join(outDir, "node_modules"))).toBe(false);
      expect(existsSync(join(outDir, "LICENSE"))).toBe(true);
      expect(existsSync(join(outDir, "NOTICE"))).toBe(true);
      expect(existsSync(join(outDir, "BB-PLUGINS-LICENSE"))).toBe(true);

      const bbVersion = readFileSync(join(pluginDir, "bb-version"), "utf8");
      expect(bbVersion).toMatch(/^sha256:[a-f0-9]{64}$/);

      const versionRun = Bun.spawnSync([process.execPath, entry, "--version"], {
        env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: "/nonexistent" },
      });
      expect(versionRun.exitCode).toBe(0);
      expect(versionRun.stdout.toString().trim()).toMatch(/^\d+\.\d+\.\d+$/);

      if (process.platform === "win32") return;

      const fakeAgy = join(work, "agy");
      writeFileSync(
        fakeAgy,
        `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.28;;
  "models ") printf 'gemini-3.6-flash-medium Gemini 3.6 Flash\\n';;
  "plugin list") printf '[{"name":"agy-acp-steer","enabled":true,"path":"%s","hooks":["agy-acp-steer"]}]' "${pluginDir}";;
  *) exit 1;;
esac
`,
      );
      chmodSync(fakeAgy, 0o755);

      const init = await initializeAdapter(entry, {
        HOME: home,
        PATH: "/usr/bin:/bin",
        AGY_BIN: fakeAgy,
        AGY_SKIP_DOWNLOAD: "1",
        AGY_ACP_STATE_DIR: stateDir,
      });
      const sessionCaps = (
        init.agentCapabilities as {
          sessionCapabilities?: { fork?: { _meta?: Record<string, unknown> } };
        }
      )?.sessionCapabilities;
      expect(sessionCaps?.fork?._meta?.["cursor-acp/checkpoint"]).toBe(true);
      expect(
        (init._meta as { midTurnSteering?: boolean })?.midTurnSteering,
      ).toBe(true);
      const cachedModels = JSON.parse(
        readFileSync(join(stateDir, "models.json"), "utf8"),
      ) as Array<{ value: string }>;
      expect(cachedModels.map((model) => model.value)).toEqual([
        "gemini-3.6-flash-medium",
      ]);

      const hooks = JSON.parse(
        readFileSync(join(pluginDir, "hooks.json"), "utf8"),
      ) as {
        "agy-acp-steer": {
          PreToolUse: Array<{ hooks: Array<{ command: string }> }>;
        };
      };
      const scheduleCommand =
        hooks["agy-acp-steer"].PreToolUse[0]?.hooks[0]?.command ?? "";
      expect(scheduleCommand).toContain("$BB_AGY_BUN");

      const bbHookResult = Bun.spawnSync(["/bin/sh", "-c", scheduleCommand], {
        cwd: pluginDir,
        stdin: new TextEncoder().encode("{}"),
        env: {
          PATH: "/usr/bin:/bin",
          BB_AGY_BUN: process.execPath,
          AGY_ACP_USE_BB_AUTOMATIONS: "1",
        },
      });
      expect(bbHookResult.exitCode).toBe(0);
      expect(JSON.parse(bbHookResult.stdout.toString()).decision).toBe("deny");

      const standaloneResult = Bun.spawnSync(
        ["/bin/sh", "-c", scheduleCommand],
        {
          cwd: pluginDir,
          stdin: new TextEncoder().encode("{}"),
          env: { PATH: "/usr/bin:/bin" },
        },
      );
      expect(standaloneResult.exitCode).toBe(0);
      expect(JSON.parse(standaloneResult.stdout.toString())).toEqual({});
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
