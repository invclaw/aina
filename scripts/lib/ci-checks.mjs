import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, matchesGlob } from "node:path";
import { isBbBoxPath, isWorkspaceSource } from "./ci-paths.mjs";
import { affectedPluginForks } from "./ci-plugin-forks.mjs";

export const FORK_MAINTENANCE_PATTERNS = [
  "scripts/**",
  ".github/workflows/fork-*.yml",
  ".github/actions/**",
  "apps/desktop/**",
  "packages/bb-app/**",
  "packages/plugin-sdk/**",
  "**/package.json",
  "pnpm-*.yaml",
  "turbo.json",
];

export const LINUX_WORKSPACE_JOBS = new Set([
  "dependencies",
  "static-checks",
  "checks",
  "tests",
  "render-invariants",
  "mcp-gateway-conformance",
  "plugin-forks",
  "query-functions",
]);

export const REQUIRED_ACTIONS_JOBS = [
  "plan",
  "dependencies",
  "windows-foundation",
  "windows-app-smoke",
  "windows-desktop-smoke",
  "windows-tests",
  "static-checks",
  "checks",
  "tests",
  "render-invariants",
  "query-functions",
  "plugin-forks",
  "mcp-gateway-conformance",
  "package-smoke",
  "package-smoke-macos",
];

export function splitFilterArgs(raw) {
  if (!raw || !raw.trim()) return [];
  const args = [];
  const pattern = /'([^']*)'|"([^"]*)"|(\S+)/gu;
  for (const match of raw.matchAll(pattern)) {
    const token = match[1] ?? match[2] ?? match[3] ?? "";
    if (!token) continue;
    const eqQuote = /^(--filter=)'([^']*)'$/u.exec(token);
    if (eqQuote) {
      args.push(`${eqQuote[1]}${eqQuote[2]}`);
    } else {
      args.push(token);
    }
  }
  return args;
}

export function dedupeTestShards(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    const key = entry.filter.trim();
    const existing = grouped.get(key);
    if (existing) {
      existing.shards.push(entry.shard);
      existing.mobile = existing.mobile || Boolean(entry.mobile);
      continue;
    }
    grouped.set(key, {
      filter: key,
      shards: [entry.shard],
      mobile: Boolean(entry.mobile),
    });
  }
  return [...grouped.values()].map((item) => {
    const label =
      item.shards.length === 1
        ? item.shards[0]
        : `${item.shards[0].replace(/-\d+$/u, "")} (${item.shards.length} shards)`;
    return {
      label,
      filterArgs: splitFilterArgs(item.filter),
      mobile: item.mobile,
      includesDesktop: splitFilterArgs(item.filter).includes(
        "--filter=@bb/desktop",
      ),
      shards: item.shards,
    };
  });
}

export function touchesBbBox(changedFiles) {
  return changedFiles.some(isBbBoxPath);
}

export function touchesForkMaintenance(changedFiles) {
  return changedFiles.some((file) =>
    FORK_MAINTENANCE_PATTERNS.some((pattern) => matchesGlob(file, pattern)),
  );
}

export function loadShards(repoRoot) {
  return JSON.parse(
    readFileSync(join(repoRoot, "scripts/ci-test-shards.json"), "utf8"),
  );
}

function loadForkablePlugins(repoRoot) {
  const path = join(repoRoot, "scripts/forkable-plugins.json");
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")).plugins;
}

export function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function bash(script) {
  return { command: "bash", args: ["-euo", "pipefail", "-c", script] };
}

function node(args, env) {
  return { command: process.execPath, args, env };
}

function pnpm(args, env) {
  return { command: "pnpm", args, env };
}

function turbo(ctx, args, extra = []) {
  const actions =
    ctx.mode === "actions"
      ? [
          `--cache-dir=${ctx.turboCacheDir ?? ".turbo/cache"}`,
          "--summarize",
          "--output-logs=new-only",
        ]
      : [];
  const flags =
    ctx.mode === "actions"
      ? extra.filter((flag) => !flag.startsWith("--output-logs="))
      : extra;
  return pnpm(["exec", "turbo", "run", ...args, ...flags, ...actions]);
}

function concurrency(ctx, maximum = 4) {
  const requested = ctx.budget?.turboConcurrency;
  if (!Number.isSafeInteger(requested) || requested <= 0) return maximum;
  return Math.max(1, Math.min(maximum, requested));
}

function staticConcurrency(ctx) {
  const memory = ctx.budget?.memoryMaxBytes;
  if (Number.isFinite(memory) && memory < 8 * 1024 ** 3) return 1;
  if (Number.isFinite(memory) && memory < 12 * 1024 ** 3) {
    return concurrency(ctx, 2);
  }
  return concurrency(ctx);
}

function testShardEnv(ctx, shard, includeShard = false) {
  const env = {};
  if (shard.testFiles?.length || shard.vitestSelection) {
    env.BB_CI_TEST_SHARD = "";
  } else if (includeShard && shard.vitestShard) {
    env.BB_CI_TEST_SHARD = shard.vitestShard;
  }
  const server =
    /(?:^|\s)--filter[= ]@bb\/server(?:\s|$)/u.test(shard.filter) ||
    shard.shard === "integration";
  const app =
    ctx.mode === "local" &&
    /(?:^|\s)--filter[= ]@bb\/app(?:\s|$)/u.test(shard.filter);
  const memory = ctx.budget?.memoryMaxBytes;
  const serverWorkers =
    Number.isFinite(memory) && memory < 16 * 1024 ** 3 ? 2 : 4;
  const workerLimit = server
    ? serverWorkers
    : app
      ? Math.min(ctx.budget?.vitestWorkers ?? 2, 8)
      : 2;
  env.VITEST_MAX_WORKERS = String(
    Math.min(ctx.budget?.vitestWorkers ?? Infinity, workerLimit),
  );
  return env;
}

function testCommand(ctx, shard, includeShard) {
  const args = [
    "exec",
    "turbo",
    "run",
    "test",
    ...splitFilterArgs(shard.filter),
    ...(ctx.mode === "actions"
      ? [`--cache-dir=${ctx.turboCacheDir ?? ".turbo/cache"}`, "--summarize"]
      : []),
    ctx.mode === "actions"
      ? "--output-logs=new-only"
      : "--output-logs=errors-only",
    `--concurrency=${concurrency(ctx, ["packages-host", "packages-other"].includes(shard.shard) ? 2 : 4)}`,
    ...(shard.testFiles?.length ? ["--", ...shard.testFiles] : []),
  ];
  let serverTestScope;
  if (shard.filter === "--filter=@bb/server") {
    if (shard.testFiles?.length || shard.vitestSelection) {
      serverTestScope = "files";
    } else if (
      ctx.selection.skipServerHarness === true &&
      !ctx.selection.queryFunctions
    ) {
      args.push("--", "--project=!@bb/server:harness*");
      serverTestScope = "regular";
    } else {
      serverTestScope = "full";
    }
  }
  const env = testShardEnv(ctx, shard, includeShard);
  if (ctx.mode === "local" && ctx.selection.queryFunctions) {
    env.BB_QUERY_PLAN_EXECUTED = join(
      ctx.queryArtifactsDir ?? ".bb-ci/query-functions",
      "executed.jsonl",
    );
  }
  const includesDesktop = splitFilterArgs(shard.filter).includes(
    "--filter=@bb/desktop",
  );
  const useXvfb = includesDesktop && ctx.hasXvfb;
  const primary = shard.vitestSelection
    ? node(
        [
          "scripts/resolve-vitest-tests.mjs",
          "--dir",
          shard.vitestSelection.dir,
          "--owner",
          shard.vitestSelection.owner,
          "--base",
          shard.vitestSelection.baseSha,
          ...(shard.vitestSelection.directTests ?? []).flatMap((file) => [
            "--direct",
            file,
          ]),
          "--",
          ...(useXvfb
            ? ["xvfb-run", "-a", "pnpm", ...args]
            : ["pnpm", ...args]),
        ],
        env,
      )
    : useXvfb
      ? { command: "xvfb-run", args: ["-a", "pnpm", ...args], env }
      : pnpm(args, env);
  if (serverTestScope) return { ...primary, serverTestScope };
  if (!includesDesktop) return primary;
  const browserArgs = [
    "pnpm",
    "exec",
    "turbo",
    "run",
    "smoke:browser-address",
    "--filter=@bb/desktop",
    ...(ctx.mode === "actions"
      ? [`--cache-dir=${ctx.turboCacheDir ?? ".turbo/cache"}`, "--summarize"]
      : []),
    ctx.mode === "actions"
      ? "--output-logs=new-only"
      : "--output-logs=errors-only",
  ];
  const browser = {
    command: useXvfb ? "xvfb-run" : "pnpm",
    args: useXvfb ? ["-a", ...browserArgs] : browserArgs.slice(1),
    env,
  };
  return { sequence: [primary, browser] };
}

function boxCommand(ctx, script, build = true) {
  const commands = ["pnpm install --frozen-lockfile"];
  if (build)
    commands.push(
      "pnpm --dir platform exec playwright-core install chromium",
      "pnpm build",
    );
  commands.push(script);
  const command = bash(
    `if [[ -x /opt/node24/bin/node ]]; then export PATH=/opt/node24/bin:$PATH; fi
export BB_BOX_ENGINES=chromium GIT_CONFIG_COUNT=4 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$PWD/.." GIT_CONFIG_KEY_1=user.name GIT_CONFIG_VALUE_1='bb box CI' GIT_CONFIG_KEY_2=user.email GIT_CONFIG_VALUE_2=ci@bb-box.invalid GIT_CONFIG_KEY_3=init.defaultBranch GIT_CONFIG_VALUE_3=main\n${commands.join(" && ")}`,
  );
  return {
    cwd: join(ctx.repoRoot, "bb-box"),
    ...command,
  };
}

function maintenanceFixtures({ changedFiles, fullRun }) {
  const workspaceOnly =
    !fullRun &&
    changedFiles.length > 0 &&
    changedFiles.every(isWorkspaceSource);
  return [
    "scripts/upstream-review.test.mjs",
    "scripts/daily-security.test.mjs",
    "scripts/ci-status.test.mjs",
    ...(workspaceOnly ? [] : ["scripts/local-ci.test.mjs"]),
    "scripts/ci-stage.test.mjs",
    "scripts/local-release.test.mjs",
    "scripts/ci-checks.test.mjs",
    "scripts/ci-parity.test.mjs",
    "scripts/ci-queue.test.mjs",
    "scripts/ci-receipts.test.mjs",
    "scripts/ci-check-runner.test.mjs",
    "scripts/ci-docker.test.mjs",
    "scripts/resource-runtime.test.mjs",
    "scripts/check-i18n.test.mjs",
    "scripts/check-product-name.test.mjs",
    "scripts/ci-mappings.test.mjs",
  ];
}

function semanticCheck(entry) {
  return {
    tasks: entry.tasks ?? [],
    filters: entry.filters ?? [],
    scripts: entry.scripts ?? [],
  };
}

function definition(entry) {
  if (!entry.id || !entry.title || !entry.gate)
    throw new Error("CI check definitions require id, title and gate");
  if (entry.actions === undefined)
    throw new Error(`CI check ${entry.id} must declare actions or null`);
  return {
    platforms: ["linux"],
    profile: "verification",
    dependencyScope: "none",
    resumable: false,
    required: true,
    outputs: [],
    ...entry,
  };
}

export function buildCheckDefinitions({ repoRoot = process.cwd() } = {}) {
  const shards = loadShards(repoRoot);
  const definitions = [
    definition({
      id: "version-lockstep",
      title: "Check bb-app and desktop versions",
      gate: "Check bb-app and desktop versions",
      actions: {
        workflow: ".github/workflows/version-lockstep.yml",
        job: "check",
        step: "Check version lockstep",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node([".github/workflows/check-version-lockstep.mjs"]),
      semantic: semanticCheck({
        scripts: [".github/workflows/check-version-lockstep.mjs"],
      }),
    }),
    definition({
      id: "plugin-sdk-version",
      title: "Check plugin SDK version bump",
      gate: "Check plugin SDK version bump",
      actions: {
        workflow: ".github/workflows/version-lockstep.yml",
        job: "plugin-sdk",
        step: "Check plugin SDK version bump",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: (ctx) =>
        node([".github/workflows/check-plugin-sdk-version.mjs"], {
          GITHUB_BASE_REF: ctx.baseRef.replace(/^origin\//u, ""),
        }),
      semantic: semanticCheck({
        scripts: [".github/workflows/check-plugin-sdk-version.mjs"],
      }),
    }),
    definition({
      id: "safari",
      title: "Safari compatibility",
      gate: "safari",
      dependencyScope: "root",
      actions: {
        workflow: ".github/workflows/safari-compat.yml",
        job: "safari",
        step: "Safari compatibility",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: (ctx) =>
        turbo(
          ctx,
          ["lint:safari", "--filter=//"],
          ctx.mode === "actions" ? [] : ["--output-logs=errors-only"],
        ),
      semantic: semanticCheck({
        tasks: ["lint:safari"],
        filters: ["//"],
      }),
    }),
    definition({
      id: "bb-box-static",
      title: "bb box lint and typecheck",
      gate: "bb box",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/bb-box.yml",
        job: "check",
        matrix: "lint and typecheck",
        mode: "check",
      },
      when: (ctx) => ctx.fullRun || touchesBbBox(ctx.changedFiles),
      skipReason: () => "no bb-box inputs changed",
      reason: () => "bb-box inputs changed",
      resolve: (ctx) =>
        boxCommand(
          ctx,
          "pnpm format:check && pnpm lint && pnpm typecheck",
          false,
        ),
      semantic: semanticCheck({ scripts: ["bb-box static"] }),
    }),
    definition({
      id: "bb-box-platform",
      title: "bb box platform tests",
      gate: "bb box",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/bb-box.yml",
        job: "check",
        matrix: "platform tests",
        mode: "check",
      },
      when: (ctx) => ctx.fullRun || touchesBbBox(ctx.changedFiles),
      skipReason: () => "no bb-box inputs changed",
      reason: () => "bb-box inputs changed",
      resolve: (ctx) =>
        boxCommand(
          ctx,
          "pnpm --filter @bb-box/platform --filter @bb-box/app-kit --filter @bb-box/starter --filter @bb-box/ui test",
        ),
      semantic: semanticCheck({ scripts: ["bb-box platform"] }),
    }),
    definition({
      id: "bb-box-machines",
      title: "bb box Machines tests",
      gate: "bb box",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/bb-box.yml",
        job: "check",
        matrix: "Machines tests",
        mode: "check",
      },
      when: (ctx) => ctx.fullRun || touchesBbBox(ctx.changedFiles),
      skipReason: () => "no bb-box inputs changed",
      reason: () => "bb-box inputs changed",
      resolve: (ctx) =>
        boxCommand(
          ctx,
          "pnpm --filter @bb-box/machine-link --filter @bb-box/machine-daemon --filter @bb-box/machines test",
        ),
      semantic: semanticCheck({ scripts: ["bb-box machines"] }),
    }),
    definition({
      id: "bb-box-package",
      title: "bb box package check",
      gate: "bb box",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/bb-box.yml",
        job: "check",
        matrix: "package",
        mode: "check",
      },
      when: (ctx) => ctx.fullRun || touchesBbBox(ctx.changedFiles),
      skipReason: () => "no bb-box inputs changed",
      reason: () => "bb-box inputs changed",
      resolve: (ctx) => boxCommand(ctx, "node package/check.ts"),
      semantic: semanticCheck({ scripts: ["bb-box package"] }),
    }),
    definition({
      id: "source-nul",
      title: "Check source files for literal NUL bytes",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check source files for literal NUL bytes",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/check-source-nul.mjs"]),
      semantic: semanticCheck({ scripts: ["scripts/check-source-nul.mjs"] }),
    }),
    definition({
      id: "provider-ratchet",
      title: "Check provider-literal ratchet",
      gate: "Required PR checks",
      dependencyScope: "root",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check provider-literal ratchet",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: (ctx) =>
        node([
          "scripts/check-provider-literal-ratchet.mjs",
          "--base",
          ctx.baseRef,
        ]),
      semantic: semanticCheck({
        scripts: ["scripts/check-provider-literal-ratchet.mjs"],
      }),
    }),
    definition({
      id: "repo-rules",
      title: "Check repo rules",
      gate: "Required PR checks",
      dependencyScope: "root",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check repo rules",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: (ctx) =>
        node(["scripts/check-repo-rules.mjs", "--base", ctx.baseRef]),
      semantic: semanticCheck({ scripts: ["scripts/check-repo-rules.mjs"] }),
    }),
    definition({
      id: "i18n-guardrails",
      title: "Check i18n guardrails",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check i18n guardrails",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/check-i18n.mjs"]),
      semantic: semanticCheck({ scripts: ["scripts/check-i18n.mjs"] }),
    }),
    definition({
      id: "product-name",
      title: "Check product name",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check product name",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/check-product-name.mjs"]),
      semantic: semanticCheck({ scripts: ["scripts/check-product-name.mjs"] }),
    }),
    definition({
      id: "test-process-identity",
      title: "Check tests observe processes by handle",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check tests observe processes by handle",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/check-test-process-identity.mjs"]),
      semantic: semanticCheck({
        scripts: ["scripts/check-test-process-identity.mjs"],
      }),
    }),
    definition({
      id: "maintenance-fixtures",
      title: "Run standalone maintenance fixtures",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Test standalone maintenance fixtures",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: (ctx) => node(["--test", ...maintenanceFixtures(ctx)]),
      semantic: (ctx) => semanticCheck({ scripts: maintenanceFixtures(ctx) }),
    }),
    definition({
      id: "branch-ref-owner",
      title: "Check branch ref owner",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check branch ref owner",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/check-branch-ref-owner.mjs"]),
      semantic: semanticCheck({
        scripts: ["scripts/check-branch-ref-owner.mjs"],
      }),
    }),
    definition({
      id: "dependencies-frozen",
      title: "Validate frozen dependency installation",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "dependencies",
        step: "Validate frozen dependency installation",
        mode: "check",
      },
      when: (ctx) => ctx.depsChanged,
      local: false,
      localSkipReason:
        "Native diagnostics do not perform a clean frozen install",
      reason: () => "dependency inputs changed",
      resolve: () =>
        bash(
          "bash .github/actions/setup-workspace/install-dependencies.sh --ignore-scripts",
        ),
      semantic: semanticCheck({
        scripts: ["frozen workspace install"],
      }),
    }),
    definition({
      id: "dependencies-audit",
      title: "Audit dependency vulnerabilities",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "dependencies",
        step: "Audit dependency vulnerabilities",
        mode: "check",
      },
      when: (ctx) => ctx.depsChanged,
      skipReason: () => "dependency inputs unchanged",
      reason: () => "dependency inputs changed",
      resolve: (ctx) =>
        node([
          "scripts/check-dependencies-audit.mjs",
          ...(ctx.baseSha ? ["--base", ctx.baseSha] : []),
        ]),
      semantic: semanticCheck({
        scripts: ["scripts/check-dependencies-audit.mjs"],
      }),
    }),
    definition({
      id: "format",
      title: "Check formatting",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "static-checks",
        step: "Check formatting",
        mode: "check",
      },
      when: (ctx) => ctx.selection.staticNeeded,
      skipReason: () => "no formatting or static inputs selected",
      reason: () => "formatting is checked for selected changes",
      resolve: () => node(["scripts/check-format.mjs"]),
      semantic: semanticCheck({ scripts: ["scripts/check-format.mjs"] }),
    }),
    definition({
      id: "lightweight-lint",
      title: "Check standalone scripts and documentation",
      gate: "Required PR checks",
      dependencyScope: "root",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check standalone scripts and documentation",
        mode: "check",
      },
      when: (ctx) => Boolean(ctx.selection.lightweight),
      skipReason: () => "not a standalone script or documentation change",
      reason: () => "standalone scripts or documentation changed",
      resolve: (ctx) =>
        bash(
          [
            ...(ctx.selection.staticNeeded
              ? []
              : ["node scripts/check-format.mjs"]),
            "bash -n scripts/daily-security",
            "pnpm exec oxlint scripts/daily-security.test.mjs scripts/upstream-review{,.test}.mjs scripts/ci-status{,.test}.mjs scripts/local-ci{,.test}.mjs scripts/local-release{,.test}.mjs scripts/ci-checks{,.test}.mjs scripts/ci-parity{,.test}.mjs scripts/ci-queue{,.test}.mjs scripts/ci-receipts{,.test}.mjs scripts/ci-check-runner{,.test}.mjs scripts/ci-docker{,.test}.mjs scripts/ci-image.mjs scripts/check-i18n{,.test}.mjs scripts/check-ci-mappings.mjs scripts/lib/ci-paths.mjs scripts/ci-mappings.test.mjs",
          ].join(" && "),
        ),
      semantic: semanticCheck({ scripts: ["standalone scripts lint"] }),
    }),
    definition({
      id: "static",
      title: "Lint and typecheck",
      gate: "Required PR checks",
      dependencyScope: (ctx) =>
        ctx.selection.staticFilters === "--filter=//" ? "root" : "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "static-checks",
        step: "Lint and typecheck",
        mode: "check",
      },
      when: (ctx) => ctx.selection.staticNeeded,
      skipReason: () => "no affected static tasks",
      reason: (ctx) =>
        `affected static tasks: ${ctx.selection.staticFilters || "none"}`,
      resolve: (ctx) =>
        turbo(
          ctx,
          [
            "lint",
            "lint:type-aware",
            "typecheck",
            ...splitFilterArgs(ctx.selection.staticFilters),
          ],
          [
            "--output-logs=errors-only",
            `--concurrency=${staticConcurrency(ctx)}`,
          ],
        ),
      semantic: (ctx) =>
        semanticCheck({
          tasks: ["lint", "lint:type-aware", "typecheck"],
          filters: splitFilterArgs(ctx.selection.staticFilters),
        }),
    }),
    definition({
      id: "sdk-build",
      title: "Build plugin SDK and check its npm version",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "checks",
        step: "Check plugin SDK npm version guard",
        mode: "check",
      },
      when: (ctx) => ctx.selection.sdkBuild,
      skipReason: () => "plugin SDK build not affected",
      reason: () => "public plugin SDK inputs changed",
      prereqs: ["build"],
      resolve: (ctx) => {
        const build = turbo(
          ctx,
          ["build", "--filter=@get-bb/plugin-sdk"],
          ["--output-logs=errors-only", `--concurrency=${concurrency(ctx)}`],
        );
        const guard = bash(
          [
            "set +e",
            "node packages/plugin-sdk/scripts/check-npm-version-guard.mjs",
            "guard_exit=$?",
            "set -e",
            'if [[ "$guard_exit" -eq 2 ]]; then',
            '  echo "::warning::Skipping the plugin SDK npm version guard: the npm registry was unreachable."',
            "  exit 0",
            "fi",
            'exit "$guard_exit"',
          ].join("\n"),
        );
        return { sequence: [build, guard] };
      },
      semantic: semanticCheck({
        tasks: ["build"],
        filters: ["@get-bb/plugin-sdk"],
        scripts: ["packages/plugin-sdk/scripts/check-npm-version-guard.mjs"],
      }),
    }),
    definition({
      id: "build",
      title: "Build affected packages",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "checks",
        step: "Build",
        mode: "check",
      },
      when: (ctx) => ctx.selection.buildNeeded,
      skipReason: () => "no affected build tasks",
      reason: (ctx) =>
        `affected build tasks: ${ctx.selection.buildFilters || "none"}`,
      resolve: (ctx) =>
        turbo(
          ctx,
          ["build", ...splitFilterArgs(ctx.selection.buildFilters)],
          ["--output-logs=errors-only", `--concurrency=${concurrency(ctx)}`],
        ),
      semantic: (ctx) =>
        semanticCheck({
          tasks: ["build"],
          filters: splitFilterArgs(ctx.selection.buildFilters),
        }),
    }),
    definition({
      id: "bundle-budget",
      title: "Check app bundle budgets",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "checks",
        step: "Check app bundle budgets",
        mode: "check",
      },
      when: (ctx) => ctx.selection.appBuild,
      skipReason: () => "app build not affected",
      reason: () => "app build inputs changed",
      prereqs: ["build"],
      resolve: () => node(["apps/app/scripts/check-bundle-budget.mjs"]),
      semantic: semanticCheck({
        scripts: ["apps/app/scripts/check-bundle-budget.mjs"],
      }),
    }),
    definition({
      id: "query-functions",
      title: "Check query functions run in tests",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      resumable: false,
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "query-functions",
        step: "Check query functions in changed files",
        mode: "check",
      },
      when: (ctx) => ctx.selection.queryFunctions,
      skipReason: () => "no query function inputs changed",
      reason: () => "query function sources changed",
      prereqs: ["tests"],
      resolve: (ctx) => {
        const check = node([
          "scripts/check-pr-query-functions.mjs",
          "--base",
          ctx.baseSha,
          "--artifacts",
          ctx.queryArtifactsDir ??
            join(ctx.runnerTemp ?? "/tmp", "query-functions"),
        ]);
        if (ctx.mode !== "local") return check;
        const dir = ctx.queryArtifactsDir ?? ".bb-ci/query-functions";
        return {
          sequence: [
            bash(
              `mkdir -p ${shellQuote(dir)} && pnpm --filter @bb/db --silent list:query-functions > ${shellQuote(join(dir, "query-functions.json"))}`,
            ),
            check,
          ],
        };
      },
      semantic: semanticCheck({
        scripts: ["scripts/check-pr-query-functions.mjs"],
      }),
    }),
    definition({
      id: "plugin-forks",
      title: "Build and test forkable plugins",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      resumable: false,
      profile: (ctx) => {
        if (ctx.fullRun || !ctx.baseSha) return "package";
        const forkable = loadForkablePlugins(ctx.repoRoot);
        if (!forkable) return "package";
        return affectedPluginForks(ctx.repoRoot, ctx.baseSha, forkable)
          .length <= 4
          ? "verification"
          : "package";
      },
      localOnly: true,
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plugin-forks",
        matrix: "shard",
        mode: "check",
      },
      when: (ctx) => ctx.selection.forks,
      skipReason: () => "no forkable plugin inputs changed",
      reason: () => "plugin packages affected",
      resolve: (ctx) => {
        if (ctx.mode === "actions") {
          return node([
            "scripts/check-plugin-forks.mjs",
            `--changed-from=${ctx.baseSha ?? ""}`,
            `--shard=${ctx.shard}/2`,
            "--concurrency=8",
          ]);
        }
        return node([
          "scripts/check-plugin-forks.mjs",
          ...(ctx.fullRun ? [] : [`--changed-from=${ctx.baseSha}`]),
          `--concurrency=${concurrency(ctx, 4)}`,
        ]);
      },
      semantic: semanticCheck({
        scripts: ["scripts/check-plugin-forks.mjs"],
      }),
    }),
    definition({
      id: "mcp-gateway",
      title: "MCP gateway conformance",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      resumable: true,
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "mcp-gateway-conformance",
        step: "Run server and client conformance",
        mode: "check",
      },
      when: (ctx) => ctx.selection.mcpGateway,
      skipReason: () => "MCP gateway inputs unchanged",
      reason: () => "server or MCP gateway inputs changed",
      resolve: () =>
        pnpm(["--filter", "bb-plugin-bb--mcp-gateway", "conformance"]),
      semantic: semanticCheck({
        scripts: ["bb-plugin-bb--mcp-gateway conformance"],
      }),
    }),
    definition({
      id: "render-invariants",
      title: "Check render invariants",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "render-invariants",
        step: "Check render invariants",
        mode: "check",
      },
      when: (ctx) => ctx.selection.renderInvariants,
      skipReason: () => "rendered client inputs unchanged",
      reason: () => "rendered client inputs changed",
      resolve: (ctx) => ({
        sequence: [
          pnpm([
            "--filter",
            "@bb/render-invariants",
            "exec",
            "playwright-core",
            "install",
            "--only-shell",
            "chromium",
          ]),
          {
            ...turbo(
              ctx,
              ["test:render-invariants", "--filter=@bb/render-invariants"],
              [
                "--output-logs=errors-only",
                `--concurrency=${concurrency(ctx)}`,
              ],
            ),
            env: { VITEST_MAX_WORKERS: "1" },
          },
        ],
      }),
      semantic: semanticCheck({
        tasks: ["test:render-invariants"],
        filters: ["@bb/render-invariants"],
      }),
    }),
    definition({
      id: "package-smoke",
      title: "Package and smoke Linux artifacts",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      resumable: false,
      profile: "package",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "package-smoke",
        step: "Package Linux artifacts and smoke bb-app tarball",
        mode: "check",
      },
      when: (ctx) => ctx.selection.packaging,
      skipReason: () => "packaging inputs unchanged",
      reason: () => "packaging inputs changed",
      resolve: (ctx) => {
        const pack = turbo(
          ctx,
          ["bb-app#smoke:tarball", "@bb/desktop#desktop:build:linux"],
          [
            "--output-logs=errors-only",
            "--concurrency=1",
            "--continue=dependencies-successful",
          ],
        );
        const lifecycle = {
          command: "xvfb-run",
          args: [
            "-a",
            "pnpm",
            "exec",
            "turbo",
            "run",
            "smoke:appimage-lifecycle",
            "--filter=@bb/desktop",
            "--force",
            ...(ctx.mode === "actions"
              ? [`--cache-dir=${ctx.turboCacheDir ?? ".turbo/cache"}`]
              : []),
            "--output-logs=errors-only",
          ],
        };
        return {
          sequence:
            ctx.mode === "local" &&
            (ctx.executionMode === "docker" || !ctx.hasXvfb)
              ? [pack]
              : [pack, lifecycle],
        };
      },
      semantic: semanticCheck({
        tasks: [
          "bb-app#smoke:tarball",
          "@bb/desktop#desktop:build:linux",
          "smoke:appimage-lifecycle",
        ],
      }),
    }),
    definition({
      id: "fork-maintenance",
      title: "Check fork maintenance",
      gate: "Check fork maintenance",
      dependencyScope: "workspace",
      resumable: true,
      profile: "package",
      nativeOnly: true,
      nativeOnlyReason:
        "fork maintenance exercises the host systemd resource scope and cannot run in the Docker verification image",
      actions: {
        workflow: ".github/workflows/fork-maintenance.yml",
        job: "maintenance",
        step: "Test fork maintenance",
        mode: "check",
      },
      when: (ctx) => ctx.fullRun || touchesForkMaintenance(ctx.changedFiles),
      skipReason: () => "fork maintenance inputs unchanged",
      reason: () => "fork maintenance inputs changed",
      resolve: () =>
        node([
          "--test",
          "scripts/resource-profile.test.mjs",
          "scripts/fork-maintenance.test.mjs",
          "scripts/fork-flow.test.mjs",
          "scripts/daily-security.test.mjs",
          "scripts/fork-release/enhanced/launch.test.mjs",
          "scripts/fork-release/windows-desktop.test.mjs",
        ]),
      semantic: semanticCheck({
        scripts: ["fork maintenance fixtures"],
      }),
    }),
    definition({
      id: "actions-cache-usage",
      title: "Check Actions cache usage",
      gate: "Required PR checks",
      dependencyScope: "workspace",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "checks",
        step: "Check Actions cache usage",
        mode: "check",
      },
      when: (ctx) => ctx.selection.buildNeeded,
      local: false,
      localSkipReason: "GitHub Actions cache API is unavailable locally",
      reason: () => "Actions cache headroom is reported remotely",
      platforms: ["linux"],
      actionsOnly: true,
      resolve: () => node(["scripts/check-actions-cache-usage.mjs"]),
      semantic: semanticCheck({
        scripts: ["scripts/check-actions-cache-usage.mjs"],
      }),
    }),
    definition({
      id: "provider-model-listing",
      title: "Provider model listing",
      gate: "Provider Model Listing",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "provider-model-listing",
        step: "Provider model listing",
        mode: "check",
      },
      when: () => false,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["linux"],
      localSkipReason:
        "requires the live provider credential and requires manual workflow dispatch",
      reason: () => "opt-in live provider probe",
      semantic: semanticCheck({ scripts: ["provider model listing"] }),
    }),
    definition({
      id: "node-compat-smoke",
      title: "Node compatibility smoke",
      gate: "Node Compatibility Smoke",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "node-compat-smoke",
        step: "Check Node compatibility",
        mode: "check",
      },
      when: (ctx) => Boolean(ctx.fullRun),
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["linux", "macos"],
      localSkipReason:
        "Node compatibility matrix runs on GitHub-hosted Linux and macOS runners",
      reason: () => "full run requested",
      semantic: semanticCheck({ scripts: ["node compatibility smoke"] }),
    }),
    definition({
      id: "windows-foundation",
      title: "Windows host packages",
      gate: "Windows host packages (Node 22.x)",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "windows-foundation",
        step: "Lint and test foundation packages",
        mode: "check",
      },
      when: (ctx) => ctx.selection.foundation,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["win32"],
      localSkipReason: "Windows native tests cannot run on a Linux host",
      reason: () => "Windows host inputs changed",
      semantic: semanticCheck({ scripts: ["windows foundation"] }),
    }),
    definition({
      id: "windows-app-smoke",
      title: "Windows app smoke",
      gate: "Windows app smoke (Node 22.x)",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "windows-app-smoke",
        step: "Build bb-app and smoke its workspace and tarball",
        mode: "check",
      },
      when: (ctx) => ctx.selection.windowsPackaging,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["win32"],
      localSkipReason: "Windows packaging cannot run on a Linux host",
      reason: () => "Windows packaging inputs changed",
      semantic: semanticCheck({ scripts: ["windows app smoke"] }),
    }),
    definition({
      id: "windows-desktop-smoke",
      title: "Windows desktop smoke",
      gate: "Windows desktop smoke (Node 22.x)",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "windows-desktop-smoke",
        step: "Smoke Windows desktop package",
        mode: "check",
      },
      when: (ctx) => ctx.selection.windowsPackaging,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["win32"],
      localSkipReason: "Windows desktop packaging cannot run on a Linux host",
      reason: () => "Windows packaging inputs changed",
      semantic: semanticCheck({ scripts: ["windows desktop smoke"] }),
    }),
    definition({
      id: "windows-tests",
      title: "Windows tests",
      gate: "Windows tests",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "windows-tests",
        step: "Test",
        mode: "check",
      },
      when: (ctx) => (ctx.selection["windows-tests"]?.include?.length ?? 0) > 0,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["win32"],
      localSkipReason: "Windows native tests cannot run on a Linux host",
      reason: () => "Windows test inputs changed",
      semantic: semanticCheck({ scripts: ["windows tests"] }),
    }),
    definition({
      id: "package-smoke-macos",
      title: "Package Smoke (macos-15, Node 22.x)",
      gate: "Package Smoke (macos-15, Node 22.x)",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "package-smoke-macos",
        step: "Smoke bb-app tarball",
        mode: "check",
      },
      when: (ctx) => ctx.selection.packagingMacos,
      local: false,
      actionsOnly: true,
      workflowOnly: true,
      platforms: ["darwin"],
      localSkipReason: "macOS DMG / package smoke cannot run on a Linux host",
      reason: () => "macOS packaging inputs changed",
      semantic: semanticCheck({ scripts: ["macos package smoke"] }),
    }),
    definition({
      id: "ci-parity",
      title: "Check Local CI and Actions parity",
      gate: "Required PR checks",
      actions: {
        workflow: ".github/workflows/ci.yml",
        job: "plan",
        step: "Check Local CI and Actions parity",
        mode: "check",
      },
      when: () => true,
      reason: () => "required on every change",
      resolve: () => node(["scripts/ci-parity.mjs", "--verify"]),
      semantic: semanticCheck({ scripts: ["scripts/ci-parity.mjs"] }),
    }),
  ];

  for (const shard of shards.tests) {
    definitions.push(
      definition({
        id: `test:${shard.shard}`,
        title: `Tests (${shard.shard})`,
        gate: "Required PR checks",
        dependencyScope: "workspace",
        group: "tests",
        shard,
        actions: {
          workflow: ".github/workflows/ci.yml",
          job: "tests",
          matrix: "shard",
          mode: "check",
        },
        when: (ctx) =>
          ctx.selection.tests?.include?.some(
            (entry) => entry.shard === shard.shard,
          ) ?? false,
        skipReason: () => "test shard not selected",
        reason: () => `selected test shard ${shard.shard}`,
        resolve: (ctx) =>
          testCommand(
            ctx,
            {
              ...shard,
              ...ctx.selection.tests?.include?.find(
                (entry) => entry.shard === shard.shard,
              ),
            },
            ctx.mode === "actions",
          ),
        semantic: (ctx) =>
          semanticCheck({
            tasks: ["test"],
            filters: splitFilterArgs(
              ctx.selection.tests?.include?.find(
                (entry) => entry.shard === shard.shard,
              )?.filter ?? shard.filter,
            ),
          }),
      }),
    );
  }

  for (const shard of [1, 2]) {
    definitions.push(
      definition({
        id: `plugin-forks:${shard}`,
        title: `Plugin fork check (${shard}/2)`,
        gate: "Required PR checks",
        dependencyScope: "workspace",
        resumable: true,
        profile: "package",
        parent: "plugin-forks",
        actions: {
          workflow: ".github/workflows/ci.yml",
          job: "plugin-forks",
          matrix: "shard",
          mode: "check",
        },
        when: (ctx) => ctx.mode === "actions" && ctx.selection.forks,
        local: false,
        reason: () => "plugin packages affected",
        resolve: (ctx) =>
          node([
            "scripts/check-plugin-forks.mjs",
            `--changed-from=${ctx.baseSha ?? ""}`,
            `--shard=${shard}/2`,
            "--concurrency=8",
          ]),
        semantic: semanticCheck({
          scripts: ["scripts/check-plugin-forks.mjs"],
        }),
      }),
    );
  }

  return definitions;
}

export function orderChecks(checks) {
  const byId = new Map(checks.map((check) => [check.id, check]));
  const testIds = checks
    .filter((check) => check.group === "tests")
    .map((check) => check.id);
  const dependencies = (check) =>
    (check.prereqs ?? []).flatMap((prereq) =>
      prereq === "tests" ? testIds : byId.has(prereq) ? [prereq] : [],
    );
  const ordered = [];
  const visited = new Set();
  const visit = (check) => {
    if (visited.has(check.id)) return;
    visited.add(check.id);
    for (const id of dependencies(check)) visit(byId.get(id));
    ordered.push(check);
  };
  for (const check of checks) visit(check);
  return ordered;
}

export function localTestChecks(ctx, definitions) {
  const shards = definitions.filter(
    (entry) => entry.group === "tests" && entry.when(ctx),
  );
  const groups = dedupeTestShards(
    shards.map((entry) => ({
      shard: entry.shard.shard,
      filter:
        ctx.selection.tests.include.find(
          (item) => item.shard === entry.shard.shard,
        )?.filter ?? entry.shard.filter,
      mobile:
        ctx.selection.tests.include.find(
          (item) => item.shard === entry.shard.shard,
        )?.mobile ?? false,
    })),
  );
  return groups.map((group) => ({
    id: `test:${group.label}`,
    title: `Tests (${group.label})`,
    when: () => true,
    gate: "Required PR checks",
    group: "tests",
    localGrouped: true,
    dependencyScope: "workspace",
    profile: "verification",
    required: true,
    resumable: false,
    outputs: [],
    platforms: ["linux"],
    actions: {
      workflow: ".github/workflows/ci.yml",
      job: "tests",
      matrix: "shard",
    },
    coverage: group.shards,
    reason: () => `selected test shards ${group.shards.join(", ")}`,
    resolve: (innerCtx) => {
      const entry = innerCtx.selection.tests.include.find(
        (item) => item.shard === group.shards[0],
      );
      const shard = {
        shard: group.label,
        testFiles: entry?.testFiles,
        vitestSelection: entry?.vitestSelection,
        filter: group.filterArgs.join(" "),
        mobile: group.mobile,
      };
      return testCommand(innerCtx, shard, false);
    },
    semantic: semanticCheck({
      tasks: ["test"],
      filters: group.filterArgs,
    }),
  }));
}

function checkKey(check) {
  return check.parent ?? check.id;
}

export function selectCiChecks({
  repoRoot = process.cwd(),
  selection,
  changedFiles = [],
  baseRef = "origin/main",
  baseSha,
  depsChanged = false,
  hasXvfb = false,
  queryArtifactsDir,
  budget = {},
  mode = "local",
  executionMode = "native",
  actionJob,
  shard,
  force = false,
  fullRun = false,
  definitions = buildCheckDefinitions({ repoRoot }),
} = {}) {
  if (!selection || typeof selection !== "object")
    throw new Error("CI selection is required");
  const ctx = {
    repoRoot,
    selection,
    changedFiles,
    baseRef,
    baseSha,
    depsChanged,
    hasXvfb,
    queryArtifactsDir,
    runnerTemp: process.env.RUNNER_TEMP,
    budget,
    mode,
    executionMode,
    fullRun,
    turboCacheDir: process.env.TURBO_CACHE_DIR,
  };
  const selected = [];
  const skipped = [];
  const unverified = [];
  const all = [...definitions];
  if (mode === "local") all.push(...localTestChecks(ctx, definitions));

  for (const check of all) {
    if (mode === "actions" && check.localOnly) continue;
    if (check.workflowOnly) {
      if (mode === "local" && check.when(ctx)) {
        unverified.push({
          id: check.id,
          title: check.title,
          reason: check.localSkipReason,
        });
      }
      continue;
    }
    if (mode === "local" && check.group === "tests" && !check.localGrouped)
      continue;
    if (
      mode === "local" &&
      check.nativeOnly &&
      executionMode === "docker" &&
      check.when(ctx)
    ) {
      unverified.push({
        id: check.id,
        title: check.title,
        reason: check.nativeOnlyReason,
      });
      continue;
    }
    if (mode === "actions" && actionJob && check.actions?.job !== actionJob)
      continue;
    if (mode === "actions" && shard !== undefined) {
      const actualShard = check.shard?.shard ?? check.shard;
      const matches =
        check.actions?.matrix === "shard" &&
        String(actualShard) === String(shard);
      if (!matches) continue;
    }
    if (mode === "local" && check.actionsOnly) {
      if (
        (force && (!actionJob || check.actions?.job === actionJob)) ||
        check.when(ctx)
      ) {
        unverified.push({
          id: check.id,
          title: check.title,
          reason: check.localSkipReason,
        });
      }
      continue;
    }
    if (mode === "local" && check.local === false) {
      if (
        check.when(ctx) &&
        !(check.id === "dependencies-frozen" && executionMode === "docker")
      ) {
        unverified.push({
          id: check.id,
          title: check.title,
          reason: check.localSkipReason,
        });
      }
      continue;
    }
    if (
      (force && (!actionJob || check.actions?.job === actionJob)) ||
      check.when(ctx)
    ) {
      if (
        check.id === "package-smoke" &&
        mode === "local" &&
        (executionMode === "docker" || !hasXvfb)
      ) {
        unverified.push({
          id: "appimage-lifecycle",
          title: "AppImage mount lifecycle",
          reason: "Requires a native Linux host with FUSE and xvfb-run",
        });
      }
      const resolved = check.resolve(ctx);
      const commands = resolved.sequence ?? [resolved];
      const profile =
        typeof check.profile === "function"
          ? check.profile(ctx)
          : check.profile;
      const dependencyScope =
        typeof check.dependencyScope === "function"
          ? check.dependencyScope(ctx)
          : check.dependencyScope;
      selected.push({
        ...check,
        dependencyScope,
        profile,
        nativeIsolation: Boolean(
          dependencyScope !== "none" || profile === "package",
        ),
        semantic:
          typeof check.semantic === "function"
            ? check.semantic(ctx)
            : check.semantic,
        reason: check.reason(ctx),
        ...(resolved.serverTestScope
          ? { serverTestScope: resolved.serverTestScope }
          : {}),
        commands: commands.map((command) => ({
          command: command.command,
          args: command.args ?? [],
          cwd: command.cwd ?? check.cwd,
          env: command.env ?? resolved.env ?? check.env,
        })),
        env: resolved.env ?? check.env,
      });
    } else if (check.skipReason && check.group !== "tests") {
      skipped.push({
        id: check.id,
        title: check.title,
        gate: check.gate,
        reason: check.skipReason(ctx),
      });
    }
  }

  const seen = new Set();
  const unique = [];
  for (const check of selected) {
    const key = mode === "local" ? checkKey(check) : check.id;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(check);
  }

  return {
    checks: mode === "local" ? orderChecks(unique) : unique,
    skipped,
    unverified,
    context: ctx,
  };
}

export function detectUnverifiedPlatforms({ plan, changedFiles, hasXvfb }) {
  const gaps = [];
  if (
    (plan["windows-tests"]?.include?.length ?? 0) > 0 ||
    plan.windowsPackaging
  ) {
    gaps.push(
      "Windows native tests / desktop packaging cannot run on a Linux host",
    );
  }
  if (
    plan.packagingMacos ||
    changedFiles.some((file) =>
      /^(?:apps\/desktop\/|scripts\/fork-release\/macos-|\.github\/workflows\/macos-desktop\.yml$)/u.test(
        file,
      ),
    )
  ) {
    gaps.push(
      "macOS DMG / package smoke cannot run on a Linux host (deferred to release/full macOS runner)",
    );
  }
  if (
    plan.packaging &&
    changedFiles.some((file) => file.startsWith("apps/desktop/")) &&
    !hasXvfb
  ) {
    gaps.push("Linux desktop AppImage lifecycle smoke skipped (no xvfb-run)");
  }
  return gaps;
}
