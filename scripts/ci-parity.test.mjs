import assert from "node:assert/strict";
import { executeChecks } from "./lib/ci-execute.mjs";
import {
  localCandidate,
  judgeLocal,
  judgeCandidate,
  unverifiedShadow,
} from "./lib/ci-shadow.mjs";
import { parseCliArgs } from "./local-ci.mjs";
import test from "node:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyParity } from "./ci-parity.mjs";
import { REQUIRED_ACTIONS_JOBS } from "./lib/ci-checks.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const definition = {
  id: "alpha",
  title: "Alpha check",
  gate: "Required PR checks",
  actions: {
    workflow: ".github/workflows/ci.yml",
    job: "checks",
    step: "Run alpha",
    mode: "check",
  },
  commands: [{ command: "node", args: ["scripts/alpha.mjs"] }],
  outputs: [],
  profile: "verification",
  dependencyScope: "none",
};

function workflow({
  invocation = "--check alpha",
  needs = REQUIRED_ACTIONS_JOBS,
} = {}) {
  return [
    "name: CI",
    "jobs:",
    "  checks:",
    "    runs-on: ubuntu-24.04",
    "    steps:",
    `      - run: node scripts/ci-check-runner.mjs ${invocation}`,
    ...REQUIRED_ACTIONS_JOBS.filter((job) => job !== "checks").map(
      (job) => `  ${job}:\n    runs-on: ubuntu-24.04`,
    ),
    "  required:",
    "    name: Required PR checks",
    "    needs:",
    ...needs.map((job) => `      ${job},`),
    "    runs-on: ubuntu-24.04",
    "",
  ].join("\n");
}

function fixture(contents) {
  const root = mkdtempSync(join(tmpdir(), "ci-parity-"));
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/ci.yml"), contents);
  writeFileSync(
    join(root, "scripts/ci-check-runner.mjs"),
    "// fixture runner marker\n",
  );
  return {
    root,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function verify(root, definitions = [definition]) {
  return verifyParity({ repoRoot: root, definitions });
}

await test("the checked-in workflows run every shared check through ci-check-runner", () => {
  const result = verifyParity({ repoRoot });
  assert.deepEqual(result.errors, []);
});

await test("changing only the runner labels leaves workspace checks unchanged", () => {
  const name = ".github/workflows/ci.yml";
  const text = readFileSync(join(repoRoot, name), "utf8");
  const target = /(^  static-checks:\n(?:    .*\n)*?    runs-on: ).+$/mu;
  assert.match(text, target);
  for (const label of [
    "ubuntu-24.04",
    "linux-large",
    "[self-hosted, linux, x64]",
  ]) {
    const edited = text.replace(target, `$1${label}`);
    const workflowText = new Map([[name, edited]]);
    assert.deepEqual(verifyParity({ repoRoot, workflowText }).errors, []);
  }
});

await test("changing scope, environment or a gate fails parity even with runner calls intact", () => {
  for (const [workflow, from, to] of [
    ["ci", 'PRIMARY_NODE_VERSION: "22.22.0"', 'PRIMARY_NODE_VERSION: "20.x"'],
    [
      "ci",
      "fromJSON(needs.plan.outputs.selection).staticNeeded }}",
      "false }}",
    ],
    ["ci", "--check static\n", "--check static --container\n"],
    ["ci", 'PNPM_VERSION: "12.26.0"', 'PNPM_VERSION: "11.0.0"'],
    [
      "ci",
      "uses: ./.github/actions/setup-workspace-tools\n        with:\n          node-version:",
      "uses: ./.github/actions/something-else\n        with:\n          node-version:",
    ],
    [
      "ci",
      "--check actions-cache-usage --force",
      "--check actions-cache-usage --force --list",
    ],
    ["ci", "run: node scripts/required-checks.mjs", "run: true"],
    ["fork-maintenance", '"scripts/**"', '"scripts/other/**"'],
    ["bb-box", "check: machines", "check: static"],
  ]) {
    const name = `.github/workflows/${workflow}.yml`;
    const text = readFileSync(join(repoRoot, name), "utf8");
    assert.ok(text.includes(from), from);
    const workflowText = new Map([[name, text.replace(from, to)]]);
    assert.equal(verifyParity({ repoRoot, workflowText }).ok, false, from);
  }
});

await test("a workflow that omits a logical check fails parity", () => {
  const f = fixture(workflow({ invocation: "--check other" }));
  try {
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /alpha.*does not run/u.test(error)),
      result.errors.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

await test("an inline command cannot replace the shared definition", () => {
  const f = fixture(
    workflow({ invocation: "" }).replace(
      "run: node scripts/ci-check-runner.mjs ",
      "run: node scripts/alpha.mjs",
    ),
  );
  try {
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /alpha.*does not run/u.test(error)),
    );
  } finally {
    f.cleanup();
  }
});

await test("an unknown check invocation fails parity", () => {
  const f = fixture(workflow({ invocation: "--check beta" }));
  try {
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /unknown check beta/u.test(error)),
      result.errors.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

await test("removing a job from the required aggregation weakens the gate and fails", () => {
  const f = fixture(
    workflow({
      needs: REQUIRED_ACTIONS_JOBS.filter((job) => job !== "checks"),
    }),
  );
  try {
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /no longer aggregates checks/u.test(error)),
      result.errors.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

await test("a check invoked from the wrong job fails parity", () => {
  const f = fixture(
    workflow().replace(
      "  checks:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: node scripts/ci-check-runner.mjs --check alpha",
      "  checks:\n    runs-on: ubuntu-24.04\n  other:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: node scripts/ci-check-runner.mjs --check alpha",
    ),
  );
  try {
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /job checks does not run/u.test(error)),
      result.errors.join("\n"),
    );
  } finally {
    f.cleanup();
  }
});

await test("a runner failure cannot be hidden with || true or continue-on-error", () => {
  const bypass = fixture(workflow({ invocation: "--check alpha || true" }));
  try {
    const result = verify(bypass.root);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /\|\| true/u.test(error)));
  } finally {
    bypass.cleanup();
  }
  const ignored = fixture(
    workflow().replace(
      "      - run: node scripts/ci-check-runner.mjs --check alpha",
      "      - continue-on-error: true\n        run: node scripts/ci-check-runner.mjs --check alpha",
    ),
  );
  try {
    const result = verify(ignored.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /ignores runner failure/u.test(error)),
    );
  } finally {
    ignored.cleanup();
  }
});

await test("a missing workflow file fails parity instead of silently skipping a check", () => {
  const f = fixture(workflow());
  try {
    writeFileSync(join(f.root, ".github/workflows/ci.yml"), "");
    rmSync(join(f.root, ".github/workflows/ci.yml"));
    const result = verify(f.root);
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /workflow .* is missing/u.test(error)),
    );
  } finally {
    f.cleanup();
  }
});

const context = {
  headSha: "a".repeat(40),
  treeSha: "b".repeat(40),
  baseSha: "c".repeat(40),
  executionMode: "docker",
  dirty: false,
};
const options = { queueEnabled: true, stage: "fast", purpose: "daily" };
function plan({
  opts = {},
  checks = [definition],
  skipped = [],
  unverified = [],
  platforms = [],
} = {}) {
  return localCandidate(
    context,
    { ...options, ...opts },
    { checks, skipped, unverified },
    platforms,
  );
}
const runPlan = (
  candidate,
  checks = [definition],
  execute = async () => ({ status: "passed" }),
) => executeChecks({ checks, ctx: context, candidate, execute });

await test("only the live candidate can claim coverage, including across concurrent submissions", async () => {
  const candidate = plan();
  const gate = Promise.withResolvers();
  const pending = runPlan(candidate, [definition], () => gate.promise);
  const success = await runPlan(candidate);
  assert.equal(judgeLocal(candidate, success).verdict, "passed");
  assert.equal(judgeLocal(candidate, pending).verdict, "unverified");
  gate.resolve({ status: "failed", exitCode: 1 });
  assert.equal(judgeLocal(candidate, await pending).verdict, "failed");
  for (const change of [
    { baseSha: "f".repeat(40) },
    { treeSha: "f".repeat(40) },
    { headSha: "f".repeat(40) },
    { commitSha: "f".repeat(40) },
    { policyVersion: "later" },
    { targets: ["win32"] },
    {
      event: "merge_group",
      commitSha: "d".repeat(40),
      treeSha: "e".repeat(40),
    },
    { required: ["beta"] },
  ])
    assert.equal(
      judgeLocal({ ...candidate, ...change }, success).verdict,
      "unverified",
    );
  for (const source of ["comment", "local", "workflow_dispatch"])
    assert.equal(
      judgeLocal(candidate, { ...structuredClone(success), source, candidate })
        .verdict,
      "unverified",
    );
  const old = unverifiedShadow({ headSha: context.headSha }, "missing plan");
  assert.equal(old.checks, null);
  assert.equal(old.platformGaps, null);
});

await test("missing tasks, upstream failures, diagnostic selections and unexplained skips block shadow coverage", async () => {
  for (const opts of [
    { only: ["alpha"] },
    { queueEnabled: false },
    { skipDirtyCheck: true },
  ]) {
    const candidate = plan({ opts });
    assert.equal(
      judgeLocal(candidate, await runPlan(candidate)).verdict,
      "unverified",
    );
  }
  const native = localCandidate(
    { ...context, executionMode: "native" },
    options,
    { checks: [definition], skipped: [], unverified: [] },
    [],
  );
  assert.equal(judgeLocal(native, await runPlan(native)).verdict, "unverified");
  const candidate = plan();
  assert.equal(
    judgeLocal(candidate, await runPlan(candidate, [])).verdict,
    "unverified",
  );
  const empty = plan({ checks: [] });
  assert.equal(
    judgeLocal(empty, await runPlan(empty, [])).verdict,
    "unverified",
  );
  for (const status of ["skipped", "cancelled", "neutral"]) {
    const run = await runPlan(candidate, [definition], async () => ({
      status,
    }));
    assert.equal(judgeLocal(candidate, run).verdict, "unverified");
  }
  const checks = [
    definition,
    { ...definition, id: "beta", prereqs: ["alpha"] },
  ];
  const both = plan({ checks });
  const failed = await runPlan(both, checks, async () => ({
    status: "failed",
    exitCode: 1,
  }));
  assert.deepEqual(
    judgeLocal(both, failed).checks.map((item) => item.state),
    ["failed", "unverified"],
  );
});

await test("policy exclusions and operational warnings cannot conceal native gaps", async () => {
  const skipped = [{ id: "other", reason: "no relevant inputs" }];
  const unverified = [{ id: "actions-cache-usage", reason: "API unavailable" }];
  const candidate = plan({ skipped, unverified });
  const summary = judgeLocal(candidate, await runPlan(candidate));
  assert.equal(summary.verdict, "passed");
  assert.equal(summary.warnings[0].reason, "API unavailable");
  assert.deepEqual(
    summary.checks.map((item) => item.state),
    ["executed-pass", "unverified", "not-required-by-policy"],
  );
  const gaps = plan({
    skipped,
    unverified: [
      ...unverified,
      { id: "fork-maintenance", reason: "native only" },
    ],
    platforms: ["Windows unavailable"],
  });
  const incomplete = judgeLocal(gaps, await runPlan(gaps));
  assert.equal(incomplete.verdict, "unverified");
  assert.deepEqual(incomplete.platformGaps, [
    "Windows unavailable",
    "native only",
  ]);
  const windows = plan({ platforms: ["Windows unavailable"] });
  assert.equal(
    judgeLocal(windows, await runPlan(windows)).verdict,
    "unverified",
  );
});

await test("a cache query failure warns without changing the failed execution", async () => {
  const checks = [definition, { ...definition, id: "actions-cache-usage" }];
  const candidate = plan({ checks });
  const execution = await runPlan(candidate, checks, async ({ id }) => ({
    status: id === "alpha" ? "passed" : "failed",
  }));
  assert.equal(execution.failed, true);
  const shadow = judgeLocal(candidate, execution);
  assert.equal(shadow.verdict, "passed");
  assert.equal(shadow.warnings[0].id, "actions-cache-usage");
});

const forkCheck = {
  ...definition,
  id: "fork-maintenance",
  title: "Check fork maintenance",
  gate: "Check fork maintenance",
  resumable: true,
};
const packageCheck = {
  ...definition,
  id: "package-smoke",
  title: "Package and smoke Linux artifacts",
  gate: "Required PR checks",
  resumable: false,
};

function makeDockerReport({
  checks = [definition],
  skipped = [],
  unverified = [
    { id: "fork-maintenance", reason: "native only" },
    { id: "actions-cache-usage", reason: "API unavailable" },
  ],
  platforms = [],
  forced = false,
  execute = async () => ({ status: "passed" }),
  opts = {},
} = {}) {
  const candidate = localCandidate(
    context,
    { ...options, ...opts },
    { checks, skipped, unverified },
    platforms,
  );
  candidate.forced = forced;
  return executeChecks({
    checks,
    ctx: context,
    candidate,
    execute,
  }).then((execution) => ({
    schemaVersion: 2,
    ok: !execution.failed,
    outcome: execution.failed ? "failed" : "incomplete",
    headSha: context.headSha,
    treeSha: context.treeSha,
    baseSha: context.baseSha,
    dirty: false,
    stage: candidate.stage,
    forced,
    platform: "linux",
    environment: { mode: "docker", diagnostics: false },
    results: execution.results,
    coverage: {
      passed: execution.results
        .filter((entry) => entry.status === "passed")
        .map((entry) => entry.id),
      skipped: skipped.map((entry) => entry.id),
      unverified,
    },
    shadow: judgeLocal(candidate, execution),
  }));
}

function makeNativeReport({
  checks = [forkCheck],
  ctxOverrides = {},
  optsOverrides = {},
  execute = async () => ({ status: "passed" }),
  forced = false,
  diagnostics = false,
  supplement = true,
  platform = "linux",
  dirty = false,
  policyVersion,
  resultOverride,
  shadowOverride,
} = {}) {
  const nativeCtx = {
    ...context,
    executionMode: "native",
    dirty,
    ...ctxOverrides,
  };
  const nativeOpts = {
    ...options,
    nativeSupplement: supplement,
    ...optsOverrides,
  };
  const candidate = localCandidate(
    nativeCtx,
    nativeOpts,
    { checks, skipped: [], unverified: [] },
    [],
  );
  candidate.forced = forced;
  if (policyVersion !== undefined) candidate.policyVersion = policyVersion;
  return executeChecks({
    checks,
    ctx: nativeCtx,
    candidate,
    execute,
  }).then((execution) => {
    const shadow = shadowOverride ?? judgeLocal(candidate, execution);
    const results = resultOverride
      ? resultOverride(execution.results)
      : execution.results;
    return {
      schemaVersion: 2,
      ok: !execution.failed,
      outcome: execution.failed ? "failed" : "incomplete",
      headSha: nativeCtx.headSha,
      treeSha: nativeCtx.treeSha,
      baseSha: nativeCtx.baseSha,
      dirty,
      stage: candidate.stage,
      forced,
      platform,
      environment: {
        mode: "native",
        diagnostics,
        ...(supplement ? { supplement: true } : {}),
      },
      results,
      coverage: {
        passed: results
          .filter((entry) => entry.status === "passed")
          .map((entry) => entry.id),
        skipped: [],
        unverified: results
          .filter((entry) => entry.status === "unverified")
          .map((entry) => ({ id: entry.id, reason: entry.reason })),
      },
      shadow,
    };
  });
}

await test("combined shadow passes when Docker and matching native supplement pass while keeping cache warning", async () => {
  const docker = await makeDockerReport();
  assert.equal(docker.shadow.verdict, "unverified");
  const native = await makeNativeReport();
  assert.equal(native.shadow.verdict, "unverified");
  assert.equal(native.shadow.checks[0].state, "executed-pass");

  const combined = judgeCandidate(docker, [native]);
  assert.equal(combined.verdict, "passed");
  assert.equal(combined.platformGaps.length, 0);
  assert.equal(combined.warnings.length, 1);
  assert.equal(combined.warnings[0].id, "actions-cache-usage");
  assert.equal(
    combined.checks.find((item) => item.id === "fork-maintenance").state,
    "executed-pass",
  );
  assert.equal(
    combined.checks.find((item) => item.id === "alpha").state,
    "executed-pass",
  );
});

await test("combined shadow rejects mismatched, diagnostic, failed, cancelled and missing native reports", async () => {
  const docker = await makeDockerReport();

  const missing = judgeCandidate(docker, []);
  assert.equal(missing.verdict, "unverified");
  const missingCheck = missing.checks.find(
    (item) => item.id === "fork-maintenance",
  );
  assert.equal(missingCheck.state, "unverified");
  assert.match(missingCheck.reason, /fork-maintenance/u);

  for (const mismatch of [
    { ctxOverrides: { headSha: "f".repeat(40) } },
    { ctxOverrides: { treeSha: "f".repeat(40) } },
    { ctxOverrides: { baseSha: "f".repeat(40) } },
    { policyVersion: "local-v0" },
    { platform: "darwin" },
    { optsOverrides: { stage: "full" } },
    { optsOverrides: { purpose: "nightly" } },
  ]) {
    const native = await makeNativeReport(mismatch);
    const verdict = judgeCandidate(docker, [native]);
    assert.equal(verdict.verdict, "unverified");
    assert.equal(
      verdict.checks.find((item) => item.id === "fork-maintenance").state,
      "unverified",
    );
  }

  for (const diag of [
    { diagnostics: true, supplement: false },
    { optsOverrides: { only: ["fork-maintenance"] } },
    { optsOverrides: { queueEnabled: false } },
    { optsOverrides: { skipDirtyCheck: true } },
    { dirty: true },
  ]) {
    const native = await makeNativeReport(diag);
    const verdict = judgeCandidate(docker, [native]);
    assert.equal(verdict.verdict, "unverified");
    const item = verdict.checks.find(
      (entry) => entry.id === "fork-maintenance",
    );
    assert.equal(item.state, "unverified");
    assert.match(item.reason, /diagnostic|dirty/iu);
  }

  const failedNative = await makeNativeReport({
    execute: async () => ({
      status: "failed",
      exitCode: 1,
      failure: { kind: "deterministic" },
    }),
  });
  const failed = judgeCandidate(docker, [failedNative]);
  assert.equal(failed.verdict, "failed");
  assert.equal(
    failed.checks.find((item) => item.id === "fork-maintenance").state,
    "failed",
  );

  for (const status of ["cancelled", "skipped", "neutral"]) {
    const native = await makeNativeReport({
      execute: async () => ({ status, reason: `native ${status}` }),
    });
    const verdict = judgeCandidate(docker, [native]);
    assert.equal(verdict.verdict, "unverified");
    assert.equal(
      verdict.checks.find((item) => item.id === "fork-maintenance").state,
      "unverified",
    );
  }

  const bothDocker = await makeDockerReport({
    checks: [definition, packageCheck],
    unverified: [
      { id: "fork-maintenance", reason: "native only" },
      { id: "appimage-lifecycle", reason: "requires xvfb and FUSE" },
      { id: "actions-cache-usage", reason: "API unavailable" },
    ],
  });
  const forkOnly = await makeNativeReport({ checks: [forkCheck] });
  const partial = judgeCandidate(bothDocker, [forkOnly]);
  assert.equal(partial.verdict, "unverified");
  assert.match(
    partial.checks.find((item) => item.id === "appimage-lifecycle").reason,
    /appimage-lifecycle/u,
  );
  const appimage = await makeNativeReport({ checks: [packageCheck] });
  const complete = judgeCandidate(bothDocker, [forkOnly, appimage]);
  assert.equal(complete.verdict, "passed");
  assert.equal(
    complete.checks.find((item) => item.id === "appimage-lifecycle").state,
    "executed-pass",
  );
});

await test("combined shadow accepts valid reused native receipts and rejects expired or cold-forced ones", async () => {
  const now = 1_700_000_000_000;
  const ttlMs = 24 * 60 * 60_000;
  const docker = await makeDockerReport();
  const makeReusedNative = async (overrides = {}) => {
    const {
      createdAt = now - 60_000,
      shadowPolicy = "local-v1",
      mode = "native",
      nativeForced = false,
      shadowState = "trusted-reuse",
    } = overrides;
    const receiptTtlMs =
      "receiptTtlMs" in overrides ? overrides.receiptTtlMs : ttlMs;
    const base = await makeNativeReport({ forced: nativeForced });
    return {
      ...base,
      results: [
        {
          ...base.results[0],
          status: "passed",
          reused: true,
          reuseReason: "all bound inputs and outputs match",
          provenance: {
            receipt: "/cache/fork-maintenance.json",
            createdAt,
            originalDurationMs: 8000,
            imageId: null,
            mode,
            ttlMs: receiptTtlMs,
            shadowPolicy,
          },
        },
      ],
      shadow: {
        ...base.shadow,
        checks: [
          {
            id: "fork-maintenance",
            state: shadowState,
            reason: "all bound inputs and outputs match",
            createdAt,
          },
        ],
      },
    };
  };

  const valid = judgeCandidate(docker, [await makeReusedNative()], { now });
  assert.equal(valid.verdict, "passed");
  assert.equal(
    valid.checks.find((item) => item.id === "fork-maintenance").state,
    "trusted-reuse",
  );

  const expired = judgeCandidate(
    docker,
    [await makeReusedNative({ createdAt: now - ttlMs - 1 })],
    { now },
  );
  assert.equal(expired.verdict, "unverified");
  assert.match(
    expired.checks.find((item) => item.id === "fork-maintenance").reason,
    /expired|receipt/iu,
  );

  for (const invalid of [
    { createdAt: now + 1000 },
    { shadowPolicy: null },
    { shadowPolicy: "old" },
    { receiptTtlMs: undefined },
    { mode: "docker" },
    { shadowState: "unverified" },
    { nativeForced: true },
  ]) {
    const result = judgeCandidate(docker, [await makeReusedNative(invalid)], {
      now,
    });
    assert.equal(result.verdict, "unverified");
    assert.equal(
      result.checks.find((item) => item.id === "fork-maintenance").state,
      "unverified",
    );
  }

  const coldDocker = await makeDockerReport({ forced: true });
  const coldCombined = judgeCandidate(coldDocker, [await makeReusedNative()], {
    now,
  });
  assert.equal(coldCombined.verdict, "unverified");
  assert.match(
    coldCombined.checks.find((item) => item.id === "fork-maintenance").reason,
    /cold|forced/iu,
  );
});

await test("parseCliArgs rejects combining --native-supplement with diagnostic or docker flags", () => {
  const valid = parseCliArgs(["--native-supplement"]);
  assert.equal(valid.nativeSupplement, true);
  assert.equal(valid.executionMode, "native");
  assert.equal(valid.nativeDiagnostics, false);

  for (const invalid of [
    ["--native-supplement", "--docker"],
    ["--native-supplement", "--native"],
    ["--native-supplement", "--native-diagnostics"],
    ["--native-supplement", "--only", "fork-maintenance"],
    ["--native-supplement", "--no-queue"],
    ["--native-supplement", "--skip-dirty-check"],
  ]) {
    assert.throws(() => parseCliArgs(invalid), /native-supplement/iu);
  }
});
