import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { buildAntigravityAcp } from "../../scripts/build.mjs";
import { probeAgyCli } from "../../src/agy/cli";
import {
  adaptHookManifestForWindows,
  formatWindowsHookCommand,
} from "../../src/agy/hooks";

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});

async function fixture() {
  const home = mkdtempSync(join(tmpdir(), "bb hooks "));
  homes.push(home);
  const { pluginDir, bbVersion } = await buildAntigravityAcp({
    outDir: join(home, "release"),
  });
  const installed = join(home, "installed");
  const binary = join(home, "agy");
  writeFileSync(
    binary,
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.6.1;;
  "models ") echo 'model-1 Model 1';;
  "acp ") read -r line; echo '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"version":"1.6.1"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}';;
  "plugin list")
    printf '[{"name":"other","enabled":true,"hooks":["other"]}'
    if [ -d "$HOME/installed" ] || [ -f "$HOME/dangling" ]; then
      printf ',{"name":"agy-acp-steer","enabled":true,"path":"%s/installed","hooks":["agy-acp-steer"]}' "$HOME"
    fi
    echo ']';;
  "plugin install")
    echo "$3" >> "$HOME/installs"
    if [ -f "$HOME/fail" ]; then echo 'disk full' >&2; exit 1; fi
    rm -rf "$HOME/installed" && cp -R "$3" "$HOME/installed"
    if [ -f "$HOME/corrupt" ]; then echo broken > "$HOME/installed/hooks.json"; fi;;
  *) exit 1;;
esac`,
    { mode: 0o755 },
  );
  const probe = (
    hookBundleDir = pluginDir,
    extra?: {
      platform?: NodeJS.Platform;
      hookRuntime?: { execPath: string; isElectron?: boolean };
    },
  ) =>
    probeAgyCli({
      env: { HOME: home, AGY_BIN: binary, PATH: "/bin:/usr/bin" },
      hookBundleDir,
      ...extra,
    });
  return { home, installed, pluginDir, bbVersion, probe };
}

test("formats Windows hook commands with quoted runtime path and no POSIX shell syntax", () => {
  const nodeCmd = formatWindowsHookCommand("./steer-hook.mjs pre", {
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    isElectron: false,
  });
  expect(nodeCmd).toBe(
    '"C:\\Program Files\\nodejs\\node.exe" ./steer-hook.mjs pre',
  );
  expect(nodeCmd).not.toContain("if [");
  expect(nodeCmd).not.toContain("exec ");

  const electronCmd = formatWindowsHookCommand("./schedule-hook.mjs", {
    execPath: "C:\\Users\\Alice\\AppData\\Local\\BB\\BB.exe",
    isElectron: true,
  });
  expect(electronCmd).toBe(
    'set "ELECTRON_RUN_AS_NODE=1" && "C:\\Users\\Alice\\AppData\\Local\\BB\\BB.exe" ./schedule-hook.mjs',
  );

  const adapted = adaptHookManifestForWindows(
    {
      "agy-acp-steer": {
        PreInvocation: [
          {
            type: "command",
            command:
              'if [ -n "$BB_AGY_NODE" ]; then ELECTRON_RUN_AS_NODE=1 exec "$BB_AGY_NODE" ./steer-hook.mjs pre; else echo \'{}\'; fi',
            timeout: 10,
          },
        ],
        PostInvocation: [
          {
            type: "command",
            command: "node ./steer-hook.mjs post",
            timeout: 10,
          },
        ],
        PreToolUse: [
          {
            matcher: "^schedule$",
            hooks: [
              {
                type: "command",
                command: "node ./schedule-hook.mjs",
                timeout: 10,
              },
            ],
          },
        ],
      },
    },
    { execPath: "C:\\Program Files\\nodejs\\node.exe", isElectron: false },
  );
  const steer = adapted["agy-acp-steer"] as Record<string, any>;
  expect(steer.PreInvocation[0].command).toBe(
    '"C:\\Program Files\\nodejs\\node.exe" ./steer-hook.mjs pre',
  );
  expect(steer.PostInvocation[0].command).toBe(
    '"C:\\Program Files\\nodejs\\node.exe" ./steer-hook.mjs post',
  );
  expect(steer.PreToolUse[0].hooks[0].command).toBe(
    '"C:\\Program Files\\nodejs\\node.exe" ./schedule-hook.mjs',
  );
});

const unixTest = test.skipIf(process.platform === "win32");
unixTest("repairs a dangling registration once", async () => {
  const { home, probe, pluginDir } = await fixture();
  writeFileSync(join(home, "dangling"), "");
  expect((await probe()).hookProbe?.repair).toBe("repaired");
  expect((await probe()).hookProbe?.available).toBe(true);
  expect(readFileSync(join(home, "installs"), "utf8")).toBe(`${pluginDir}\n`);
});

unixTest(
  "diagnoses broken bundle before changing the installed plugin",
  async () => {
    const { home, probe, pluginDir } = await fixture();
    writeFileSync(join(pluginDir, "hooks.json"), "broken");
    const diagnostic = await probe();
    expect(diagnostic.hookProbe?.repair).toBeUndefined();
    expect(diagnostic.capabilities.scheduling.reason).toMatch(
      /Reinstall BB\.$/,
    );
    expect(existsSync(join(home, "installs"))).toBe(false);
  },
);

unixTest(
  "rejects a successful install with broken files, reports repair errors and recovers",
  async () => {
    const { home, probe } = await fixture();
    writeFileSync(join(home, "corrupt"), "");
    const damaged = await probe();
    expect(damaged.hookProbe?.repair).toBe("failed");
    expect(damaged.capabilities.steering.available).toBe(false);
    rmSync(join(home, "corrupt"));
    writeFileSync(join(home, "fail"), "");
    const failed = await probe();
    expect(failed.status).toBe("ready");
    expect(failed.capabilities.chat.available).toBe(true);
    expect(failed.capabilities.checkpointFork.available).toBe(true);
    for (const capability of [
      failed.capabilities.steering,
      failed.capabilities.scheduling,
    ]) {
      expect(capability.available).toBe(false);
      expect(capability.reason).toMatch(/disk full.*repair/);
    }
    rmSync(join(home, "fail"));
    const recovered = await probe();
    expect(recovered.capabilities.steering.available).toBe(true);
    expect(recovered.capabilities.scheduling.available).toBe(true);
    expect(recovered.statusMessage).toBeNull();
  },
);

unixTest(
  "preserves a same-name plugin with different commands and unrelated registrations",
  async () => {
    const { home, installed, probe } = await fixture();
    cpSync(join(import.meta.dirname, "../../plugin"), installed, {
      recursive: true,
    });
    writeFileSync(join(installed, "hooks.json"), "custom");
    const diagnostic = await probe();
    expect(diagnostic.capabilities.steering.reason).toMatch(/conflict/);
    expect(readFileSync(join(installed, "hooks.json"), "utf8")).toBe("custom");
    expect(existsSync(join(home, "installs"))).toBe(false);
  },
);

unixTest(
  "upgrades a previous Bun-based BB hook registration to Node .mjs once without duplicates",
  async () => {
    const { home, installed, pluginDir, bbVersion, probe } = await fixture();
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, "plugin.json"),
      JSON.stringify({ name: "agy-acp-steer", description: "old bun hook" }),
    );
    writeFileSync(
      join(installed, "hooks.json"),
      JSON.stringify({
        "agy-acp-steer": {
          PreInvocation: [
            {
              type: "command",
              command:
                'if [ -n "$BB_AGY_BUN" ]; then exec "$BB_AGY_BUN" ./steer-hook.ts pre; else echo \'{}\'; fi',
              timeout: 10,
            },
          ],
        },
      }),
    );
    writeFileSync(join(installed, "steer-hook.ts"), "// legacy bun steer hook");
    writeFileSync(
      join(installed, "schedule-hook.ts"),
      "// legacy bun schedule hook",
    );
    writeFileSync(join(installed, "bb-version"), `sha256:${"b".repeat(64)}`);

    const upgraded = await probe();
    expect(upgraded.hookProbe?.repair).toBe("repaired");
    expect(upgraded.capabilities.steering.available).toBe(true);
    expect(upgraded.capabilities.scheduling.available).toBe(true);
    expect(readFileSync(join(installed, "bb-version"), "utf8")).toBe(bbVersion);
    expect(existsSync(join(installed, "steer-hook.mjs"))).toBe(true);
    expect(existsSync(join(installed, "schedule-hook.mjs"))).toBe(true);
    expect(existsSync(join(installed, "steer-hook.ts"))).toBe(false);
    expect(existsSync(join(installed, "schedule-hook.ts"))).toBe(false);
    const installedHooks = readFileSync(join(installed, "hooks.json"), "utf8");
    expect(installedHooks).toContain("$BB_AGY_NODE");
    expect(installedHooks).toContain("ELECTRON_RUN_AS_NODE=1");
    expect(installedHooks).not.toContain("$BB_AGY_BUN");

    const repeated = await probe();
    expect(repeated.hookProbe?.repair).toBeUndefined();
    expect(repeated.hookProbe?.available).toBe(true);
    expect(readFileSync(join(home, "installs"), "utf8")).toBe(`${pluginDir}\n`);
  },
);

unixTest(
  "adopts a matching manual install once and repairs damage after relocation",
  async () => {
    const { home, installed, pluginDir, bbVersion, probe } = await fixture();
    cpSync(pluginDir, installed, { recursive: true });
    rmSync(join(installed, "bb-version"));

    expect((await probe()).hookProbe?.repair).toBe("adopted");
    expect(readFileSync(join(installed, "bb-version"), "utf8")).toBe(bbVersion);
    const moved = join(home, "new release");
    renameSync(pluginDir, moved);
    writeFileSync(join(installed, "schedule-hook.mjs"), "broken");
    expect((await probe(moved)).hookProbe?.repair).toBe("repaired");
    expect(readFileSync(join(installed, "schedule-hook.mjs"))).toEqual(
      readFileSync(join(moved, "schedule-hook.mjs")),
    );
    expect((await probe(moved)).hookProbe?.available).toBe(true);
    expect(readFileSync(join(home, "installs"), "utf8")).toBe(
      `${pluginDir}\n${moved}\n`,
    );
  },
);

unixTest(
  "on win32 installs shell-free runtime-bound hooks once and repairs when execPath changes",
  async () => {
    const { home, installed, pluginDir, probe } = await fixture();
    const firstExec = "C:\\Program Files\\BB\\node.exe";
    const secondExec = "C:\\Users\\Dev\\AppData\\Local\\BB\\BB.exe";

    const first = await probe(pluginDir, {
      platform: "win32",
      hookRuntime: { execPath: firstExec, isElectron: false },
    });
    expect(first.hookProbe?.repair).toBe("installed");
    expect(first.capabilities.steering.available).toBe(true);
    expect(first.capabilities.scheduling.available).toBe(true);
    const firstHooks = JSON.parse(
      readFileSync(join(installed, "hooks.json"), "utf8"),
    );
    expect(firstHooks["agy-acp-steer"].PreInvocation[0].command).toBe(
      `"${firstExec}" ./steer-hook.mjs pre`,
    );

    const repeated = await probe(pluginDir, {
      platform: "win32",
      hookRuntime: { execPath: firstExec, isElectron: false },
    });
    expect(repeated.hookProbe?.repair).toBeUndefined();
    expect(
      readFileSync(join(home, "installs"), "utf8").trim().split("\n"),
    ).toHaveLength(1);

    const relocated = await probe(pluginDir, {
      platform: "win32",
      hookRuntime: { execPath: secondExec, isElectron: true },
    });
    expect(relocated.hookProbe?.repair).toBe("repaired");
    const secondHooks = JSON.parse(
      readFileSync(join(installed, "hooks.json"), "utf8"),
    );
    expect(secondHooks["agy-acp-steer"].PreInvocation[0].command).toBe(
      `set "ELECTRON_RUN_AS_NODE=1" && "${secondExec}" ./steer-hook.mjs pre`,
    );
  },
);
