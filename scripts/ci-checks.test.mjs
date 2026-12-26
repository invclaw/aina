import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  diffAdvisories,
  extractAdvisories,
} from "./check-dependencies-audit.mjs";
import {
  buildCheckDefinitions,
  dedupeTestShards,
  detectUnverifiedPlatforms,
  selectCiChecks,
} from "./lib/ci-checks.mjs";
import {
  resolveVitestFiles,
  validateVitestList,
} from "./resolve-vitest-tests.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function selection(overrides = {}) {
  return {
    tests: { include: [] },
    "windows-tests": { include: [] },
    queryFunctions: false,
    foundation: false,
    packaging: false,
    windowsPackaging: false,
    packagingMacos: false,
    providers: false,
    mcpGateway: false,
    forks: false,
    buildNeeded: false,
    staticNeeded: false,
    appBuild: false,
    sdkBuild: false,
    renderInvariants: false,
    buildFilters: "",
    staticFilters: "",
    lightweight: false,
    reason: "fixture",
    ...overrides,
  };
}

function select({
  plan = selection(),
  changedFiles = ["scripts/local-ci.mjs"],
  mode = "local",
  ...rest
} = {}) {
  return selectCiChecks({
    repoRoot,
    selection: plan,
    changedFiles,
    baseRef: "origin/main",
    baseSha: "1".repeat(40),
    depsChanged: false,
    hasXvfb: true,
    queryArtifactsDir: ".bb-ci/query-functions",
    budget: { turboConcurrency: 4, vitestWorkers: 4 },
    mode,
    ...rest,
  });
}

await test("lightweight maintenance changes select the shared scripts checks and skip unrelated suites", () => {
  const result = select({
    plan: selection({ lightweight: true }),
    changedFiles: ["scripts/local-ci.mjs"],
  });
  const ids = result.checks.map((check) => check.id);
  assert.ok(!ids.includes("format"));
  assert.match(
    result.checks
      .find((c) => c.id === "lightweight-lint")
      .commands[0].args.at(-1),
    /check-format/,
  );
  assert.ok(!result.unverified.some((c) => c.id === "actions-cache-usage"));
  for (const id of [
    "version-lockstep",
    "plugin-sdk-version",
    "safari",
    "source-nul",
    "provider-ratchet",
    "repo-rules",
    "i18n-guardrails",
    "product-name",
    "test-process-identity",
    "maintenance-fixtures",
    "branch-ref-owner",
    "lightweight-lint",
    "fork-maintenance",
    "ci-parity",
  ]) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
  assert.equal(
    ids.some((id) => id.startsWith("test:")),
    false,
  );
  assert.equal(
    result.skipped.find((entry) => entry.id === "bb-box-static")?.reason,
    "no bb-box inputs changed",
  );
  assert.equal(
    result.checks.find((check) => check.id === "fork-maintenance")?.profile,
    "package",
  );
});

await test("Actions selects the same logical static and build checks as local for a selection", () => {
  const plan = selection({
    staticNeeded: true,
    buildNeeded: true,
    appBuild: true,
    sdkBuild: true,
    staticFilters: "--filter=@bb/config",
    buildFilters: "--filter=@bb/config",
  });
  const local = select({
    plan,
    changedFiles: ["packages/config/src/index.ts"],
  });
  const actionsStatic = select({
    plan,
    mode: "actions",
    actionJob: "static-checks",
  });
  const actionsChecks = select({ plan, mode: "actions", actionJob: "checks" });
  const localIds = local.checks.map((check) => check.id);
  for (const id of [
    "static",
    "build",
    "sdk-build",
    "bundle-budget",
    "format",
  ]) {
    assert.ok(localIds.includes(id), `local did not select ${id}`);
  }
  assert.deepEqual(actionsStatic.checks.map((check) => check.id).sort(), [
    "format",
    "static",
  ]);
  for (const id of ["build", "sdk-build", "bundle-budget"]) {
    assert.ok(
      actionsChecks.checks.some((check) => check.id === id),
      `Actions checks job did not select ${id}`,
    );
  }
  const localStatic = local.checks.find((check) => check.id === "static");
  const actionsStaticCheck = actionsStatic.checks.find(
    (check) => check.id === "static",
  );
  assert.deepEqual(localStatic.semantic, actionsStaticCheck.semantic);
});

await test("test shards are shared, locally grouped, and keep the Actions shard environment", () => {
  const shard = {
    shard: "server-1",
    filter: "--filter=@bb/server",
    vitestShard: "1/2",
  };
  const plan = selection({ tests: { include: [shard] } });
  const local = select({
    plan,
    changedFiles: ["packages/server/src/index.ts"],
  });
  const grouped = local.checks.find((check) => check.id.startsWith("test:"));
  assert.ok(grouped, "local test group missing");
  assert.deepEqual(grouped.coverage, ["server-1"]);
  assert.deepEqual(grouped.commands[0].args, [
    "exec",
    "turbo",
    "run",
    "test",
    "--filter=@bb/server",
    "--output-logs=errors-only",
    "--concurrency=4",
  ]);
  const actions = select({
    plan,
    changedFiles: ["packages/server/src/index.ts"],
    mode: "actions",
    actionJob: "tests",
    shard: "server-1",
  });
  assert.deepEqual(
    actions.checks.map((check) => check.id),
    ["test:server-1"],
  );
  assert.equal(actions.checks[0].commands[0].env.BB_CI_TEST_SHARD, "1/2");
  assert.equal(actions.checks[0].commands[0].env.VITEST_MAX_WORKERS, "4");
});

await test("local app tests use the allocated workers while Actions shards and the server keep their caps", () => {
  const budget = { turboConcurrency: 4, vitestWorkers: 8 };
  const appPlan = selection({
    tests: {
      include: [
        {
          shard: "app-1",
          filter: "--filter=@bb/app",
          vitestShard: "1/8",
        },
      ],
    },
  });
  const localApp = select({
    plan: appPlan,
    changedFiles: ["apps/app/src/index.ts"],
    budget,
  }).checks.find((check) => check.id === "test:app-1");
  assert.equal(localApp.commands[0].env.VITEST_MAX_WORKERS, "8");

  const actionsApp = select({
    plan: appPlan,
    changedFiles: ["apps/app/src/index.ts"],
    mode: "actions",
    actionJob: "tests",
    shard: "app-1",
    budget,
  }).checks[0];
  assert.equal(actionsApp.commands[0].env.VITEST_MAX_WORKERS, "2");

  const serverPlan = selection({
    tests: {
      include: [
        {
          shard: "server-1",
          filter: "--filter=@bb/server",
          vitestShard: "1/2",
        },
      ],
    },
  });
  const localServer = select({
    plan: serverPlan,
    changedFiles: ["packages/server/src/index.ts"],
    budget,
  }).checks.find((check) => check.id === "test:server-1");
  assert.equal(localServer.commands[0].env.VITEST_MAX_WORKERS, "4");
});

await test("dedupeTestShards merges multiple shards and keeps desktop coverage visible", () => {
  const deduped = dedupeTestShards([
    { shard: "server-1", filter: "--filter=@bb/server", mobile: false },
    { shard: "server-2", filter: "--filter=@bb/server", mobile: false },
    {
      shard: "packages-build",
      filter: "--filter=@bb/desktop",
      mobile: false,
    },
  ]);
  assert.deepEqual(
    deduped.map((entry) => entry.label),
    ["server (2 shards)", "packages-build"],
  );
  assert.equal(deduped[1].includesDesktop, true);
});

await test("prerequisites order the build and test consumers after their producers", () => {
  const result = select({
    plan: selection({
      buildNeeded: true,
      sdkBuild: true,
      appBuild: true,
      queryFunctions: true,
      tests: {
        include: [
          {
            shard: "packages-host",
            filter: "--filter=@bb/server",
            mobile: false,
          },
        ],
      },
    }),
    changedFiles: ["apps/app/src/index.ts"],
  });
  const ids = result.checks.map((check) => check.id);
  assert.ok(ids.indexOf("build") < ids.indexOf("bundle-budget"));
  assert.ok(ids.indexOf("build") < ids.indexOf("sdk-build"));
  const testIndex = ids.findIndex((id) => id.startsWith("test:"));
  assert.ok(testIndex >= 0);
  assert.ok(testIndex < ids.indexOf("query-functions"));
});

await test("unverified platform gaps come from the plan, not a host capability claim", () => {
  const gaps = detectUnverifiedPlatforms({
    plan: {
      packaging: true,
      windowsPackaging: true,
      "windows-tests": { include: [{ shard: "server-1" }] },
    },
    changedFiles: ["apps/desktop/src/index.ts"],
    hasXvfb: false,
  });
  assert.equal(gaps.length, 3);
  assert.match(gaps[0], /Windows/);
  assert.match(gaps[1], /macOS/);
  assert.match(gaps[2], /xvfb-run/);
});

await test("every local Linux check has an Actions location and full selection is explicit", () => {
  const definitions = buildCheckDefinitions({ repoRoot });
  for (const check of definitions) {
    assert.ok(check.actions, `${check.id} has no Actions location`);
  }
  const full = fullSelection();
  const result = select({
    plan: full,
    changedFiles: ["apps/app/src/index.ts"],
  });
  assert.ok(result.checks.some((check) => check.id === "package-smoke"));
  assert.ok(result.checks.some((check) => check.id === "render-invariants"));
  assert.ok(result.checks.some((check) => check.id === "plugin-forks"));
});

await test("desktop coverage and worker limits follow selected filters on both paths", () => {
  for (const mode of ["local", "actions"]) {
    for (const filter of [
      "--filter=@bb/desktop",
      "--filter='!@bb/desktop'",
      "--filter=@bb/templates",
    ]) {
      const plan = selection({
        tests: { include: [{ shard: "packages-build", filter }] },
      });
      const { commands } = select({
        plan,
        mode,
        budget: { vitestWorkers: 1 },
      }).checks.find((c) => c.id.startsWith("test:"));
      assert.equal(commands[0].env.VITEST_MAX_WORKERS, "1");
      if (filter === "--filter=@bb/desktop") {
        assert.deepEqual(
          commands.map((c) => c.command),
          ["xvfb-run", "xvfb-run"],
        );
        assert.ok(commands[1].args.includes("smoke:browser-address"));
      } else
        assert.deepEqual(
          commands.map((c) => c.command),
          ["pnpm"],
        );
    }
  }
});

await test("browser and workspace setup precede consumers, and native-only lifecycle is explicit", () => {
  const plan = selection({ renderInvariants: true, packaging: true });
  for (const mode of ["local", "actions"]) {
    const { checks, unverified } = select({
      mode,
      plan,
      executionMode: "docker",
      changedFiles: ["bb-box/package.json"],
    });
    const commands = (id) => checks.find((c) => c.id === id).commands;
    assert.match(
      commands("bb-box-package")[0].args.join(" "),
      /node24.*install --frozen-lockfile.*install chromium.*pnpm build.*node package\/check.ts/su,
    );
    assert.ok(commands("render-invariants")[0].args.includes("chromium"));
    assert.equal(commands("render-invariants")[1].env.VITEST_MAX_WORKERS, "1");
    assert.equal(commands("package-smoke").length, mode === "actions" ? 2 : 1);
    assert.equal(
      unverified.some((c) => c.id === "appimage-lifecycle"),
      mode === "local",
    );
  }
  assert.ok(
    select({ depsChanged: true }).unverified.some(
      (c) => c.id === "dependencies-frozen",
    ),
  );
});

function fullSelection() {
  const shards = JSON.parse(
    readFileSync(resolve(repoRoot, "scripts/ci-test-shards.json"), "utf8"),
  );
  return selection({
    tests: {
      include: shards.tests.map((entry) => ({
        ...entry,
        mobile: entry.filter.includes("@bb/mobile"),
      })),
    },
    queryFunctions: true,
    foundation: true,
    packaging: true,
    windowsPackaging: true,
    packagingMacos: true,
    providers: true,
    mcpGateway: true,
    forks: true,
    buildNeeded: true,
    staticNeeded: true,
    appBuild: true,
    sdkBuild: true,
    renderInvariants: true,
  });
}

await test("full runs verify every fork and offline suite without live requests", () => {
  const { checks, unverified } = select({
    plan: fullSelection(),
    fullRun: true,
    changedFiles: [],
  });
  const commands = (id) => checks.find((c) => c.id === id).commands;
  assert.ok(
    commands("test:integration")[0].args.includes(
      "--filter=@bb/integration-tests",
    ),
  );
  assert.ok(
    !checks.some((c) =>
      c.commands.some((cmd) => cmd.args.includes("test:integration")),
    ),
  );
  assert.ok(!unverified.some((c) => c.id === "provider-model-listing"));
  assert.ok(
    !commands("plugin-forks")[0].args.some((arg) =>
      arg.startsWith("--changed-from"),
    ),
  );
  assert.ok(
    commands("test:packages-build").some((cmd) =>
      cmd.args.includes("smoke:browser-address"),
    ),
  );
  assert.ok(
    commands("package-smoke").some((cmd) =>
      cmd.args.includes("smoke:appimage-lifecycle"),
    ),
  );
  for (const id of ["test:packages-host", "test:packages-other"])
    assert.ok(commands(id)[0].args.includes("--concurrency=2"));
  assert.ok(
    commands("test:server (2 shards)")[0].args.includes("--concurrency=4"),
  );
});
await test("local and Actions commands select the same fast test file", () => {
  const plan = selection({
    tests: {
      include: [
        {
          shard: "app-1",
          filter: "--filter=@bb/app",
          vitestShard: "",
          testFiles: ["src/foo.test.ts"],
        },
      ],
    },
  });
  for (const mode of ["local", "actions"]) {
    const cmd = select({ plan, mode }).checks.find((c) => c.id === "test:app-1")
      .commands[0];
    assert.deepEqual(cmd.args.slice(-2), ["--", "src/foo.test.ts"]);
    assert.equal(cmd.env.BB_CI_TEST_SHARD, "");
  }
});

await test("dependencies-audit diffs advisories against base and blocks only new moderate+ paths", () => {
  const makeAudit = (advisories) => ({ advisories });
  const existing = {
    id: 1001,
    severity: "high",
    module_name: "parse5",
    title: "Existing issue",
    url: "https://example.test/1001",
    findings: [{ paths: ["apps__app>parse5"] }],
  };
  const added = {
    id: 1002,
    severity: "moderate",
    module_name: "domutils",
    title: "New issue",
    url: "https://example.test/1002",
    findings: [{ paths: ["apps__web>domutils"] }],
  };
  const low = {
    id: 1003,
    severity: "low",
    module_name: "tiny",
    title: "Low issue",
    findings: [{ paths: ["apps__app>tiny"] }],
  };
  assert.equal(
    diffAdvisories(
      makeAudit({ 1001: existing }),
      makeAudit({ 1001: existing, 1003: low }),
    ).added.length,
    0,
  );
  const regression = diffAdvisories(
    makeAudit({ 1001: existing }),
    makeAudit({ 1001: existing, 1002: added }),
  );
  assert.equal(regression.preExistingCount, 1);
  assert.deepEqual(
    regression.added.map((entry) => entry.id),
    ["1002"],
  );
  assert.throws(
    () => extractAdvisories({ error: { summary: "registry down" } }),
    /registry down/u,
  );
});

await test("plugin-forks uses verification profile for small scoped plugin changes and package profile for full/shared runs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bb-forks-profile-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "CI");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(dir, "scripts"), { recursive: true });
  mkdirSync(join(dir, "apps/app/src"), { recursive: true });
  mkdirSync(join(dir, "plugins/alpha/src"), { recursive: true });
  mkdirSync(join(dir, "packages/plugin-sdk/src"), { recursive: true });
  writeFileSync(
    join(dir, "scripts/ci-test-shards.json"),
    readFileSync(join(repoRoot, "scripts/ci-test-shards.json")),
  );
  writeFileSync(
    join(dir, "scripts/forkable-plugins.json"),
    JSON.stringify({
      plugins: [
        "plugins/alpha",
        "plugins/beta",
        "plugins/gamma",
        "plugins/delta",
        "plugins/epsilon",
      ],
    }),
  );
  writeFileSync(join(dir, "apps/app/src/app.css"), "body{}\n");
  writeFileSync(join(dir, "plugins/alpha/src/index.ts"), "export const a=1;\n");
  writeFileSync(
    join(dir, "packages/plugin-sdk/src/index.ts"),
    "export const s=1;\n",
  );
  git("add", ".");
  git("commit", "-qm", "base");
  const baseSha = git("rev-parse", "HEAD");

  writeFileSync(join(dir, "apps/app/src/app.css"), "body{margin:0}\n");
  writeFileSync(join(dir, "plugins/alpha/src/index.ts"), "export const a=2;\n");
  git("add", ".");
  git("commit", "-qm", "scoped");
  const scoped = selectCiChecks({
    repoRoot: dir,
    selection: selection({ forks: true }),
    changedFiles: ["apps/app/src/app.css", "plugins/alpha/src/index.ts"],
    baseSha,
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(scoped.profile, "verification");

  const full = selectCiChecks({
    repoRoot: dir,
    selection: selection({ forks: true }),
    changedFiles: ["apps/app/src/app.css", "plugins/alpha/src/index.ts"],
    baseSha,
    fullRun: true,
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(full.profile, "package");

  writeFileSync(
    join(dir, "packages/plugin-sdk/src/index.ts"),
    "export const s=2;\n",
  );
  git("add", ".");
  git("commit", "-qm", "sdk");
  const shared = selectCiChecks({
    repoRoot: dir,
    selection: selection({ forks: true }),
    changedFiles: ["packages/plugin-sdk/src/index.ts"],
    baseSha,
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(shared.profile, "package");
});

await test("vitestSelection wraps the test command and clears BB_CI_TEST_SHARD", () => {
  const baseSha = "a".repeat(40);
  const plan = selection({
    tests: {
      include: [
        {
          shard: "app-1",
          filter: "--filter=@bb/app",
          vitestShard: "",
          vitestSelection: {
            dir: "apps/app",
            owner: "@bb/app",
            baseSha,
            directTests: ["src/direct.test.ts"],
          },
        },
      ],
    },
  });
  for (const mode of ["local", "actions"]) {
    const cmd = select({ plan, mode }).checks.find((c) => c.id === "test:app-1")
      .commands[0];
    assert.equal(cmd.env.BB_CI_TEST_SHARD, "");
    assert.deepEqual(cmd.args.slice(0, 10), [
      "scripts/resolve-vitest-tests.mjs",
      "--dir",
      "apps/app",
      "--owner",
      "@bb/app",
      "--base",
      baseSha,
      "--direct",
      "src/direct.test.ts",
      "--",
    ]);
    assert.ok(cmd.args.includes("turbo"));
    assert.ok(cmd.args.includes("--filter=@bb/app"));
  }
});

await test("resolve-vitest-tests validates ownership, merges direct tests, dedupes, and falls back safely", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bb-vitest-resolve-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkgDir = join(root, "apps/app");
  mkdirSync(join(pkgDir, "src"), { recursive: true });
  mkdirSync(join(root, "packages/other/src"), { recursive: true });
  writeFileSync(join(pkgDir, "src/a.test.ts"), "export {};\n");
  writeFileSync(join(pkgDir, "src/b.test.ts"), "export {};\n");
  writeFileSync(join(root, "packages/other/src/c.test.ts"), "export {};\n");

  const ok = validateVitestList(
    JSON.stringify([
      { file: join(pkgDir, "src/b.test.ts"), projectName: "@bb/app" },
      { file: join(pkgDir, "src/b.test.ts"), projectName: "@bb/app:isolated" },
    ]),
    {
      pkgDir,
      owner: "@bb/app",
      directTests: ["src/a.test.ts", "src/b.test.ts"],
    },
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.files, ["src/a.test.ts", "src/b.test.ts"]);
  assert.equal(ok.listedCount, 1);
  assert.equal(ok.directCount, 2);

  for (const [label, raw] of [
    ["invalid json", "{"],
    ["not an array", "{}"],
    ["empty array", "[]"],
    ["malformed entry", JSON.stringify([{ wrong: 1 }])],
    [
      "outside package",
      JSON.stringify([{ file: join(root, "packages/other/src/c.test.ts") }]),
    ],
    [
      "missing file",
      JSON.stringify([{ file: join(pkgDir, "src/missing.test.ts") }]),
    ],
  ]) {
    const res = validateVitestList(raw, { pkgDir, owner: "@bb/app" });
    assert.equal(res.ok, false, label);
  }

  let calls = 0;
  const resolved = resolveVitestFiles({
    repoRoot: root,
    dir: "apps/app",
    owner: "@bb/app",
    base: "a".repeat(40),
    direct: ["src/a.test.ts"],
    spawn: (_cmd, args, opts) => {
      calls += 1;
      assert.equal(opts.cwd, pkgDir);
      assert.equal(opts.env.BB_CI_TEST_SHARD, "");
      const jsonArg = args.find((arg) => arg.startsWith("--json="));
      assert.ok(jsonArg);
      writeFileSync(
        jsonArg.slice("--json=".length),
        JSON.stringify([{ file: join(pkgDir, "src/b.test.ts") }]),
      );
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.equal(calls, 1);
  assert.equal(resolved.ok, true);
  assert.deepEqual(resolved.files, ["src/a.test.ts", "src/b.test.ts"]);
  assert.ok(resolved.analysisMs >= 0);

  const failedList = resolveVitestFiles({
    repoRoot: root,
    dir: "apps/app",
    owner: "@bb/app",
    base: "a".repeat(40),
    spawn: () => ({ status: 1, stdout: "", stderr: "boom" }),
  });
  assert.equal(failedList.ok, false);
  assert.equal(failedList.interrupted, false);

  const interrupted = resolveVitestFiles({
    repoRoot: root,
    dir: "apps/app",
    owner: "@bb/app",
    base: "a".repeat(40),
    spawn: () => ({ status: null, signal: "SIGTERM", stdout: "", stderr: "" }),
  });
  assert.equal(interrupted.ok, false);
  assert.equal(interrupted.interrupted, true);
});

await test("resolve-vitest-tests CLI passes resolved files once and propagates child exit code", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bb-vitest-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkgDir = join(root, "apps/app");
  const binDir = join(pkgDir, "node_modules/.bin");
  mkdirSync(join(pkgDir, "src"), { recursive: true });
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(pkgDir, "src/a.test.ts"), "export {};\n");
  writeFileSync(join(pkgDir, "src/b.test.ts"), "export {};\n");
  const listLog = join(root, "list-calls");
  const runLog = join(root, "run-args.json");
  writeFileSync(
    join(binDir, "vitest"),
    `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(listLog)}, "1\\n");
const out = process.argv.find((a) => a.startsWith("--json=")).slice(7);
fs.writeFileSync(out, JSON.stringify([{ file: ${JSON.stringify(join(pkgDir, "src/b.test.ts"))} }]));
`,
    { mode: 0o755 },
  );
  const runner = join(root, "runner.mjs");
  writeFileSync(
    runner,
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(runLog)}, JSON.stringify(process.argv.slice(2)));
process.exitCode = Number(process.env.FAKE_EXIT || "0");
`,
  );
  const scriptPath = join(repoRoot, "scripts/resolve-vitest-tests.mjs");
  const ok = execFileSync(
    process.execPath,
    [
      scriptPath,
      "--dir",
      "apps/app",
      "--owner",
      "@bb/app",
      "--base",
      "a".repeat(40),
      "--direct",
      "src/a.test.ts",
      "--",
      process.execPath,
      runner,
      "exec",
      "turbo",
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  assert.equal(ok, "");
  assert.equal(readFileSync(listLog, "utf8").trim().split("\n").length, 1);
  assert.deepEqual(JSON.parse(readFileSync(runLog, "utf8")), [
    "exec",
    "turbo",
    "--",
    "src/a.test.ts",
    "src/b.test.ts",
  ]);
});

await test("resolve-vitest-tests matches cold and warm persisted cache and survives corrupt or missing cache", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bb-vitest-cache-parity-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cacheDir = join(root, "vitest-cache");
  const cases = [
    {
      id: "different-name",
      source: "src/cart/shipping.ts",
      direct: "src/cart/regular.test.ts",
      expected: ["src/cart/checkout.test.ts", "src/cart/regular.test.ts"],
    },
    {
      id: "same-name",
      source: "src/cart/shipping.ts",
      direct: "src/cart/shipping.test.ts",
      expected: ["src/cart/checkout.test.ts", "src/cart/shipping.test.ts"],
    },
  ];
  for (const entry of cases) {
    const caseRoot = join(root, entry.id);
    const pkgDir = join(caseRoot, "apps/app");
    mkdirSync(join(pkgDir, "src/cart"), { recursive: true });
    writeFileSync(join(caseRoot, ".gitignore"), "node_modules\n");
    writeFileSync(
      join(pkgDir, "vitest.config.mjs"),
      'export default { test: { include: ["src/**/*.test.ts"] } };\n',
    );
    writeFileSync(
      join(pkgDir, entry.source),
      "export const fee = (n: number) => n >= 100 ? 0 : 10;\n",
    );
    writeFileSync(
      join(pkgDir, "src/cart/checkout.ts"),
      'import { fee } from "./shipping";\nexport const total = (n: number) => n + fee(n);\n',
    );
    writeFileSync(
      join(pkgDir, entry.direct),
      'import { it, expect } from "vitest";\nimport { fee } from "./shipping";\nit("small", () => expect(fee(25)).toBe(10));\n',
    );
    writeFileSync(
      join(pkgDir, "src/cart/checkout.test.ts"),
      'import { it, expect } from "vitest";\nimport { total } from "./checkout";\nit("boundary", () => expect(total(100)).toBe(100));\n',
    );
    writeFileSync(
      join(pkgDir, "src/cart/color.test.ts"),
      'import { it, expect } from "vitest";\nit("unrelated", () => expect("blue").toHaveLength(4));\n',
    );
    const git = (...args) =>
      execFileSync("git", args, { cwd: caseRoot, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("config", "user.email", "ci@example.test");
    git("config", "user.name", "CI");
    git("config", "commit.gpgsign", "false");
    git("add", ".");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(
      join(pkgDir, entry.source),
      "export const fee = (n: number) => n > 100 ? 0 : 10;\n",
    );
    git("add", ".");
    git("commit", "-qm", "change");
    symlinkSync(join(repoRoot, "node_modules"), join(caseRoot, "node_modules"));

    const caseCache = join(cacheDir, entry.id);
    const runWithCache = (extraCache) =>
      resolveVitestFiles({
        repoRoot: caseRoot,
        dir: "apps/app",
        owner: "@bb/app",
        base,
        env: { ...process.env, VITEST_FS_MODULE_CACHE_PATH: extraCache },
      });

    const missing = runWithCache(join(caseCache, "missing"));
    assert.equal(missing.ok, true, missing.reason);
    assert.deepEqual(missing.files, entry.expected);

    const warm = runWithCache(join(caseCache, "missing"));
    assert.equal(warm.ok, true, warm.reason);
    assert.deepEqual(warm.files, missing.files);

    const corruptDir = join(caseCache, "corrupt");
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, "_metadata.json"), "{not-json");
    writeFileSync(join(corruptDir, "_manifest-fixture.json"), "{not-json");
    const corrupt = runWithCache(corruptDir);
    if (corrupt.ok) assert.deepEqual(corrupt.files, entry.expected);
    else assert.equal(corrupt.interrupted, false);
  }

  const splitRoot = join(root, "split");
  const splitPkg = join(splitRoot, "apps/app");
  const splitNames = [
    "split-resize-snap",
    "split-resize-snap.test",
    "split-resize-snap.dom.test",
    "parse-env-file",
    "parse-env-file.test",
    ...[
      "sizing",
      "computePaneRects",
      "index",
      "types",
      "ops",
      "persistence",
    ].map((fn) => "split-layout/" + fn),
  ];
  for (const name of splitNames) {
    const rel = `src/lib/${name}.ts`;
    const dest = join(splitPkg, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, readFileSync(join(repoRoot, "apps/app", rel), "utf8"));
  }
  writeFileSync(join(splitRoot, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(splitPkg, "vitest.config.mjs"),
    `export default ${JSON.stringify({
      test: { include: ["src/**/*.test.ts"] },
      resolve: {
        alias: {
          "@": join(splitPkg, "src"),
          zod: join(repoRoot, "apps/app/node_modules/zod"),
        },
      },
    })};\n`,
  );
  const splitGit = (...args) =>
    execFileSync("git", args, { cwd: splitRoot, encoding: "utf8" }).trim();
  splitGit("init", "-q", "-b", "main");
  splitGit("config", "user.email", "ci@example.test");
  splitGit("config", "user.name", "CI");
  splitGit("config", "commit.gpgsign", "false");
  splitGit("add", ".");
  splitGit("commit", "-qm", "base");
  const splitBase = splitGit("rev-parse", "HEAD");
  const snapFile = join(splitPkg, "src/lib/split-resize-snap.ts");
  writeFileSync(
    snapFile,
    readFileSync(snapFile, "utf8").replace(
      "guide.dataset.splitResizeSnapGuide = axis;",
      'guide.dataset.splitResizeSnapGuide = "x";',
    ),
  );
  splitGit("add", ".");
  splitGit("commit", "-qm", "mutate");
  symlinkSync(join(repoRoot, "node_modules"), join(splitRoot, "node_modules"));
  const splitCache = join(cacheDir, "split");
  const splitRun = (extraCache) =>
    resolveVitestFiles({
      repoRoot: splitRoot,
      dir: "apps/app",
      owner: "@bb/app",
      base: splitBase,
      env: { ...process.env, VITEST_FS_MODULE_CACHE_PATH: extraCache },
    });
  const splitCold = splitRun(splitCache);
  assert.equal(splitCold.ok, true, splitCold.reason);
  assert.deepEqual(splitCold.files, [
    "src/lib/split-resize-snap.dom.test.ts",
    "src/lib/split-resize-snap.test.ts",
  ]);
  const splitWarm = splitRun(splitCache);
  assert.equal(splitWarm.ok, true, splitWarm.reason);
  assert.deepEqual(splitWarm.files, splitCold.files);
});
