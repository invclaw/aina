import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { buildAntigravityAcp } from "../../../packages/antigravity-acp/scripts/build.mjs";
import { stageAgyLauncher, stageAgyUsage } from "./stage-usage.mjs";
import { initialize, verifyPluginInstructions } from "./smoke.mjs";

function writeFixtureAgy(
  filePath,
  {
    version = "1.5.28",
    acpFork = "default",
    installedHookDir,
    logFile,
    models = ["gemini-3.6-flash-medium Gemini 3.6 Flash"],
  } = {},
) {
  const logLine = logFile
    ? `printf '%s|%s|%s\\n' "$0" "$HOME" "$*" >> ${JSON.stringify(logFile)}`
    : "";
  const acpLine =
    acpFork === "fail"
      ? "exit 1"
      : acpFork === "none"
        ? `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{}}}}\\n' ${JSON.stringify(version)}`
        : `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n' ${JSON.stringify(version)}`;
  const hookBlock = installedHookDir
    ? `"plugin list")
    if [ -d ${JSON.stringify(installedHookDir)} ]; then
      printf '[{"name":"agy-acp-steer","enabled":true,"path":"%s","hooks":["agy-acp-steer"]}]' ${JSON.stringify(installedHookDir)}
    else
      echo '[]'
    fi;;
  "plugin install")
    /bin/rm -rf ${JSON.stringify(installedHookDir)}
    /bin/cp -R "$3" ${JSON.stringify(installedHookDir)};;`
    : `"plugin list") echo '[]';;`;

  writeFileSync(
    filePath,
    `#!/bin/sh
${logLine}
case "$1 $2" in
  "--version ") echo ${JSON.stringify(version)};;
  "models ") printf '%s\\n' ${models.map((m) => JSON.stringify(m)).join(" ")};;
  ${hookBlock}
  "acp ") ${acpLine};;
  "--print /usage") printf 'Models\\tDaily Limit Remaining\\t72.5%%\\t\\n';;
  "login ") echo "login-ok:$0:$HOME";;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  return filePath;
}

function makePathWithoutBun(dir) {
  const cleanBin = join(dir, "clean-path");
  mkdirSync(cleanBin, { recursive: true });
  for (const tool of ["sh", "rm", "cp"]) {
    const candidate = existsSync(`/bin/${tool}`)
      ? `/bin/${tool}`
      : `/usr/bin/${tool}`;
    if (existsSync(candidate)) {
      symlinkSync(candidate, join(cleanBin, tool));
    }
  }
  return cleanBin;
}

await test("enhanced installation instructions cover both bundled optional plugins", async () => {
  await verifyPluginInstructions(import.meta.dirname);
});

await test("enhanced adapter pins omit external AGY launcher and adapter repositories", () => {
  const versions = JSON.parse(
    readFileSync(join(import.meta.dirname, "versions.json"), "utf8"),
  );
  assert.equal("agy" in versions, false);
  assert.equal("plugins" in versions, false);
  assert.equal(typeof versions.cursor, "string");
});

await test("workspace-built AGY adapter uses one CLI, ignores stale private bin/agy, and runs without system Bun", async (t) => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "bb-agy-workspace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "../../..");
  const staged = await buildAntigravityAcp({
    outDir: join(dir, "antigravity-acp"),
    sourceDir: join(repo, "packages/antigravity-acp"),
    esbuildBuild: build,
  });
  await stageAgyLauncher(repo, dir, build);
  await stageAgyUsage(repo, dir, build);
  assert.equal(existsSync(join(staged.outDir, "node_modules")), false);

  const stalePrivateBin = join(staged.outDir, "bin");
  mkdirSync(stalePrivateBin, { recursive: true });
  writeFixtureAgy(join(stalePrivateBin, "agy"), {
    version: "1.5.24",
    acpFork: "fail",
  });

  const cleanPath = makePathWithoutBun(dir);
  const pathAgyDir = join(dir, "path-agy");
  mkdirSync(pathAgyDir, { recursive: true });
  writeFixtureAgy(join(pathAgyDir, "agy"), {
    version: "1.5.24",
    acpFork: "default",
  });

  const installedHook = join(dir, "installed-hook");
  const logFile = join(dir, "invocations.log");
  const accountHome = join(dir, "account-home");
  mkdirSync(accountHome, { recursive: true });
  const fakeAgy = writeFixtureAgy(join(dir, "explicit-agy"), {
    version: "1.5.28",
    installedHookDir: installedHook,
    logFile,
  });
  const env = {
    HOME: accountHome,
    PATH: `${pathAgyDir}:${cleanPath}`,
    AGY_BIN: fakeAgy,
    AGY_ACP_STATE_DIR: join(dir, "state"),
  };
  const wrapper = join(dir, "agy.mjs");

  const repaired = JSON.parse(
    execFileSync(process.execPath, [wrapper, "repair"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(repaired.status, "ready");
  assert.equal(repaired.statusMessage, null);
  assert.equal(repaired.executablePath, fakeAgy);
  assert.equal(repaired.executableSource, "explicit");
  assert.equal(repaired.installedVersion, "1.5.28");
  assert.equal(repaired.capabilities.checkpointFork.available, true);
  assert.equal(repaired.capabilities.steering.available, true);
  assert.equal(repaired.hookProbe.repair, "installed");
  writeFileSync(join(installedHook, "bb-version"), "a".repeat(40));
  const upgraded = JSON.parse(
    execFileSync(process.execPath, [wrapper, "repair"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(upgraded.hookProbe.repair, "repaired");
  assert.equal(upgraded.capabilities.scheduling.available, true);
  const repeated = JSON.parse(
    execFileSync(process.execPath, [wrapper, "repair"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(repeated.hookProbe.status, "ready");
  assert.equal(repeated.hookProbe.repair, undefined);

  const loginOut = execFileSync(process.execPath, [wrapper, "login"], {
    env,
    encoding: "utf8",
  }).trim();
  assert.equal(loginOut, `login-ok:${fakeAgy}:${accountHome}`);

  const usageResult = JSON.parse(
    execFileSync(process.execPath, [wrapper, "usage"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(usageResult.usage.status, "ok");

  const whichBun = spawnSync("which", ["bun"], { encoding: "utf8" });
  const bunPath = whichBun.status === 0 ? whichBun.stdout.trim() : "";
  if (bunPath) {
    symlinkSync(bunPath, join(dir, "bun"));
    assert.notEqual(
      spawnSync("/bin/sh", ["-c", "command -v bun"], {
        env: { PATH: env.PATH },
      }).status,
      0,
    );

    const version = execFileSync(process.execPath, [wrapper, "--version"], {
      env: { HOME: accountHome, PATH: cleanPath },
      encoding: "utf8",
    }).trim();
    assert.match(version, /^\d+\.\d+\.\d+$/);

    const launcher = join(dir, "bb-agy");
    writeFileSync(
      launcher,
      `#!/bin/sh\nexec "${process.execPath}" "${wrapper}" "$@"\n`,
      { mode: 0o755 },
    );
    const caps = await initialize(launcher, env);
    assert.equal(
      caps.agentCapabilities.sessionCapabilities.fork._meta[
        "cursor-acp/checkpoint"
      ],
      true,
    );
    assert.equal(caps._meta.midTurnSteering, true);

    const hookManifest = JSON.parse(
      readFileSync(join(installedHook, "hooks.json"), "utf8"),
    );
    const scheduleCmd =
      hookManifest["agy-acp-steer"].PreToolUse[0].hooks[0].command;
    const hookRun = spawnSync("/bin/sh", ["-c", scheduleCmd], {
      cwd: installedHook,
      input: "{}",
      env: {
        PATH: cleanPath,
        BB_AGY_NODE: process.execPath,
        AGY_ACP_USE_BB_AUTOMATIONS: "1",
      },
      encoding: "utf8",
    });
    assert.equal(hookRun.status, 0);
    assert.equal(JSON.parse(hookRun.stdout).decision, "deny");
  }

  const calls = readFileSync(logFile, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split("|"));
  assert.ok(calls.length >= 6);
  for (const [invokedBin, invokedHome] of calls) {
    assert.equal(invokedBin, fakeAgy);
    assert.equal(invokedHome, accountHome);
  }
});

await test("reports invalid explicit paths clearly without falling back to PATH and handles upgrades", async (t) => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "bb-agy-resolve-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "../../..");
  await stageAgyLauncher(repo, dir, build);
  await stageAgyUsage(repo, dir, build);
  const wrapper = join(dir, "agy.mjs");

  const pathDir = join(dir, "path-bin");
  mkdirSync(pathDir, { recursive: true });
  const installedHook = join(dir, "hook");
  const pathAgy = writeFixtureAgy(join(pathDir, "agy"), {
    version: "1.5.24",
    acpFork: "default",
  });

  const oldPathStatus = JSON.parse(
    execFileSync(process.execPath, [wrapper, "status"], {
      env: { HOME: dir, PATH: `${pathDir}:/usr/bin:/bin` },
      encoding: "utf8",
    }),
  );
  assert.equal(oldPathStatus.status, "ready");
  assert.equal(oldPathStatus.executablePath, pathAgy);
  assert.equal(oldPathStatus.executableSource, "path");
  assert.equal(oldPathStatus.outdated, true);
  assert.equal(oldPathStatus.capabilities.tipFork.available, true);
  assert.equal(oldPathStatus.capabilities.checkpointFork.available, false);
  assert.match(oldPathStatus.statusMessage, /1\.5\.28/);
  assert.equal(oldPathStatus.hookProbe.status, "missing");
  const repair = JSON.parse(
    execFileSync(process.execPath, [wrapper, "repair"], {
      env: { HOME: dir, PATH: `${pathDir}:/usr/bin:/bin` },
      encoding: "utf8",
    }),
  );
  assert.match(repair.statusMessage, /Reinstall BB/);

  writeFixtureAgy(pathAgy, {
    version: "2.0.0",
    acpFork: "none",
    installedHookDir: installedHook,
  });
  const noForkNewerStatus = JSON.parse(
    execFileSync(process.execPath, [wrapper, "status"], {
      env: { HOME: dir, PATH: `${pathDir}:/usr/bin:/bin` },
      encoding: "utf8",
    }),
  );
  assert.equal(noForkNewerStatus.status, "ready");
  assert.equal(noForkNewerStatus.installedVersion, "2.0.0");
  assert.equal(noForkNewerStatus.meetsBaseline, true);
  assert.equal(noForkNewerStatus.capabilities.tipFork.available, false);
  assert.equal(noForkNewerStatus.capabilities.checkpointFork.available, false);

  const missingExplicit = join(dir, "missing-agy");
  const invalidStatus = JSON.parse(
    execFileSync(process.execPath, [wrapper, "status"], {
      env: {
        HOME: dir,
        PATH: `${pathDir}:/usr/bin:/bin`,
        AGY_BIN: missingExplicit,
      },
      encoding: "utf8",
    }),
  );
  assert.equal(invalidStatus.status, "unknown");
  assert.equal(invalidStatus.resolution.kind, "invalid_explicit");
  assert.match(invalidStatus.statusMessage, /missing-agy/);

  const invalidUsage = JSON.parse(
    execFileSync(process.execPath, [wrapper, "usage"], {
      env: {
        HOME: dir,
        PATH: `${pathDir}:/usr/bin:/bin`,
        AGY_BIN: missingExplicit,
      },
      encoding: "utf8",
    }),
  );
  assert.equal(invalidUsage.usage.status, "error");
  assert.match(invalidUsage.usage.message, /missing-agy/);

  const missingOnPath = JSON.parse(
    execFileSync(process.execPath, [wrapper, "status"], {
      env: { HOME: dir, PATH: "/usr/bin:/bin" },
      encoding: "utf8",
    }),
  );
  assert.equal(missingOnPath.status, "not_installed");
  assert.equal(missingOnPath.resolution.kind, "not_installed");

  const failedLaunch = spawnSync(process.execPath, [wrapper], {
    env: {
      HOME: dir,
      PATH: `${pathDir}:/usr/bin:/bin`,
      AGY_BIN: missingExplicit,
    },
    encoding: "utf8",
  });
  assert.notEqual(failedLaunch.status, 0);
  assert.match(failedLaunch.stderr, /missing-agy/);
});

await test("PATH-resolved AGY also ignores stale private bin/agy copies", async (t) => {
  if (process.platform === "win32") return;
  const whichBun = spawnSync("which", ["bun"], { encoding: "utf8" });
  const bunPath = whichBun.status === 0 ? whichBun.stdout.trim() : "";
  if (!bunPath) return;

  const dir = mkdtempSync(join(tmpdir(), "bb-agy-path-private-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "../../..");
  const staged = await buildAntigravityAcp({
    outDir: join(dir, "antigravity-acp"),
    sourceDir: join(repo, "packages/antigravity-acp"),
    esbuildBuild: build,
  });
  await stageAgyLauncher(repo, dir, build);
  symlinkSync(bunPath, join(dir, "bun"));

  const stalePrivateBin = join(staged.outDir, "bin");
  mkdirSync(stalePrivateBin, { recursive: true });
  writeFixtureAgy(join(stalePrivateBin, "agy"), {
    version: "1.5.24",
    acpFork: "fail",
  });

  const cleanPath = makePathWithoutBun(dir);
  const pathDir = join(dir, "path-bin");
  mkdirSync(pathDir, { recursive: true });
  const installedHook = join(dir, "installed-hook");
  const pathAgy = writeFixtureAgy(join(pathDir, "agy"), {
    version: "1.6.1",
    installedHookDir: installedHook,
  });
  const env = {
    HOME: join(dir, "home"),
    PATH: `${pathDir}:${cleanPath}`,
    AGY_ACP_STATE_DIR: join(dir, "state"),
  };
  mkdirSync(env.HOME, { recursive: true });

  const wrapper = join(dir, "agy.mjs");
  const repaired = JSON.parse(
    execFileSync(process.execPath, [wrapper, "repair"], {
      env,
      encoding: "utf8",
    }),
  );
  assert.equal(repaired.status, "ready");
  assert.equal(repaired.executablePath, pathAgy);
  assert.equal(repaired.executableSource, "path");
  assert.equal(repaired.installedVersion, "1.6.1");

  const launcher = join(dir, "bb-agy");
  writeFileSync(
    launcher,
    `#!/bin/sh\nexec "${process.execPath}" "${wrapper}" "$@"\n`,
    { mode: 0o755 },
  );
  const caps = await initialize(launcher, env);
  assert.equal(
    caps.agentCapabilities.sessionCapabilities.fork._meta[
      "cursor-acp/checkpoint"
    ],
    true,
  );
  assert.equal(caps._meta.midTurnSteering, true);
});

await test("staged AGY launcher reads quotas offline from the official provider", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bb-agy-usage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "../../..");
  const { outputs } = await stageAgyUsage(repo, dir, build);
  const staged = Object.entries(outputs).find(
    ([file]) => resolve(file) === join(dir, "usage.mjs"),
  );
  assert.equal(
    resolve(staged?.[1].entryPoint ?? ""),
    join(repo, "plugins/provider-acp/src/agy-usage.ts"),
  );
  await stageAgyLauncher(repo, dir, build);
  const launcher = join(dir, "agy.mjs");
  const binary = join(dir, "fixture agy");
  writeFileSync(
    binary,
    `#!/bin/sh
[ "$#" -eq 2 ] && [ "$1" = "--print" ] && [ "$2" = "/usage" ] || exit 1
echo "Not logged in during initialization" >&2
printf 'Models\\tDaily Limit Remaining\\t72.5%%\\t\\n'
`,
    { mode: 0o755 },
  );
  const usage = (env) =>
    JSON.parse(
      execFileSync(process.execPath, [launcher, "usage"], {
        env: { HOME: dir, ...env },
        encoding: "utf8",
      }),
    ).usage;
  assert.deepEqual(usage({ AGY_BIN: binary, PATH: dir }).windows, [
    { label: "Models: Daily limit", usedPercent: 27.5, resetsAt: null },
  ]);
  const jsonBinary = join(dir, "fixture-agy-json");
  writeFileSync(
    jsonBinary,
    `#!/bin/sh
if [ "$1" = "usage" ] && [ "$2" = "--json" ]; then
  printf '{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.75,"reset_time":"2026-12-20T00:00:00Z"}]}]}}}\\n'
  exit 0
fi
exit 1
`,
    { mode: 0o755 },
  );
  assert.deepEqual(usage({ AGY_BIN: jsonBinary, PATH: dir }).windows, [
    {
      label: "Gemini Models: Weekly Limit",
      model: "Gemini",
      kind: "weekly",
      usedPercent: 25,
      resetsAt: "2026-12-20T00:00:00Z",
    },
  ]);
  assert.equal(usage({ PATH: dir }).status, "not_installed");
  assert.equal(
    usage({ AGY_BIN: join(dir, "missing"), PATH: dir }).status,
    "error",
  );
});
