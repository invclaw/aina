import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { adaptHookManifest, buildAntigravityAcp } from "../scripts/build.mjs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
        const message: unknown = JSON.parse(line);
        if (isRecord(message) && message.id === 1 && isRecord(message.result)) {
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
  test("rejects missing or empty agy-acp-steer hook manifests", () => {
    expect(() => adaptHookManifest({})).toThrow(/agy-acp-steer/);
    expect(() => adaptHookManifest({ "agy-acp-steer": {} })).toThrow(
      /No hook commands/,
    );
    expect(() =>
      adaptHookManifest({
        "agy-acp-steer": { PreInvocation: [{ command: "node ./bad.js" }] },
      }),
    ).toThrow(/Unexpected AGY hook command/);
  });

  test("bundles self-contained adapter, ignores stale private bin/agy, probes real capabilities, and adapts hooks for bundled Bun", async () => {
    const work = mkdtempSync(join(tmpdir(), "bb-agy-build-"));
    try {
      const outDir = join(work, "staged");
      const home = join(work, "home");
      mkdirSync(home);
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

      const stalePrivateDir = join(outDir, "bin");
      mkdirSync(stalePrivateDir, { recursive: true });
      const stalePrivateAgy = join(stalePrivateDir, "agy");
      writeFileSync(
        stalePrivateAgy,
        `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.24;;
  "models ") printf 'stale-model Stale Model\\n';;
  "plugin list") echo '[]';;
  "acp ") exit 1;;
  *) exit 1;;
esac
`,
      );
      chmodSync(stalePrivateAgy, 0o755);

      const fakeAgy = join(work, "agy");
      writeFileSync(
        fakeAgy,
        `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.28;;
  "models ") printf 'gemini-3.6-flash-medium Gemini 3.6 Flash\\n';;
  "plugin list")
    if [ -d "$HOME/hook" ]; then
      printf '[{"name":"agy-acp-steer","enabled":true,"path":"%s/hook","hooks":["agy-acp-steer"]}]' "$HOME"
    else echo '[]'; fi;;
  "plugin install") cp -R "$3" "$HOME/hook";;
  "acp ")
    read -r _line
    printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"1.5.28"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n';;
  *) exit 1;;
esac
`,
      );
      chmodSync(fakeAgy, 0o755);

      const init = await initializeAdapter(entry, {
        HOME: home,
        PATH: "/usr/bin:/bin",
        AGY_BIN: fakeAgy,
        AGY_ACP_STATE_DIR: stateDir,
      });
      const agentCaps = isRecord(init.agentCapabilities)
        ? init.agentCapabilities
        : undefined;
      const sessionCaps = isRecord(agentCaps?.sessionCapabilities)
        ? agentCaps.sessionCapabilities
        : undefined;
      const forkCaps = isRecord(sessionCaps?.fork)
        ? sessionCaps.fork
        : undefined;
      const forkMeta = isRecord(forkCaps?._meta) ? forkCaps._meta : undefined;
      expect(forkMeta?.["cursor-acp/checkpoint"]).toBe(true);

      const initMeta = isRecord(init._meta) ? init._meta : undefined;
      expect(initMeta?.midTurnSteering).toBe(true);
      expect(readFileSync(join(home, "hook", "bb-version"), "utf8")).toBe(
        bbVersion,
      );

      const cachedRaw: unknown = JSON.parse(
        readFileSync(join(stateDir, "models.json"), "utf8"),
      );
      expect(isRecord(cachedRaw)).toBe(true);
      expect(isRecord(cachedRaw) ? cachedRaw.version : undefined).toBe(2);
      const entries =
        isRecord(cachedRaw) && isRecord(cachedRaw.entries)
          ? Object.values(cachedRaw.entries).filter(isRecord)
          : [];
      expect(entries.length).toBe(1);
      expect(entries[0]?.binary).toBe(fakeAgy);
      expect(entries[0]?.cliVersion).toBe("1.5.28");
      expect(entries[0]?.accountHome).toBe(home);
      const cachedValues = Array.isArray(entries[0]?.models)
        ? entries[0].models
            .filter(isRecord)
            .map((model) =>
              typeof model.value === "string" ? model.value : "",
            )
        : [];
      expect(cachedValues).toEqual(["gemini-3.6-flash-medium"]);

      const invalidExplicit = Bun.spawnSync([process.execPath, entry], {
        env: {
          HOME: home,
          PATH: `${work}:/usr/bin:/bin`,
          AGY_BIN: join(work, "missing-agy"),
          AGY_ACP_STATE_DIR: stateDir,
        },
      });
      expect(invalidExplicit.exitCode).not.toBe(0);
      expect(invalidExplicit.stderr.toString()).toContain("missing-agy");

      const hooksRaw: unknown = JSON.parse(
        readFileSync(join(home, "hook", "hooks.json"), "utf8"),
      );
      const steerSection =
        isRecord(hooksRaw) && isRecord(hooksRaw["agy-acp-steer"])
          ? hooksRaw["agy-acp-steer"]
          : undefined;
      const preToolUse = Array.isArray(steerSection?.PreToolUse)
        ? steerSection.PreToolUse[0]
        : undefined;
      const nestedHooks =
        isRecord(preToolUse) && Array.isArray(preToolUse.hooks)
          ? preToolUse.hooks[0]
          : undefined;
      const scheduleCommand =
        isRecord(nestedHooks) && typeof nestedHooks.command === "string"
          ? nestedHooks.command
          : "";
      expect(scheduleCommand).toContain("$BB_AGY_BUN");

      const bbHookResult = Bun.spawnSync(["/bin/sh", "-c", scheduleCommand], {
        cwd: join(home, "hook"),
        stdin: new TextEncoder().encode("{}"),
        env: {
          PATH: "/usr/bin:/bin",
          BB_AGY_BUN: process.execPath,
          AGY_ACP_USE_BB_AUTOMATIONS: "1",
        },
      });
      expect(bbHookResult.exitCode).toBe(0);
      expect(JSON.parse(bbHookResult.stdout.toString()).decision).toBe("deny");

      const commands = [scheduleCommand];
      for (const event of ["PreInvocation", "PostInvocation"]) {
        const rules = steerSection?.[event];
        if (!Array.isArray(rules) || typeof rules[0]?.command !== "string")
          throw new Error(`Missing ${event}`);
        commands.push(rules[0].command);
      }
      for (const command of commands) {
        const standaloneResult = Bun.spawnSync(["/bin/sh", "-c", command], {
          cwd: join(home, "hook"),
          stdin: new TextEncoder().encode("{}"),
          env: { PATH: "/usr/bin:/bin" },
        });
        expect(standaloneResult.exitCode).toBe(0);
        expect(JSON.parse(standaloneResult.stdout.toString())).toEqual({});
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
