import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

await test(
  "workspace checks verify the runtime regardless of runner provider",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const bin = mkdtempSync(join(tmpdir(), "ci-tools-"));
    t.after(() => rmSync(bin, { recursive: true, force: true }));
    writeFileSync(join(bin, "pnpm"), "#!/bin/sh\necho 0.0.0\n", {
      mode: 0o755,
    });
    for (const environment of ["github-hosted", "self-hosted"]) {
      const result = runner(["--check", "bundle-budget", "--force"], {
        GITHUB_ACTIONS: "true",
        GITHUB_WORKSPACE: process.cwd(),
        RUNNER_ENVIRONMENT: environment,
        PATH: `${bin}:${process.env.PATH}`,
      });
      assert.equal(result.status, 1);
      assert.match(
        result.stderr,
        process.platform === "linux" && process.getuid() !== 0
          ? /Workspace checks require Node .* and pnpm .*, got .* and 0\.0\.0/u
          : /Workspace checks require a non-root Linux runner/u,
      );
      assert.doesNotMatch(result.stderr, /\[ci-check\] bundle-budget/u);
    }
  },
);
