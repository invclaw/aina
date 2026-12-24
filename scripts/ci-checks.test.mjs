import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCheckDefinitions,
  dedupeTestShards,
  detectUnverifiedPlatforms,
  selectCiChecks,
} from "./lib/ci-checks.mjs";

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

await test("narrow plugin-forks runs only explicit plugins under the verification profile", () => {
  const narrowPlan = selection({
    forks: true,
    forkPlugins: ["plugins/thread-list"],
  });
  const localNarrow = select({
    plan: narrowPlan,
    changedFiles: ["plugins/thread-list/app/list/dateGroups.ts"],
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(localNarrow.profile, "verification");
  assert.ok(localNarrow.commands[0].args.includes("plugins/thread-list"));
  assert.ok(
    !localNarrow.commands[0].args.some((arg) =>
      arg.startsWith("--changed-from"),
    ),
  );

  const actionsNarrow = select({
    plan: narrowPlan,
    mode: "actions",
    actionJob: "plugin-forks",
  }).checks.find((c) => c.id === "plugin-forks:1");
  assert.ok(actionsNarrow.commands[0].args.includes("plugins/thread-list"));
  assert.ok(actionsNarrow.commands[0].args.includes("--shard=1/2"));
  assert.match(actionsNarrow.reason, /plugins\/thread-list/u);

  const manyNarrow = select({
    plan: selection({
      forks: true,
      forkPlugins: ["plugins/a", "plugins/b", "plugins/c"],
    }),
    changedFiles: ["plugins/a/app.tsx"],
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(manyNarrow.profile, "package");
  assert.ok(manyNarrow.commands[0].args.includes("plugins/a"));

  const malformed = select({
    plan: selection({
      forks: true,
      forkPlugins: ["../escape"],
    }),
    changedFiles: ["plugins/a/app.tsx"],
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(malformed.profile, "package");
  assert.ok(
    malformed.commands[0].args.some((arg) => arg.startsWith("--changed-from=")),
  );

  const broadLocal = select({
    plan: selection({ forks: true }),
    changedFiles: ["packages/plugin-sdk/src/index.ts"],
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(broadLocal.profile, "package");
  assert.ok(
    broadLocal.commands[0].args.some((arg) =>
      arg.startsWith("--changed-from="),
    ),
  );

  const fullLocal = select({
    plan: narrowPlan,
    fullRun: true,
    changedFiles: ["plugins/thread-list/app/list/dateGroups.ts"],
  }).checks.find((c) => c.id === "plugin-forks");
  assert.equal(fullLocal.profile, "package");
  assert.ok(!fullLocal.commands[0].args.includes("plugins/thread-list"));
});
