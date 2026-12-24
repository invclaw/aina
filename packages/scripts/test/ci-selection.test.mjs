import { execFileSync } from "node:child_process";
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
import { expect, it, onTestFinished } from "vitest";
import { parse } from "yaml";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function fixture() {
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
    plan(path, { stage = "incremental", full = false } = {}) {
      put(path, "export const value = 2;\n");
      git("add", ".");
      git("commit", "-m", "change");
      const affected = execFileSync(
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
        {
          cwd,
          encoding: "utf8",
          timeout: 30_000,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      put("affected.json", affected);
      return JSON.parse(
        execFileSync(
          process.execPath,
          [
            join(root, "scripts/plan-ci.mjs"),
            ...(full ? ["--full"] : []),
            "--stage",
            stage,
            "--base",
            base,
            "--affected",
            "affected.json",
          ],
          {
            cwd,
            encoding: "utf8",
            timeout: 30_000,
            stdio: ["ignore", "pipe", "pipe"],
          },
        ),
      );
    },
  };
}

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
  "warns about unmapped paths and keeps %s checks",
  (stage) => {
    const f = fixture();
    const unknown = "new-tooling/settings.json";
    const plan = f.plan(unknown, { stage });
    expect(plan.reason).toContain("Warning");
    expect(plan.reason).toContain(unknown);
    expect(plan.reason).toContain("agent");
    expect(plan.packaging).toBe(false);
    expect(plan.tests.include).toEqual([]);
    expect(plan.lightweight).toBe(true);

    const app = "apps/app/src/index.ts";
    const mixed = f.plan(app, { stage });
    const known = fixture().plan(app, { stage });
    expect(mixed.reason).toContain(unknown);
    expect(mixed).toEqual({ ...known, reason: mixed.reason });
  },
  30_000,
);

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
  "scripts/local-ci.mjs",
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

it.each(["missing base", "malformed query"])(
  "fails open to full coverage for %s",
  (failure) => {
    const f = fixture();
    f.plan("apps/app/src/index.ts");
    if (failure === "malformed query")
      f.put("affected.json", '{"data":{"affectedTasks":{"items":[{}]}}}');
    const output = execFileSync(
      process.execPath,
      [
        join(root, "scripts/plan-ci.mjs"),
        "--base",
        failure === "missing base" ? "missing-ref" : f.base,
        "--affected",
        "affected.json",
      ],
      {
        cwd: f.cwd,
        encoding: "utf8",
        timeout: 30_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const plan = JSON.parse(output);
    expect(plan.reason).toBe("Full cross-platform coverage");
    expect(plan.queryFunctions).toBe(true);
    expect(plan.foundation).toBe(true);
    expect(plan.packaging).toBe(true);
  },
  30_000,
);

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
  const stale = plan(f.base);
  expect(stale.reason).toContain("unrelated-root-config.json");
  expect(stale.packaging).toBe(false);
  expect(stale.queryFunctions).toBe(true);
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
  "fast %s targets the sibling test and incremental keeps rendered coverage",
  (dir) => {
    const f = fixture();
    const standalone = fixture().plan(dir + "/src/index.test.ts", {
      stage: "fast",
    });
    expect(standalone.tests.include.map((job) => job.testFiles)).toEqual([
      ["src/index.test.ts"],
    ]);
    expect(standalone.buildNeeded).toBe(false);
    expect(standalone.forks).toBe(false);
    const source = fixture().plan(dir + "/src/index.ts", { stage: "fast" });
    expect(source.renderInvariants).toBe(false);
    expect(source.tests.include.map((job) => job.testFiles)).toEqual([
      ["src/index.test.ts"],
    ]);
    expect(source.buildNeeded).toBe(dir === "apps/app");
    expect(source.appBuild).toBe(dir === "apps/app");
    expect(f.plan(dir + "/src/index.ts").renderInvariants).toBe(true);
  },
  30000,
);

it("fast selection keeps mixed leaf source and tests narrow, preserves owner app build, and resolves reverse-import tests", () => {
  const f = fixture();
  f.put("apps/app/src/hooks/cache-owner.ts", "export const owner = 1;\n");
  f.put(
    "apps/app/src/views/RootView.contract.test.tsx",
    'import { owner } from "../hooks/cache-owner";\nexport const x = owner;\n',
  );
  f.put("apps/app/src/hooks/useRouteState.ts", "export const route = 1;\n");
  f.put("apps/app/src/hooks/useRouteState.test.ts", "export {};\n");
  f.git("add", ".");
  f.git("commit", "-m", "add fixture files");
  const base = f.git("rev-parse", "HEAD");

  f.put("apps/app/src/hooks/cache-owner.ts", "export const owner = 2;\n");
  f.put(
    "apps/app/src/views/RootView.contract.test.tsx",
    'import { owner } from "../hooks/cache-owner";\nexport const x = owner + 1;\n',
  );
  f.put("apps/app/src/hooks/useRouteState.ts", "export const route = 2;\n");
  f.git("add", ".");
  f.git("commit", "-m", "mixed leaf change");
  const affected = execFileSync(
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
  );
  f.put("affected.json", affected);
  const plan = JSON.parse(
    execFileSync(
      process.execPath,
      [
        join(root, "scripts/plan-ci.mjs"),
        "--stage",
        "fast",
        "--base",
        base,
        "--affected",
        "affected.json",
      ],
      { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
    ),
  );
  expect(plan.reason).toBe("Fast owner checks");
  expect(plan.buildNeeded).toBe(true);
  expect(plan.buildFilters).toBe("--filter=@bb/app");
  expect(plan.appBuild).toBe(true);
  expect(plan.renderInvariants).toBe(false);
  expect(plan.forks).toBe(false);
  expect(plan.tests.include).toEqual([
    expect.objectContaining({
      shard: "app-1",
      vitestShard: "",
      filter: "--filter=@bb/app",
      testFiles: [
        "src/hooks/useRouteState.test.ts",
        "src/views/RootView.contract.test.tsx",
      ],
    }),
  ]);
}, 30_000);

it("fast selection narrows non-src leaf plugins, scopes plugin-forks to the changed plugin, and skips cross-package paths", () => {
  const f = fixture();
  f.put(
    "scripts/forkable-plugins.json",
    JSON.stringify({ plugins: ["plugins/with-app"] }),
  );
  f.put("plugins/with-app/app/list/dateGroups.ts", "export const g = 1;\n");
  f.put(
    "plugins/with-app/app/list/dateGroups.test.ts",
    'import { g } from "./dateGroups";\nexport const x = g;\n',
  );
  f.put(
    "plugins/exported-plugin/package.json",
    JSON.stringify({
      name: "bb-plugin-exported",
      version: "1.0.0",
      exports: { "./contract": "./src/contract.ts" },
      scripts: { test: "vitest run", lint: "echo lint", typecheck: "echo tc" },
    }),
  );
  f.put("plugins/exported-plugin/src/contract.ts", "export const c = 1;\n");
  f.put("plugins/exported-plugin/src/contract.test.ts", "export {};\n");
  f.put("apps/app/src/components/ui/theme.css", ":root {}\n");
  f.git("add", ".");
  f.git("commit", "-m", "setup plugin fixtures");
  const base = f.git("rev-parse", "HEAD");

  const runPlan = (edits, stage = "fast") => {
    for (const [file, body] of edits) f.put(file, body);
    f.git("add", ".");
    f.git("commit", "-m", "edit");
    const affected = execFileSync(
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
    );
    const affectedPath = join(f.cwd, ".git", "affected.json");
    writeFileSync(affectedPath, affected);
    const out = JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(root, "scripts/plan-ci.mjs"),
          "--stage",
          stage,
          "--base",
          base,
          "--affected",
          affectedPath,
        ],
        { cwd: f.cwd, encoding: "utf8", timeout: 30_000 },
      ),
    );
    f.git("reset", "--hard", base);
    return out;
  };

  const narrowPlugin = runPlan([
    ["plugins/with-app/app/list/dateGroups.ts", "export const g = 2;\n"],
    [
      "plugins/with-app/app/list/dateGroups.test.ts",
      'import { g } from "./dateGroups";\nexport const x = g + 1;\n',
    ],
  ]);
  expect(narrowPlugin.reason).toBe("Fast owner checks");
  expect(narrowPlugin.renderInvariants).toBe(false);
  expect(narrowPlugin.buildNeeded).toBe(false);
  expect(narrowPlugin.forks).toBe(true);
  expect(narrowPlugin.forkPlugins).toEqual(["plugins/with-app"]);
  expect(narrowPlugin.tests.include).toEqual([
    expect.objectContaining({
      filter: "--filter=bb-plugin-with-app",
      testFiles: ["app/list/dateGroups.test.ts"],
    }),
  ]);

  const multiOwner = runPlan([
    ["apps/app/src/index.ts", "export const value = 3;\n"],
    ["plugins/with-app/app/list/dateGroups.ts", "export const g = 3;\n"],
  ]);
  expect(multiOwner.reason).toBe("Fast owner checks");
  expect(multiOwner.buildFilters).toBe("--filter=@bb/app");
  expect(multiOwner.appBuild).toBe(true);
  expect(multiOwner.forks).toBe(true);
  expect(multiOwner.forkPlugins).toEqual(["plugins/with-app"]);
  expect(multiOwner.tests.include.map((j) => [j.filter, j.testFiles])).toEqual([
    ["--filter=@bb/app", ["src/index.test.ts"]],
    ["--filter=bb-plugin-with-app", ["app/list/dateGroups.test.ts"]],
  ]);

  const exported = runPlan([
    ["plugins/exported-plugin/src/contract.ts", "export const c = 2;\n"],
  ]);
  expect(exported.reason).not.toBe("Fast owner checks");
  expect(exported.forkPlugins).toBeUndefined();

  const theme = runPlan([
    ["apps/app/src/components/ui/theme.css", ":root { --a: 1; }\n"],
  ]);
  expect(theme.reason).not.toBe("Fast owner checks");
  expect(theme.renderInvariants).toBe(true);

  const testHelper = runPlan([
    ["apps/app/src/test/fixtures/helper.ts", "export const h = 1;\n"],
  ]);
  expect(testHelper.reason).not.toBe("Fast owner checks");
  expect(testHelper.renderInvariants).toBe(true);

  const benchTest = runPlan([
    ["apps/app/src/components/sidebar/sidebar.bench.test.tsx", "export {};\n"],
  ]);
  expect(benchTest.reason).not.toBe("Fast owner checks");
  expect(
    benchTest.tests.include.every((job) => job.testFiles === undefined),
  ).toBe(true);
}, 30_000);

it.each(["scripts/plan-ci.mjs", "packages/db/drizzle/0030_change.sql"])(
  "keeps broad checks on risk or incomplete evidence for %s",
  (path) => {
    const plan = fixture().plan(path, { stage: "fast" });
    expect(plan.packaging).toBe(true);
    expect(
      plan.tests.include.some((job) => job.filter.includes("--filter=@bb/db")),
    ).toBe(true);
  },
  30000,
);

it.skipIf(process.platform === "win32")(
  "publishes the fast PR matrix from the Actions selection step and falls back on query failure",
  () => {
    const f = fixture();
    const file = "src/index.test.ts";
    const fast = f.plan("apps/app/" + file, { stage: "fast" });
    const workflow = parse(
      readFileSync(join(root, ".github/workflows/ci.yml"), "utf8"),
    );
    const step = workflow.jobs.plan.steps.find(({ id }) => id === "select");
    symlinkSync(
      join(root, "scripts/plan-ci.mjs"),
      join(f.cwd, "scripts/plan-ci.mjs"),
    );
    f.git("remote", "add", "origin", ".");
    const run = (query) => {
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
            BASE_SHA: f.base,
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
    const fallback = run("return 1");
    expect(fallback.packaging).toBe(true);
    expect(
      fallback.tests.include
        .filter(({ filter }) => filter === "--filter=@bb/app")
        .map(({ vitestShard }) => vitestShard),
    ).toEqual(Array.from({ length: 8 }, (_, i) => `${i + 1}/8`));
  },
  30000,
);
