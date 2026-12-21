import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

function runner(args, env = {}) {
  return spawnSync(process.execPath, ["scripts/ci-check-runner.mjs", ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

await test("the Actions runner lists and executes a shared check", () => {
  const list = runner(["--check", "version-lockstep", "--list"]);
  assert.equal(list.status, 0, list.stderr);
  assert.equal(list.stdout.trim(), "version-lockstep");

  const executed = runner(["--check", "version-lockstep", "--force"]);
  assert.equal(executed.status, 0, executed.stderr);
  assert.match(executed.stderr, /\[ci-check\] version-lockstep/u);
});

await test("the Actions runner selects job checks from the shared selection", () => {
  const selection = JSON.stringify({
    tests: { include: [] },
    "windows-tests": { include: [] },
    staticNeeded: true,
    buildNeeded: false,
    appBuild: false,
    sdkBuild: false,
    queryFunctions: false,
    packaging: false,
    forks: false,
    mcpGateway: false,
    renderInvariants: false,
    staticFilters: "--filter=@bb/config",
  });
  const list = runner(
    ["--job", "static-checks", "--selection", selection, "--list"],
    {},
  );
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(list.stdout.trim().split("\n").sort(), ["format", "static"]);
});

await test("the Actions runner resolves a plugin fork shard without the grouped local check", () => {
  const list = runner(["--check", "plugin-forks:1", "--force", "--list"]);
  assert.equal(list.status, 0, list.stderr);
  assert.equal(list.stdout.trim(), "plugin-forks:1");
});

await test("the Actions runner refuses an empty match instead of silently passing", () => {
  const selection = JSON.stringify({ tests: { include: [] } });
  const result = runner(["--check", "static", "--selection", selection]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No CI check matched/u);
});
