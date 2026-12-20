import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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
import { createInterface } from "node:readline";
import { text as readStreamText } from "node:stream/consumers";
import { build } from "esbuild";
import { describe, expect, test } from "vitest";
import { adaptHookManifest, buildAntigravityAcp } from "../scripts/build.mjs";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function initializeAdapter(
  entry: string,
  env: Record<string, string | undefined>,
): Promise<Record<string, unknown>> {
  const proc = spawn(process.execPath, [entry], {
    stdio: ["pipe", "pipe", "pipe"],
    env,
  });
  const stderrPromise = readStreamText(proc.stderr);
  const closed = once(proc, "close");
  try {
    proc.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      })}\n`,
    );
    for await (const line of createInterface({ input: proc.stdout })) {
      if (!line.trim()) continue;
      const message: unknown = JSON.parse(line);
      if (isRecord(message) && message.id === 1 && isRecord(message.result)) {
        return message.result;
      }
    }
    const stderr = await stderrPromise;
    throw new Error(`No initialize response from ${entry}: ${stderr}`);
  } finally {
    proc.kill();
    await closed;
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
        "agy-acp-steer": { PreInvocation: [{ command: "bun ./bad.ts" }] },
      }),
    ).toThrow(/Unexpected AGY hook command/);
  });

  test("bundles self-contained Node adapter and .mjs hooks, ignores stale private bin/agy, and probes real capabilities", async () => {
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
      expect(existsSync(join(pluginDir, "steer-hook.mjs"))).toBe(true);
      expect(existsSync(join(pluginDir, "schedule-hook.mjs"))).toBe(true);
      expect(existsSync(join(outDir, "node_modules"))).toBe(false);
      expect(existsSync(join(outDir, "LICENSE"))).toBe(true);
      expect(existsSync(join(outDir, "NOTICE"))).toBe(true);
      expect(existsSync(join(outDir, "BB-PLUGINS-LICENSE"))).toBe(true);

      const bundleSource = readFileSync(entry, "utf8");
      expect(bundleSource).not.toContain("bun:sqlite");

      const bbVersion = readFileSync(join(pluginDir, "bb-version"), "utf8");
      expect(bbVersion).toMatch(/^sha256:[a-f0-9]{64}$/);

      const versionRun = spawnSync(process.execPath, [entry, "--version"], {
        env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: "/nonexistent" },
        encoding: "utf8",
      });
      expect(versionRun.status).toBe(0);
      expect(versionRun.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);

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

      const status = spawnSync(process.execPath, [entry, "status"], {
        env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: fakeAgy },
        encoding: "utf8",
      });
      expect(status.status).toBe(0);
      const statusDiagnostic: unknown = JSON.parse(status.stdout);
      expect(
        isRecord(statusDiagnostic) && isRecord(statusDiagnostic.adapter)
          ? statusDiagnostic.adapter.hookBundleDir
          : null,
      ).toBe(pluginDir);
      const adapterRuntime =
        isRecord(statusDiagnostic) && isRecord(statusDiagnostic.adapter)
          ? statusDiagnostic.adapter.runtime
          : undefined;
      expect(isRecord(adapterRuntime) ? adapterRuntime.kind : undefined).toBe(
        "node",
      );
      expect(
        isRecord(adapterRuntime) && isRecord(adapterRuntime.sqlite)
          ? adapterRuntime.sqlite.available
          : undefined,
      ).toBe(true);

      const missingSqlite = spawnSync(process.execPath, [entry, "status"], {
        env: {
          HOME: home,
          PATH: "/usr/bin:/bin",
          AGY_BIN: fakeAgy,
          NODE_OPTIONS: "--no-experimental-sqlite",
        },
        encoding: "utf8",
      });
      expect(missingSqlite.status).toBe(0);
      const missingSqliteDiagnostic: unknown = JSON.parse(missingSqlite.stdout);
      expect(
        isRecord(missingSqliteDiagnostic)
          ? missingSqliteDiagnostic.status
          : undefined,
      ).toBe("unknown");
      const missingSqliteAdapter =
        isRecord(missingSqliteDiagnostic) &&
        isRecord(missingSqliteDiagnostic.adapter)
          ? missingSqliteDiagnostic.adapter
          : undefined;
      expect(
        isRecord(missingSqliteAdapter) &&
          isRecord(missingSqliteAdapter.runtime) &&
          isRecord(missingSqliteAdapter.runtime.sqlite)
          ? missingSqliteAdapter.runtime.sqlite.available
          : undefined,
      ).toBe(false);
      expect(
        isRecord(missingSqliteAdapter)
          ? missingSqliteAdapter.reason
          : undefined,
      ).toContain("node:sqlite");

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

      const invalidExplicit = spawnSync(process.execPath, [entry], {
        env: {
          HOME: home,
          PATH: `${work}:/usr/bin:/bin`,
          AGY_BIN: join(work, "missing-agy"),
          AGY_ACP_STATE_DIR: stateDir,
        },
        encoding: "utf8",
      });
      expect(invalidExplicit.status).not.toBe(0);
      expect(invalidExplicit.stderr).toContain("missing-agy");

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
      expect(scheduleCommand).toContain("$BB_AGY_NODE");
      expect(scheduleCommand).toContain("ELECTRON_RUN_AS_NODE=1");

      const bbHookResult = spawnSync("/bin/sh", ["-c", scheduleCommand], {
        cwd: join(home, "hook"),
        input: "{}",
        env: {
          PATH: "/usr/bin:/bin",
          BB_AGY_NODE: process.execPath,
          AGY_ACP_USE_BB_AUTOMATIONS: "1",
        },
        encoding: "utf8",
      });
      expect(bbHookResult.status).toBe(0);
      expect(JSON.parse(bbHookResult.stdout).decision).toBe("deny");

      const commands = [scheduleCommand];
      for (const event of ["PreInvocation", "PostInvocation"]) {
        const rules = steerSection?.[event];
        if (!Array.isArray(rules) || typeof rules[0]?.command !== "string")
          throw new Error(`Missing ${event}`);
        commands.push(rules[0].command);
      }
      for (const command of commands) {
        const standaloneResult = spawnSync("/bin/sh", ["-c", command], {
          cwd: join(home, "hook"),
          input: "{}",
          env: { PATH: "/usr/bin:/bin" },
          encoding: "utf8",
        });
        expect(standaloneResult.status).toBe(0);
        expect(JSON.parse(standaloneResult.stdout)).toEqual({});
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
