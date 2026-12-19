import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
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
import { stageAgyUsage } from "./stage-usage.mjs";
import { initialize, verifyPluginInstructions } from "./smoke.mjs";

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

await test("workspace-built AGY adapter runs through agy.mjs without external installs", async (t) => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "bb-agy-workspace-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "../../..");
  const staged = await buildAntigravityAcp({
    outDir: join(dir, "antigravity-acp"),
    sourceDir: join(repo, "packages/antigravity-acp"),
    esbuildBuild: build,
  });
  copyFileSync(join(import.meta.dirname, "agy.mjs"), join(dir, "agy.mjs"));
  assert.equal(existsSync(join(staged.outDir, "node_modules")), false);

  const installedHook = join(dir, "installed-hook");
  const fakeAgy = join(dir, "agy");
  writeFileSync(
    fakeAgy,
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.28;;
  "models ") printf 'gemini-3.6-flash-medium Gemini 3.6 Flash\\n';;
  "plugin list")
    if [ -d "${installedHook}" ]; then
      printf '[{"name":"agy-acp-steer","enabled":true,"path":"%s","hooks":["agy-acp-steer"]}]' "${installedHook}"
    else
      echo '[]'
    fi;;
  "plugin install")
    /bin/rm -rf "${installedHook}"
    /bin/cp -R "$3" "${installedHook}";;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  const env = {
    HOME: join(dir, "home"),
    PATH: "/usr/bin:/bin",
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

  const whichBun = spawnSync("which", ["bun"], { encoding: "utf8" });
  const bunPath = whichBun.status === 0 ? whichBun.stdout.trim() : "";
  if (bunPath) {
    symlinkSync(bunPath, join(dir, "bun"));
    const version = execFileSync(process.execPath, [wrapper, "--version"], {
      env,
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
  } else {
    writeFileSync(
      join(dir, "bun"),
      `#!/bin/sh\nprintf '%s|%s|%s\\n' "$1" "$BB_AGY_BUN" "$AGY_SKIP_DOWNLOAD"\n`,
      { mode: 0o755 },
    );
    const execLine = execFileSync(process.execPath, [wrapper, "--version"], {
      env,
      encoding: "utf8",
    }).trim();
    assert.equal(
      execLine,
      `${join(dir, "antigravity-acp/agy-entry.mjs")}|${join(dir, "bun")}|1`,
    );
  }
});

await test("old AGY and failed hooks preserve chat and identify both repairs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bb-agy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "agy"),
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.24;;
  "models ") echo 'model Model';;
  "plugin list") echo '[]';;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, "agy.mjs"), "status"],
      { env: { HOME: dir, PATH: dir }, encoding: "utf8" },
    ),
  );
  assert.equal(result.status, "ready");
  assert.match(result.statusMessage, /1.5.28/);
  assert.match(result.statusMessage, /bb-agy repair/);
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
  const launcher = join(dir, "agy.mjs");
  copyFileSync(join(import.meta.dirname, "agy.mjs"), launcher);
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
  const usage = (command) =>
    JSON.parse(
      execFileSync(process.execPath, [launcher, "usage"], {
        env: { HOME: dir, AGY_BIN: command, PATH: dir },
        encoding: "utf8",
      }),
    ).usage;
  assert.deepEqual(usage(binary).windows, [
    { label: "Models: Daily limit", usedPercent: 27.5, resetsAt: null },
  ]);
  assert.equal(usage(join(dir, "missing")).status, "not_installed");
});
