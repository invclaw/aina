import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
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
import { expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";
import { nightlySlot } from "../../../scripts/ci-schedule.mjs";
import { resolveVitestFiles } from "../../../scripts/resolve-vitest-tests.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function tempDir(prefix = "ci-selection-state-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeScheduleState(
  dir,
  {
    pollAt = Date.now(),
    nightDay = nightlySlot(new Date()).day,
    includeNightly = true,
  } = {},
) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "poll.json"),
    JSON.stringify({ at: pollAt, sha: "a".repeat(40), last: "a".repeat(40) }),
  );
  if (includeNightly) {
    writeFileSync(
      join(dir, "nightly.json"),
      JSON.stringify({
        status: "passed",
        platform: "linux",
        schemaVersion: 2,
        stage: "full",
        started: 100,
        finished: 200,
        sha: "a".repeat(40),
        base: "a".repeat(40),
        night: { day: nightDay, force: false },
      }),
    );
  }
}

function queryPlan(cwd, base) {
  const run = (args) =>
    execFileSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const affected = run([
    join(root, "node_modules/turbo/bin/turbo"),
    "query",
    "affected",
    "--base",
    base,
    "--head",
    "HEAD",
  ]);
  writeFileSync(join(cwd, "affected.json"), affected);
  return ({ stage, full, scheduleState }) =>
    JSON.parse(
      run([
        join(root, "scripts/plan-ci.mjs"),
        ...(full ? ["--full"] : []),
        "--stage",
        stage,
        "--base",
        base,
        "--affected",
        "affected.json",
        ...(scheduleState ? ["--schedule-state", scheduleState] : []),
      ]),
    );
}

function fixture({ database = false, rootLint = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "ci-selection-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (path, contents) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
  };
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  put(
    "package.json",
    JSON.stringify({
      name: "bb",
      scripts: rootLint ? { "lint:type-aware": "oxlint scripts" } : {},
      private: true,
      packageManager: "pnpm@9.15.0",
    }),
  );
  put(
    "pnpm-workspace.yaml",
    "packages:\n  - apps/*\n  - packages/*\n  - plugins/*\n",
  );
  put(
    "pnpm-lock.yaml",
    "lockfileVersion: '9.0'\nimporters:\n  .: {}\n  apps/app:\n    dependencies:\n      '@bb/config':\n        specifier: workspace:*\n        version: link:../../packages/config\n  packages/config: {}\n  packages/text-utils: {}\n  apps/mobile: {}\n  plugins/with-app: {}\n  plugins/server-only: {}\n",
  );
  put(
    "turbo.json",
    JSON.stringify({
      tasks: {
        test: { dependsOn: ["topo"] },
        topo: { dependsOn: ["^topo"] },
        build: { dependsOn: ["^build"] },
        lint: {},
        ...(rootLint
          ? { "//#lint:type-aware": { inputs: ["scripts/**"] } }
          : {}),
        typecheck: { dependsOn: ["topo"] },
      },
    }),
  );
  for (const [path, name, dependencies, bb] of [
    ["apps/app", "@bb/app", { "@bb/config": "workspace:*" }],
    ["packages/config", "@bb/config", {}],
    ["packages/text-utils", "@bb/text-utils", {}],
    ["apps/mobile", "@bb/mobile", {}],
    ["packages/plugin-sdk", "@get-bb/plugin-sdk", {}],
    [
      "plugins/sdk-client",
      "bb-plugin-sdk-client",
      { "@get-bb/plugin-sdk": "workspace:*" },
    ],
    [
      "plugins/mcp-gateway",
      "bb-plugin-bb--mcp-gateway",
      { "@bb/config": "workspace:*" },
    ],
    ["plugins/with-app", "bb-plugin-with-app", {}, { app: "./app.tsx" }],
    [
      "plugins/server-only",
      "bb-plugin-server-only",
      {},
      { server: "./server.ts" },
    ],
  ]) {
    put(
      `${path}/package.json`,
      JSON.stringify({
        name,
        version: "1.0.0",
        bb,
        scripts: {
          test: "vitest run",
          build: "echo build",
          lint: "echo lint",
          typecheck: "echo typecheck",
        },
        dependencies,
      }),
    );
    put(`${path}/src/index.ts`, "export const value = 1;\n");
    put(`${path}/src/index.test.ts`, "export {};\n");
  }
  put(
    "scripts/ci-test-shards.json",
    readFileSync(join(root, "scripts/ci-test-shards.json"), "utf8"),
  );
  if (database)
    put(
      "packages/db/package.json",
      JSON.stringify({ name: "@bb/db", scripts: { test: "vitest run" } }),
    );
  put(".gitignore", "affected.json\n");
  git("init", "--initial-branch=main");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "CI Test");
  git("config", "commit.gpgsign", "false");
  git("add", ".");
  git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD");
  return {
    cwd,
    put,
    git,
    base,
    planContents(path, contents) {
      return this.plan(path, { contents });
    },
    plan(
      path,
      {
        stage = "incremental",
        full = false,
        contents = "export const value = 2;\n",
        scheduleState = null,
      } = {},
    ) {
      put(path, contents);
      git("add", ".");
      git("commit", "-m", "change");
      return queryPlan(cwd, base)({ stage, full, scheduleState });
    },
  };
}

it("keeps root lint for a maintenance test without selecting workspace suites", () => {
  const plan = fixture({ rootLint: true }).plan(
    "scripts/check-product-name.test.mjs",
    {
      stage: "fast",
    },
  );
  expect(plan.lightweight).toBe(true);
  expect(plan.staticNeeded).toBe(true);
  expect(plan.staticFilters).toBe("--filter=//");
  expect(plan.tests.include).toEqual([]);
  expect(plan.buildNeeded).toBe(false);
});

it.each(["fast", "incremental"])(
  "keeps root lint alongside app checks in %s plans",
  (stage) => {
    const f = fixture({ rootLint: true });
    f.put("scripts/check-product-name.test.mjs", "test('copy', () => {});");
    const plan = f.plan("apps/app/src/index.ts", { stage });
    expect(plan.staticFilters.split(" ")).toEqual(
      expect.arrayContaining(["--filter=//", "--filter=@bb/app"]),
    );
  },
);

it("keeps prose-only plans free of static tasks", () => {
  const plan = fixture({ rootLint: true }).plan(
    "docs/ci-selector-guidelines.md",
  );
  expect(plan.staticNeeded).toBe(false);
  expect(plan.lightweight).toBe(true);
});

it("selects app checks without provisioning unrelated Windows or package smoke jobs", () => {
  const plan = fixture().plan("apps/app/src/index.ts");
  expect(plan.tests.include.map((entry) => entry.shard)).toEqual([
    "app-1",
    "app-2",
    "app-3",
    "app-4",
    "app-5",
    "app-6",
    "app-7",
    "app-8",
  ]);
  expect(plan["windows-tests"].include).toEqual([]);
  expect(plan.tests.include.every((entry) => entry.mobile === false)).toBe(
    true,
  );
  expect(plan.mcpGateway).toBe(false);
  expect(plan.packaging).toBe(false);
  expect(plan.foundation).toBe(false);
  expect(plan.queryFunctions).toBe(false);
  expect(plan.forks).toBe(false);
  expect(plan.staticFilters).toContain("--filter=@bb/app");
  expect(plan.staticFilters).not.toContain("@bb/text-utils");
}, 30_000);

it("omits mobile installs only when the selected tests do not include mobile and keeps PRs Linux-only unless platform code changes", () => {
  const selected = fixture().plan("packages/text-utils/src/index.ts");
  expect(selected.tests.include).toEqual([
    expect.objectContaining({ shard: "packages-other", mobile: false }),
  ]);
  expect(selected["windows-tests"].include).toEqual([]);
  const mobile = fixture().plan("apps/mobile/src/index.ts");
  expect(mobile.tests.include).toEqual([
    expect.objectContaining({ shard: "packages-other", mobile: true }),
  ]);
  expect(mobile["windows-tests"].include).toEqual([]);
  const full = JSON.parse(
    execFileSync(
      process.execPath,
      [join(root, "scripts/plan-ci.mjs"), "--full"],
      {
        cwd: root,
        encoding: "utf8",
        timeout: 30_000,
      },
    ),
  );
  expect(full.windowsPackaging).toBe(true);
  expect(full.packagingMacos).toBe(true);
  for (const matrix of ["tests", "windows-tests"]) {
    expect(
      full[matrix].include.find((entry) => entry.shard === "packages-other")
        .mobile,
    ).toBe(true);
  }
}, 30_000);

it("keeps dependent app tests on Linux without running Windows jobs for non-platform shared configuration changes", () => {
  const plan = fixture().plan("packages/config/src/index.ts");
  expect(
    plan.tests.include.some((entry) =>
      entry.filter.includes("--filter=@bb/app"),
    ),
  ).toBe(true);
  expect(plan["windows-tests"].include).toEqual([]);
  expect(plan.mcpGateway).toBe(true);
  expect(plan.foundation).toBe(false);
  expect(plan.windowsPackaging).toBe(false);
  expect(plan.packagingMacos).toBe(false);
  expect(plan.staticFilters).toContain("--filter=@bb/config");
  expect(plan.staticFilters).toContain("--filter=@bb/app");
  expect(plan.staticFilters).not.toContain("@bb/text-utils");
}, 30_000);

it("retains Linux package smoke for frontend build configuration while deferring Windows and macOS to desktop/daily/release runs", () => {
  const plan = fixture().plan("apps/app/vite.config.ts");
  expect(plan.packaging).toBe(true);
  expect(plan.windowsPackaging).toBe(false);
  expect(plan.packagingMacos).toBe(false);
  expect(plan["windows-tests"].include).toEqual([]);
}, 30_000);

it.each([
  ["apps/app/src/index.ts", true],
  ["plugins/with-app/src/index.ts", true],
  ["plugins/server-only/src/index.ts", false],
  ["packages/text-utils/src/index.ts", false],
  ["packages/config/src/index.ts", false],
])(
  "selects render invariants for client code only (%s)",
  (path, expected) => {
    expect(fixture().plan(path).renderInvariants).toBe(expected);
  },
  30_000,
);

it.each(["fast", "incremental"])(
  "fails %s selection for unmapped paths, alone or mixed, without a plan",
  (stage) => {
    const unknown = "new-tooling/settings.json";
    for (const extra of [
      [],
      ["apps/app/src/index.ts"],
      [".github/workflows/ci.yml"],
    ]) {
      const f = fixture();
      f.put(unknown, "{}");
      expect(() =>
        f.plan(extra[0] ?? "scripts/new-check.mjs", { stage, full: true }),
      ).toThrow(/CI_MAPPING_REQUIRED[^]*new-tooling\/settings\.json/u);
    }
  },
  30_000,
);

it("gives mapped repository tooling its Turbo-affected tasks without narrowing", () => {
  const f = fixture();
  f.put(
    "scripts/ci-path-mappings.json",
    JSON.stringify({ repository: ["new-tooling/"] }),
  );
  f.put("new-tooling/settings.json", "{}");
  const plan = f.plan("apps/app/src/index.ts", { stage: "fast" });
  expect(plan.reason).toContain("Affected checks");
  expect(plan.renderInvariants).toBe(true);
  expect(plan.tests.include.map((entry) => entry.shard)).toContain("app-8");
  expect(plan.tests.include.some((job) => job.testFiles)).toBe(false);
  expect(plan.packaging).toBe(false);
}, 30_000);

it.each([
  "scripts/local-ci.mjs",
  "scripts/ci-path-mappings.json",
  "scripts/check-ci-mappings.mjs",
  "scripts/lib/ci-paths.mjs",
])(
  "runs the selection contract tests, not the full matrix, for %s",
  (path) => {
    const f = fixture();
    if (path.endsWith(".json")) f.put("scripts/legacy.mjs", "");
    const plan = !path.endsWith(".json")
      ? f.plan(path)
      : f.planContents(
          path,
          JSON.stringify({ repository: ["scripts/legacy.mjs"] }),
        );
    expect(plan.tests.include.map((job) => job.filter)).toEqual([
      "--filter=@bb/scripts",
    ]);
    expect(plan.lightweight).toBe(true);
    expect(plan.packaging).toBe(false);
    expect(plan.buildNeeded).toBe(false);
  },
  30_000,
);

it("defers leaf Vitest file selection to the installed environment while running the full selector contract", () => {
  const f = fixture();
  const stateDir = tempDir();
  writeScheduleState(stateDir);
  f.put("scripts/ci-path-mappings.json", "{}");
  const plan = f.plan("apps/app/src/index.ts", {
    stage: "fast",
    scheduleState: stateDir,
  });
  const jobs = plan.tests.include;
  const app = jobs.find((job) => job.filter === "--filter=@bb/app");
  expect(app?.vitestShard).toBe("");
  expect(app?.testFiles).toBeUndefined();
  expect(app?.vitestSelection).toEqual({
    dir: "apps/app",
    owner: "@bb/app",
    baseSha: f.base,
  });
  const scripts = jobs.find((job) => job.filter === "--filter=@bb/scripts");
  expect(scripts).toBeDefined();
  expect(scripts).not.toHaveProperty("testFiles");
  expect(scripts).not.toHaveProperty("vitestSelection");
}, 30_000);

it("keeps the app checks when selector guidelines change with app code", () => {
  const docs = fixture().plan("docs/ci-selector-guidelines.md");
  expect(docs.lightweight).toBe(true);
  expect(docs.tests.include).toEqual([]);
  const appOnly = fixture().plan("apps/app/src/index.ts");
  const f = fixture();
  f.put("docs/ci-selector-guidelines.md", "guide");
  expect(f.plan("apps/app/src/index.ts")).toEqual(appOnly);
}, 30_000);

it("passes a classified path with no Turbo task and records why", () => {
  const plan = fixture().plan(".github/actions/cache-pnpm/action.yml");
  expect(plan.tests.include).toEqual([]);
  expect(plan.notes).toEqual([
    expect.stringContaining(".github/actions/cache-pnpm/action.yml"),
  ]);
}, 30_000);

it("keeps the old package's tests when a file moves across packages", () => {
  const f = fixture();
  f.git("mv", "apps/app/src/index.ts", "packages/text-utils/src/moved.ts");
  const plan = f.plan("apps/mobile/src/index.ts", { stage: "fast" });
  const filters = plan.tests.include.map((job) => job.filter).join(" ");
  expect(filters).toContain("@bb/app");
  expect(filters).toContain("@bb/text-utils");
}, 30_000);

it("keeps the i18n checker, baseline and guide on the maintenance plan", () => {
  const f = fixture();
  f.put("docs/i18n-guide.md", "guide");
  f.put("scripts/i18n-baseline.json", "{}");
  f.put("scripts/check-i18n.test.mjs", "");
  const plan = f.plan("scripts/check-i18n.mjs");
  expect(plan.lightweight).toBe(true);
  expect(plan.reason).not.toContain("Warning");
  expect(plan.tests.include).toEqual([]);
}, 30_000);

it.each([
  ".bb/skills/local-release/SKILL.md",
  "docs/migration/capability-disposition.md",
  "scripts/safari/rule.mjs",
  "scripts/fork-release/smoke-webkit16.mjs",
  ".github/workflows/fork-release.yml",
  "scripts/ci-status.mjs",
  "scripts/local-release.mjs",
  "scripts/run-resource-isolated",
])(
  "routes standalone maintenance or tooling file %s to lightweight CI",
  (path) => {
    const plan = fixture().plan(path);
    expect(plan.tests.include).toEqual([]);
    expect(plan["windows-tests"].include).toEqual([]);
    expect(plan.packaging).toBe(false);
    expect(plan.packagingMacos).toBe(false);
    expect(plan.lightweight).toBe(true);
  },
  30_000,
);

it("keeps GitHub templates and contributor docs on lightweight CI", () => {
  const f = fixture();
  f.put(".github/ISSUE_TEMPLATE/bug.yml", "name: Bug");
  f.put(".github/ISSUE_TEMPLATE/feature.yml", "name: Feature");
  f.put("AGENTS.md", "# Agents");
  f.put("CONTRIBUTING.md", "# Contributing");
  f.put("docs/filing-issues.md", "# Issues");
  const plan = f.plan(".github/PULL_REQUEST_TEMPLATE.md");
  expect(plan.lightweight).toBe(true);
  expect(plan.tests.include).toEqual([]);
  expect(plan.buildNeeded).toBe(false);
  expect(plan.packaging).toBe(false);
}, 30_000);

it("keeps the same affected checks when adding a GitHub template to an app change", () => {
  const appOnly = fixture().plan("apps/app/src/index.ts");
  const f = fixture();
  f.put(".github/ISSUE_TEMPLATE/config.yml", "blank_issues_enabled: false");
  expect(f.plan("apps/app/src/index.ts")).toEqual(appOnly);
}, 30_000);

it("separates pnpm cache writes by workspace selection", () => {
  const { jobs } = parse(
    readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
  );
  const action = parse(
    readFileSync(join(root, ".github/actions/cache-pnpm/action.yml"), "utf8"),
  );
  const scope = (id) =>
    jobs[id].steps.find((step) => step.uses === "./.github/actions/cache-pnpm")
      .with.scope;
  const cache = action.runs.steps.find((step) =>
    step.uses?.startsWith("actions/cache@"),
  ).with;
  expect(cache.key).toContain("inputs.scope");
  expect(cache["restore-keys"]).toContain("inputs.scope");
  expect(scope("plugin-forks")).toBe("workspace");
  expect(scope("checks")).toBe(scope("plugin-forks"));
  expect(scope("mcp-gateway-conformance")).toBe("mcp");
  expect(scope("render-invariants")).toBe("desktop");
  expect(scope("tests")).toContain("matrix.shard");
  expect(scope("tests")).toContain("matrix.mobile");
});

it("gives cold CI dependency installs the full job budget", () => {
  const { jobs } = parse(
    readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
  );
  const installs = Object.entries(jobs).flatMap(([id, job]) =>
    job.steps
      .filter(
        (step) =>
          step.run?.includes("install-dependencies.sh") ||
          step.run?.includes("--check dependencies-frozen"),
      )
      .map((step) => ({ id, step, job })),
  );
  expect(installs.map(({ id }) => id)).toEqual(
    expect.arrayContaining(["dependencies", "static-checks", "tests"]),
  );
  for (const { id, step, job } of installs) {
    const budget = job["timeout-minutes"];
    if (id === "tests") {
      expect(budget).toBe(
        "${{ startsWith(matrix.shard, 'server-') && 60 || 30 }}",
      );
    } else {
      expect(budget, id).toBeGreaterThan(5);
    }
    expect(step["timeout-minutes"], id).toBeUndefined();
  }
});

it.each([".github/workflows/ci.yml", "scripts/plan-ci.mjs"])(
  "retains full Linux coverage for %s alongside a GitHub template",
  (path) => {
    const f = fixture();
    f.put(".github/PULL_REQUEST_TEMPLATE.md", "# Summary");
    const plan = f.plan(path);
    expect(plan.tests.include.length).toBeGreaterThan(0);
    expect(plan.packaging).toBe(true);
    expect(plan.appBuild).toBe(true);
  },
  30_000,
);

it("selects Windows checks on desktop changes while deferring macOS smoke to full runs", () => {
  const f = fixture();
  f.put("docs/ROADMAP.md", "# Direction");
  const plan = f.plan("apps/desktop/src/index.ts");
  expect(plan.packaging).toBe(true);
  expect(plan.windowsPackaging).toBe(true);
  expect(plan.packagingMacos).toBe(false);
  expect(plan.lightweight).not.toBe(true);
}, 30_000);

it("retains SDK consumers and packaging when a public contract changes", () => {
  const f = fixture();
  const plan = f.plan("packages/plugin-sdk/src/index.ts");
  expect(
    plan.tests.include.some((job) =>
      job.filter.includes("--filter=bb-plugin-sdk-client"),
    ),
  ).toBe(true);
  expect(plan.packaging).toBe(true);
  expect(plan.sdkBuild).toBe(true);
  expect(plan.forks).toBe(true);
}, 30_000);

it("skips the matrix for CI documentation", () => {
  const plan = fixture().plan("docs/windows-ci.md");
  expect(plan.tests.include).toEqual([]);
  expect(plan["windows-tests"].include).toEqual([]);
  expect(plan.buildNeeded).toBe(false);
  expect(plan.staticNeeded).toBe(false);
  expect(plan.packaging).toBe(false);
  expect(plan.renderInvariants).toBe(false);
}, 30_000);

it.each(["bb-box/platform/src/main.ts", ".github/workflows/bb-box.yml"])(
  "leaves %s to bb box's own workflow",
  (path) => {
    const plan = fixture().plan(path);
    expect(plan.reason).toBe("bb box only: checked by its own workflow");
    expect(plan.tests.include).toEqual([]);
    expect(plan["windows-tests"].include).toEqual([]);
    expect(plan.foundation).toBe(false);
    expect(plan.buildNeeded).toBe(false);
    expect(plan.staticNeeded).toBe(false);
    expect(plan.packaging).toBe(false);
    expect(plan.forks).toBe(false);
    expect(plan.renderInvariants).toBe(false);
  },
  30_000,
);

it("selects only the app's checks when a change touches the app and bb box", () => {
  const f = fixture();
  f.put("bb-box/platform/src/main.ts", "export const value = 2;\n");
  const plan = f.plan("apps/app/src/index.ts");
  expect(plan.reason).toBe("Affected checks for 1 changed paths");
  expect(plan.tests.include.length).toBeGreaterThan(0);
  expect(plan.packaging).toBe(false);
  expect(plan["windows-tests"].include).toEqual([]);
}, 30_000);

it.each([
  "docs/provider-plugin-api.md",
  "docs/api_to_audit.md",
  "docs/lifecycle-diagrams.md",
])(
  "keeps executable documentation contracts for %s",
  (path) => {
    const plan = fixture().plan(path);
    expect(plan.tests.include.length).toBeGreaterThan(0);
    expect(plan.buildNeeded).toBe(true);
  },
  30_000,
);

it.each([
  ["missing base", "CI_EVIDENCE_INVALID", []],
  ["malformed query", "CI_EVIDENCE_INVALID", [{}]],
  ["missing SDK checks", "CI_REQUIRED_CHECK_MISSING", []],
])(
  "fails without a plan for %s",
  (failure, code, items) => {
    const f = fixture();
    f.plan("packages/plugin-sdk/src/index.ts");
    f.put(
      "affected.json",
      JSON.stringify({ data: { affectedTasks: { items } } }),
    );
    const result = spawnSync(
      process.execPath,
      [
        join(root, "scripts/plan-ci.mjs"),
        "--base",
        failure === "missing base" ? "missing-ref" : f.base,
        "--affected",
        "affected.json",
      ],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(code);
    expect(result.stderr).not.toContain("ci-selector-guidelines");
  },
  30_000,
);

it("requires database tests for a migration", () => {
  const f = fixture();
  f.put("packages/db/drizzle/0030_change.sql", "select 1;\n");
  expect(() => f.plan("packages/config/src/index.ts")).toThrow(
    /CI_REQUIRED_CHECK_MISSING[^]*@bb\/db/u,
  );
}, 30_000);

it.each([
  ["pnpm-lock.yaml", true],
  ["pnpm-workspace.yaml", true],
  ["package.json", true],
  ["apps/app/package.json", true],
  [".npmrc", true],
  [".pnpmfile.cjs", true],
  ["patches/sonner.patch", true],
  ["apps/app/src/index.ts", false],
  ["docs/windows-ci.md", false],
  ["bb-box/pnpm-lock.yaml", false],
  ["bb-box/platform/package.json", false],
])(
  "requires dependency validation for %s: %s",
  (path, required) => {
    const f = fixture();
    f.put(path, "changed\n");
    f.git("add", ".");
    f.git("commit", "-m", "change");
    const output = execFileSync(
      process.execPath,
      [join(root, "scripts/ci-dependencies-changed.mjs"), f.base],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    );
    expect(output.trim()).toBe(String(required));
  },
  30_000,
);

it("skips dependency validation when package.json only edits non-dependency fields and triggers when dependencies change", () => {
  const f = fixture();
  const manifestPath = "apps/app/package.json";
  const manifest = JSON.parse(readFileSync(join(f.cwd, manifestPath), "utf8"));
  f.put(
    manifestPath,
    JSON.stringify({
      ...manifest,
      version: "1.0.1",
      scripts: { ...manifest.scripts, bench: "echo bench" },
    }),
  );
  f.git("add", ".");
  f.git("commit", "-m", "scripts only");
  expect(
    execFileSync(
      process.execPath,
      [join(root, "scripts/ci-dependencies-changed.mjs"), f.base],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    ).trim(),
  ).toBe("false");

  f.put(
    manifestPath,
    JSON.stringify({
      ...manifest,
      dependencies: { ...manifest.dependencies, zod: "^4.0.0" },
    }),
  );
  f.git("add", ".");
  f.git("commit", "-m", "add dep");
  expect(
    execFileSync(
      process.execPath,
      [join(root, "scripts/ci-dependencies-changed.mjs"), f.base],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    ).trim(),
  ).toBe("true");
}, 30_000);

it.each(["", "missing-ref"])(
  "requires dependency validation without usable history (%s)",
  (base) => {
    const f = fixture();
    expect(
      execFileSync(
        process.execPath,
        [join(root, "scripts/ci-dependencies-changed.mjs"), base],
        { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
      ).trim(),
    ).toBe("true");
  },
  30_000,
);

it("compares a refreshed PR merge against its actual base without treating unrelated main changes as PR work", () => {
  const f = fixture();
  f.plan("apps/app/src/index.ts");
  const head = f.git("rev-parse", "HEAD");
  f.git("branch", "feature");
  f.git("checkout", "-b", "updated-main", f.base);
  f.put("unrelated-root-config.json", "{}\n");
  f.put("packages/db/src/data/main-only.ts", "export const query = 1;\n");
  f.git("add", ".");
  f.git("commit", "-m", "advance main after the PR event");
  const currentBase = f.git("rev-parse", "HEAD");
  f.git("merge", "--no-ff", "feature", "-m", "refreshed merge");
  const resolveBase = (eventBase, prHead) =>
    execFileSync(
      process.execPath,
      [join(root, "scripts/ci-comparison-base.mjs"), eventBase, prHead],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    ).trim();
  expect(resolveBase(f.base, head)).toBe(currentBase);
  expect(resolveBase(f.base, "0".repeat(40))).toBe(f.base);
  expect(resolveBase(f.base, "")).toBe(f.base);
  expect(resolveBase("", head)).toBe(currentBase);
  expect(resolveBase("", "0".repeat(40))).toBe("");
  expect(resolveBase("", "")).toBe("");
  const plan = (base) => {
    f.put(
      "affected.json",
      execFileSync(
        process.execPath,
        [
          join(root, "node_modules/turbo/bin/turbo"),
          "query",
          "affected",
          "--base",
          base,
          "--head",
          "HEAD",
        ],
        { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
      ),
    );
    return JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(root, "scripts/plan-ci.mjs"),
          "--base",
          base,
          "--affected",
          "affected.json",
        ],
        { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
      ),
    );
  };
  expect(() => plan(f.base)).toThrow(
    /CI_MAPPING_REQUIRED[^]*unrelated-root-config\.json/u,
  );
  const selected = plan(resolveBase(f.base, head));
  expect(selected.queryFunctions).toBe(false);
  expect(selected.packaging).toBe(false);
  expect(selected["windows-tests"].include).toEqual([]);
  expect(
    selected.tests.include.every(
      (entry) => entry.filter === "--filter=@bb/app",
    ),
  ).toBe(true);
}, 60_000);

it("runs MCP conformance when the gateway changes", () => {
  expect(fixture().plan("plugins/mcp-gateway/src/index.ts").mcpGateway).toBe(
    true,
  );
}, 30_000);

it("keeps full main-branch coverage but skips MCP conformance for an unrelated push", () => {
  const plan = fixture().plan("apps/app/src/index.ts", { full: true });
  expect(plan.packaging).toBe(true);
  expect(plan.foundation).toBe(true);
  expect(plan.mcpGateway).toBe(false);
}, 30_000);

it("limits standalone tests to their owner but retains consumers of helpers", () => {
  const plan = fixture().plan("packages/config/src/value.test.ts", {
    stage: "fast",
  });
  expect(plan.tests.include.map((job) => job.filter)).toEqual([
    "--filter=@bb/config",
  ]);
  expect(plan.buildNeeded).toBe(false);
  const shared = fixture().plan("packages/config/test/helpers/value.ts", {
    stage: "fast",
  });
  expect(
    shared.tests.include.some((job) => job.filter.includes("@bb/app")),
  ).toBe(true);
}, 30000);

it("keeps #112 and #113 templates lightweight and covers mixed changes", () => {
  const f = fixture();
  f.put("AGENTS.md", "guidance");
  f.put(".github/ISSUE_TEMPLATE/bug.yml", "name: Bug");
  expect(
    f.plan(".github/PULL_REQUEST_TEMPLATE.md", { stage: "fast" }).lightweight,
  ).toBe(true);
  const mixed = f.plan("packages/plugin-sdk/src/index.ts", { stage: "fast" });
  expect(mixed.packaging && mixed.sdkBuild && mixed.forks).toBe(true);
}, 30000);

it.each(["apps/app", "plugins/with-app"])(
  "fast %s runs standalone tests directly, defers leaf source selection when schedule is healthy, and incremental keeps rendered coverage",
  (dir) => {
    const f = fixture();
    const stateDir = tempDir();
    writeScheduleState(stateDir);
    const standalone = fixture().plan(dir + "/src/index.test.ts", {
      stage: "fast",
    });
    expect(standalone.tests.include.map((job) => job.testFiles)).toEqual([
      ["src/index.test.ts"],
    ]);
    const source = fixture().plan(dir + "/src/index.ts", {
      stage: "fast",
      scheduleState: stateDir,
    });
    expect(source.renderInvariants).toBe(false);
    expect(source.tests.include.map((job) => job.vitestSelection)).toEqual([
      {
        dir,
        owner: dir === "apps/app" ? "@bb/app" : "bb-plugin-with-app",
        baseSha: expect.stringMatching(/^[a-f0-9]{40}$/u),
      },
    ]);
    expect(
      source.tests.include.every((job) => job.testFiles === undefined),
    ).toBe(true);
    expect(f.plan(dir + "/src/index.ts").renderInvariants).toBe(true);
  },
  30000,
);

it("keeps fast narrow selection with directTests for mixed leaf source+test edits and non-helper names containing test", () => {
  const f = fixture();
  const stateDir = tempDir();
  writeScheduleState(stateDir);
  f.put("apps/app/src/hooks/useRouteState.ts", "export const r = 1;\n");
  f.put("apps/app/src/hooks/useRouteState.test.ts", "export {};\n");
  f.git("add", ".");
  f.git("commit", "-m", "add hook");
  const base = f.git("rev-parse", "HEAD");
  f.put("apps/app/src/hooks/useRouteState.ts", "export const r = 2;\n");
  f.put("apps/app/src/hooks/useRouteState.test.ts", "export const t = 2;\n");
  f.git("add", ".");
  f.git("commit", "-m", "edit hook and test");
  const plan = queryPlan(
    f.cwd,
    base,
  )({ stage: "fast", scheduleState: stateDir });
  expect(plan.reason).toBe("Fast owner checks");
  expect(plan.renderInvariants).toBe(false);
  expect(plan.tests.include.map((job) => job.vitestSelection)).toEqual([
    {
      dir: "apps/app",
      owner: "@bb/app",
      baseSha: base,
      directTests: ["src/hooks/useRouteState.test.ts"],
    },
  ]);
}, 30_000);

it("widens ordinary source changes to the owning package when schedule state is missing, stale, or uncovered, and recovers", () => {
  const f = fixture();
  f.put("apps/app/src/index.ts", "export const value = 2;\n");
  f.git("add", ".");
  f.git("commit", "-m", "edit app source");
  const plan = queryPlan(f.cwd, f.base);
  const runPlan = (scheduleState, stage = "fast") =>
    plan({ stage, scheduleState });
  const assertWholeOwner = (plan) => {
    expect(plan.tests.include.map((job) => job.shard)).toEqual([
      "app-1",
      "app-2",
      "app-3",
      "app-4",
      "app-5",
      "app-6",
      "app-7",
      "app-8",
    ]);
    expect(
      plan.tests.include.every((job) => !job.testFiles && !job.vitestSelection),
    ).toBe(true);
    expect(plan.renderInvariants).toBe(false);
    expect(plan.packaging).toBe(false);
  };
  const missingDir = tempDir();
  assertWholeOwner(runPlan(null));
  assertWholeOwner(runPlan(missingDir));

  const stalePoll = tempDir();
  writeScheduleState(stalePoll, { pollAt: Date.now() - 2 * 3600_000 });
  assertWholeOwner(runPlan(stalePoll));

  const uncoveredNight = tempDir();
  writeScheduleState(uncoveredNight, { nightDay: "2020-01-01" });
  assertWholeOwner(runPlan(uncoveredNight));

  const noNightly = tempDir();
  writeScheduleState(noNightly, { includeNightly: false });
  assertWholeOwner(runPlan(noNightly));

  const recovered = tempDir();
  writeScheduleState(recovered);
  const narrowed = runPlan(recovered);
  expect(narrowed.tests.include).toHaveLength(1);
  expect(narrowed.tests.include[0].vitestSelection).toEqual({
    dir: "apps/app",
    owner: "@bb/app",
    baseSha: f.base,
  });

  const full = runPlan(recovered, "full");
  expect(
    full.tests.include.every((job) => !job.testFiles && !job.vitestSelection),
  ).toBe(true);
}, 30_000);

it("falls back to the whole owning package when a file is deleted or renamed", () => {
  for (const mutate of [
    (f) => rmSync(join(f.cwd, "apps/app/src/index.ts")),
    (f) => rmSync(join(f.cwd, "apps/app/src/index.test.ts")),
    (f) => f.git("mv", "apps/app/src/index.ts", "apps/app/src/renamed.ts"),
  ]) {
    const f = fixture();
    const stateDir = tempDir();
    writeScheduleState(stateDir);
    mutate(f);
    f.git("add", "-A");
    f.git("commit", "-m", "delete or rename");
    const plan = queryPlan(
      f.cwd,
      f.base,
    )({ stage: "fast", scheduleState: stateDir });
    expect(plan.tests.include.map((job) => job.shard)).toEqual([
      "app-1",
      "app-2",
      "app-3",
      "app-4",
      "app-5",
      "app-6",
      "app-7",
      "app-8",
    ]);
    expect(
      plan.tests.include.every((job) => !job.testFiles && !job.vitestSelection),
    ).toBe(true);
    expect(plan.notes).toEqual(
      expect.arrayContaining([expect.stringMatching(/Deleted or renamed/u)]),
    );
  }
}, 45_000);

it("tracks A/B/C/D dependency changes for fast and incremental and catches indirect regressions through warm cache", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ci-dep-graph-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const trace = join(cwd, "ran");
  const put = (path, contents) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(
      join(cwd, path),
      typeof contents === "string" ? contents : JSON.stringify(contents),
    );
  };
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("TURBO_")),
  );
  const turboBin = join(root, "node_modules/turbo/bin/turbo");

  const pnpm =
    process.platform === "win32"
      ? (process.env.npm_execpath ?? "pnpm.exe")
      : "pnpm";
  const runPnpm = (args, options) =>
    /\.[cm]?js$/i.test(pnpm)
      ? execFileSync(process.execPath, [pnpm, ...args], options)
      : execFileSync(pnpm, args, options);
  const pnpmVersion = runPnpm(["--version"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  put("package.json", {
    name: "dep-fixture",
    private: true,
    devEngines: {
      packageManager: {
        name: "pnpm",
        version: pnpmVersion,
        onFail: "ignore",
      },
    },
  });
  put("pnpm-workspace.yaml", "packages:\n  - packages/*\n");
  put("turbo.json", {
    tasks: {
      test: { dependsOn: ["topo"] },
      topo: { dependsOn: ["^topo"] },
    },
  });
  put(".gitignore", "node_modules/\n.turbo/\naffected.json\nran\n");
  put(
    "scripts/ci-test-shards.json",
    readFileSync(join(root, "scripts/ci-test-shards.json"), "utf8"),
  );
  git("init", "--initial-branch=main");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "CI Test");
  git("config", "commit.gpgsign", "false");

  const expectedTable = [
    ["none", "b", "", ["@tiny/c"]],
    ["indirect", "b", "c", ["@tiny/a", "@tiny/b", "@tiny/c"]],
    ["removed", "b", "", ["@tiny/c"]],
    ["direct", "c", "", ["@tiny/a", "@tiny/c"]],
  ];
  const runTurbo = (filters = [], force = false) => {
    writeFileSync(trace, "");
    const res = spawnSync(
      process.execPath,
      [
        turboBin,
        "run",
        "test",
        "--concurrency=1",
        "--continue",
        "--output-logs=errors-only",
        ...(force ? ["--force"] : []),
        ...filters,
      ],
      { cwd, env, encoding: "utf8", timeout: 60_000 },
    );
    if (
      res.status !== 0 &&
      !(res.stdout + res.stderr).includes(
        "AssertionError [ERR_ASSERTION]: A observed a regression in C",
      )
    ) {
      throw new Error((res.stdout + res.stderr).slice(-1600));
    }
    return {
      ran: readFileSync(trace, "utf8").split("").sort().join(""),
      fault: res.status !== 0,
    };
  };

  for (const [name, depA, depB, expected] of expectedTable) {
    for (const [letter, dep] of Object.entries({
      a: depA,
      b: depB,
      c: "",
      d: "",
    })) {
      const direct = letter === "a" && name === "direct";
      const dependencies = dep ? { [`@tiny/${dep}`]: "workspace:*" } : {};
      if (direct) dependencies["@tiny/b"] = "workspace:*";
      put(`packages/${letter}/package.json`, {
        name: `@tiny/${letter}`,
        version: "1.0.0",
        type: "module",
        exports: "./src/index.js",
        scripts: { test: "node test.js" },
        dependencies,
      });
      put(
        `packages/${letter}/src/index.js`,
        direct
          ? 'import { value as b } from "@tiny/b"; import { value as c } from "@tiny/c"; export const value = b + c - 1;\n'
          : dep
            ? `export { value } from "@tiny/${dep}";\n`
            : "export const value = 1;\n",
      );
      put(
        `packages/${letter}/test.js`,
        `import { value } from "./src/index.js";\n` +
          `import { appendFileSync } from "node:fs";\n` +
          `import assert from "node:assert/strict";\n` +
          `appendFileSync(${JSON.stringify(trace)}, ${JSON.stringify(letter)});\n` +
          (letter === "a"
            ? 'assert.equal(value, 1, "A observed a regression in C");\n'
            : 'assert.equal(typeof value, "number");\n'),
      );
    }
    runPnpm(
      ["install", "--offline", "--ignore-scripts", "--no-frozen-lockfile"],
      { cwd, env, encoding: "utf8", timeout: 60_000 },
    );
    git("add", "-A");
    git("commit", "-m", `baseline ${name}`);
    const base = git("rev-parse", "HEAD");

    let cacheChecks = null;
    if (name === "indirect") {
      cacheChecks = {
        first: runTurbo(),
        warm: runTurbo(),
      };
    }

    put("packages/c/src/index.js", "export const value = 2;\n");
    git("add", "packages/c/src/index.js");
    git("commit", "-m", `change c (${name})`);
    expect(git("diff", "--name-only", base, "HEAD")).toBe(
      "packages/c/src/index.js",
    );
    const affected = execFileSync(
      process.execPath,
      [turboBin, "query", "affected", "--base", base, "--head", "HEAD"],
      { cwd, env, encoding: "utf8", timeout: 30_000 },
    );
    put("affected.json", affected);
    for (const stage of ["fast", "incremental"]) {
      const plan = JSON.parse(
        execFileSync(
          process.execPath,
          [
            join(root, "scripts/plan-ci.mjs"),
            "--stage",
            stage,
            "--base",
            base,
            "--affected",
            "affected.json",
          ],
          { cwd, encoding: "utf8", timeout: 30_000 },
        ),
      );
      const filters = plan.tests.include.flatMap((entry) =>
        entry.filter.split(" ").filter(Boolean),
      );
      const packages = filters
        .map((flag) => flag.replace(/^--filter=/u, ""))
        .sort();
      expect(packages, `${name}/${stage}`).toEqual(expected);
      expect(packages, `${name}/${stage} excludes D`).not.toContain("@tiny/d");
      if (cacheChecks && stage === "fast") {
        cacheChecks.selected = runTurbo(filters);
      }
    }
    if (cacheChecks) {
      cacheChecks.full = runTurbo([], true);
      expect(cacheChecks).toEqual({
        first: { ran: "abcd", fault: false },
        warm: { ran: "", fault: false },
        selected: { ran: "abc", fault: true },
        full: { ran: "abcd", fault: true },
      });
    }
  }
}, 120_000);

function serverFixture() {
  const cwd = tempDir("ci-server-graph-");
  execFileSync("git", ["checkout-index", "--all", `--prefix=${cwd}/`], {
    cwd: root,
    timeout: 60_000,
  });
  const git = (...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 60_000,
    }).trim();
  git("init", "-q");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "CI");
  git("config", "commit.gpgsign", "false");
  git("config", "maintenance.auto", "false");
  git("add", ".");
  git("commit", "-qm", "server graph");
  return { cwd, git };
}

it("invalidates the two server test caches independently and ignores plugin cache logs", () => {
  const { cwd } = serverFixture();
  const turboBin = join(root, "node_modules/turbo/bin/turbo");
  const serverHashes = (...args) => {
    const tasks = ["@bb/server#test", "@bb/server#test:harness"];
    const out = execFileSync(
      process.execPath,
      [turboBin, "run", ...tasks, "--dry=json", ...args],
      { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
    );
    const result = JSON.parse(out);
    return tasks.map((id) => {
      const hash = result.tasks.find((task) => task.taskId === id)?.hash;
      expect(hash).toMatch(/^[a-f0-9]+$/u);
      return hash;
    });
  };
  const original = serverHashes();
  expect(serverHashes("--", "--project=!@bb/server:harness*")[0]).not.toBe(
    original[0],
  );
  const providerDir = join(cwd, "plugins/provider-codex");
  mkdirSync(join(providerDir, ".turbo"), { recursive: true });
  appendFileSync(join(providerDir, ".turbo/turbo-test.log"), "probe");
  expect(serverHashes()).toEqual(original);
  appendFileSync(
    join(cwd, "plugins/composer/src/composer.css"),
    "\n/* probe */\n",
  );
  const css = serverHashes();
  expect(css[0]).not.toBe(original[0]);
  expect(css[1]).toBe(original[1]);
  appendFileSync(join(providerDir, "src/ai-service.ts"), "\n// probe\n");
  const provider = serverHashes();
  expect(provider[0]).not.toBe(css[0]);
  expect(provider[1]).not.toBe(css[1]);
}, 120_000);

it("keeps server coverage for runtime entries and narrows only a healthy fast plan with unaffected harness inputs", () => {
  const { cwd, git } = serverFixture();
  const scheduleState = tempDir();
  writeScheduleState(scheduleState);
  const fast = { stage: "fast", scheduleState };
  const change = (...paths) => {
    const base = git("rev-parse", "HEAD");
    for (const path of paths) appendFileSync(join(cwd, path), "\n");
    git("commit", "-qam", "probe");
    return queryPlan(cwd, base);
  };
  const server = (plan) => {
    expect(plan.tests.include.map((job) => job.filter)).toContain(
      "--filter=@bb/server",
    );
    return plan.skipServerHarness === true ? "regular" : "full";
  };
  const css = "plugins/composer/src/composer.css";
  const ui = change(
    css,
    "plugins/composer/src/ComposerEditorSlot.tsx",
    "tests/render-invariants/src/typing.test.ts",
  );
  const selected = ui(fast);
  expect(server(selected)).toBe("regular");
  expect(selected.renderInvariants).toBe(true);
  const stale = tempDir();
  writeScheduleState(stale, { pollAt: Date.now() - 2 * 3600_000 });
  expect(server(ui({ stage: "fast", scheduleState: stale }))).toBe("full");
  const missingNight = tempDir();
  writeScheduleState(missingNight, { includeNightly: false });
  expect(server(ui({ ...fast, scheduleState: missingNight }))).toBe("full");
  expect(server(ui({ stage: "fast" }))).toBe("full");
  expect(server(ui({ stage: "incremental", scheduleState }))).toBe("full");
  expect(server(ui({ stage: "full", scheduleState }))).toBe("full");
  for (const plugin of ["ask-user-question", "workflows"])
    expect(server(change(`plugins/${plugin}/src/server.ts`)(fast))).toBe(
      "regular",
    );
  expect(server(change("plugins/bb-harness/src/ai-service.ts")(fast))).toBe(
    "full",
  );
  expect(
    server(change(css, "plugins/provider-codex/src/ai-service.ts")(fast)),
  ).toBe("full");
  expect(server(change(css, "apps/server/src/server.ts")(fast))).toBe("full");
}, 120_000);

it.skipIf(process.platform !== "linux")(
  "local-ci preview uses XDG_STATE_HOME ci-schedule state to widen and recover fast leaf selection",
  () => {
    const f = fixture();
    f.put("pnpm-lock.yaml", readFileSync(join(root, "pnpm-lock.yaml")));
    f.git("commit", "-am", "use the installed workspace lock");
    const base = f.git("rev-parse", "HEAD");
    const scratch = tempDir("ci-local-preview-");
    const xdgHome = join(scratch, "xdg");
    const stateDir = join(xdgHome, "bb-ci", "linux");
    const queueDir = join(scratch, "queue");
    f.put("apps/app/src/index.ts", "export const value = 2;\n");
    f.put("scripts/ci-path-mappings.json", "{}");
    f.git("add", ".");
    f.git("commit", "-m", "edit app source");
    symlinkSync(join(root, "node_modules"), join(f.cwd, "node_modules"), "dir");
    const preview = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            join(root, "scripts/local-ci.mjs"),
            "--native-diagnostics",
            "--dry-run",
            "--json",
            "--skip-dirty-check",
            "--queue-dir",
            queueDir,
            "--base",
            base,
          ],
          {
            cwd: f.cwd,
            encoding: "utf8",
            timeout: 30_000,
            env: {
              ...process.env,
              XDG_STATE_HOME: xdgHome,
            },
          },
        ),
      );
    for (const name of [
      "plan-ci.mjs",
      "ci-dependencies-changed.mjs",
      "resolve-vitest-tests.mjs",
    ]) {
      symlinkSync(join(root, "scripts", name), join(f.cwd, "scripts", name));
    }
    const stale = preview();
    const staleStep = stale.steps.find((step) => step.id.startsWith("test:"));
    expect(staleStep?.command).not.toContain("resolve-vitest-tests.mjs");
    expect(staleStep?.command).toContain("--filter=@bb/app");
    expect(stale.selectionNotes.join("\n")).toMatch(
      /File-level selection disabled/u,
    );

    writeScheduleState(stateDir);
    const healthy = preview();
    const healthyStep = healthy.steps.find((step) =>
      step.id.startsWith("test:"),
    );
    expect(healthyStep?.command).toContain("resolve-vitest-tests.mjs");
    expect(healthyStep?.command).toContain(`--base ${base}`);
    expect(healthy.selectionNotes.join("\n")).toMatch(
      /deferred until installed environment/u,
    );

    writeScheduleState(stateDir, { pollAt: Date.now() - 2 * 3600_000 });
    const expiredPoll = preview();
    expect(
      expiredPoll.steps.find((step) => step.id.startsWith("test:"))?.command,
    ).not.toContain("resolve-vitest-tests.mjs");
  },
  60_000,
);

it("keeps broad checks when the planner changes", () => {
  const plan = fixture().plan("scripts/plan-ci.mjs", { stage: "fast" });
  expect(plan.packaging).toBe(true);
}, 30000);

it("selects database tests for a migration", () => {
  const plan = fixture({ database: true }).plan(
    "packages/db/drizzle/0030_change.sql",
    { stage: "fast" },
  );
  expect(
    plan.tests.include.some((job) => job.filter.includes("--filter=@bb/db")),
  ).toBe(true);
}, 30000);

it.skipIf(process.platform === "win32")(
  "publishes the fast PR matrix from the Actions selection step and fails on query or fetch errors",
  () => {
    const f = fixture();
    const file = "src/index.test.ts";
    const fast = f.plan("apps/app/" + file, { stage: "fast" });
    const workflow = parse(
      readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
    );
    const step = workflow.jobs.plan.steps.find(({ id }) => id === "select");
    for (const name of ["plan-ci.mjs", "check-ci-mappings.mjs"])
      symlinkSync(join(root, "scripts", name), join(f.cwd, "scripts", name));
    f.git("remote", "add", "origin", ".");
    const run = (query, base = f.base) => {
      const output = join(f.cwd, "output");
      writeFileSync(output, "");
      execFileSync(
        "bash",
        ["-eo", "pipefail", "-c", `npx() { ${query}; }\n${step.run}`],
        {
          cwd: f.cwd,
          env: {
            ...process.env,
            MODE: "affected",
            BASE_SHA: base,
            GITHUB_EVENT_NAME: "pull_request",
            RUNNER_TEMP: f.cwd,
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: join(f.cwd, "summary"),
          },
          stdio: "pipe",
        },
      );
      return JSON.parse(
        readFileSync(output, "utf8").trim().slice("selection=".length),
      );
    };
    const selected = run("cat affected.json");
    expect(selected).toEqual(fast);
    expect(selected.tests.include).toMatchObject([
      { shard: "app-1", vitestShard: "", testFiles: [file] },
    ]);
    expect(() => run("return 1")).toThrow(/CI_EVIDENCE_INVALID/u);
    expect(() => run("cat affected.json", "")).toThrow(/CI_EVIDENCE_INVALID/u);
    f.put("new-tooling/settings.json", "{}");
    f.git("add", "new-tooling");
    f.git("commit", "-m", "unmapped");
    expect(() => run("return 1")).toThrow(/CI_MAPPING_REQUIRED/u);
  },
  30000,
);

it("resolve-vitest-tests matches cold and warm persisted cache and survives corrupt or missing cache", () => {
  const tmpRoot = tempDir("bb-vitest-cache-parity-");
  const cacheDir = join(tmpRoot, "vitest-cache");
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
    const caseRoot = join(tmpRoot, entry.id);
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
    symlinkSync(join(root, "node_modules"), join(caseRoot, "node_modules"));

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
    expect(missing.ok, missing.reason).toBe(true);
    expect(missing.files).toEqual(entry.expected);

    const warm = runWithCache(join(caseCache, "missing"));
    expect(warm.ok, warm.reason).toBe(true);
    expect(warm.files).toEqual(missing.files);

    const corruptDir = join(caseCache, "corrupt");
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, "_metadata.json"), "{not-json");
    writeFileSync(join(corruptDir, "_manifest-fixture.json"), "{not-json");
    const corrupt = runWithCache(corruptDir);
    if (corrupt.ok) expect(corrupt.files).toEqual(entry.expected);
    else expect(corrupt.interrupted).toBe(false);
  }

  const splitRoot = join(tmpRoot, "split");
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
    writeFileSync(dest, readFileSync(join(root, "apps/app", rel), "utf8"));
  }
  writeFileSync(join(splitRoot, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(splitPkg, "vitest.config.mjs"),
    `export default ${JSON.stringify({
      test: { include: ["src/**/*.test.ts"] },
      resolve: {
        alias: {
          "@": join(splitPkg, "src"),
          zod: join(root, "apps/app/node_modules/zod"),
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
  symlinkSync(join(root, "node_modules"), join(splitRoot, "node_modules"));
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
  expect(splitCold.ok, splitCold.reason).toBe(true);
  expect(splitCold.files).toEqual([
    "src/lib/split-resize-snap.dom.test.ts",
    "src/lib/split-resize-snap.test.ts",
  ]);
  const splitWarm = splitRun(splitCache);
  expect(splitWarm.ok, splitWarm.reason).toBe(true);
  expect(splitWarm.files).toEqual(splitCold.files);
}, 120000);
