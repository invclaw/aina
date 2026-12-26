import assert from "node:assert/strict";
import { executeChecks } from "./lib/ci-execute.mjs";
import {
  localCandidate,
  judgeLocal,
  unverifiedShadow,
} from "./lib/ci-shadow.mjs";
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

await test("changing scope, environment or a gate fails parity even with runner calls intact", () => {
  for (const [workflow, from, to] of [
    ["ci", 'PRIMARY_NODE_VERSION: "22.22.0"', 'PRIMARY_NODE_VERSION: "20.x"'],
    [
      "ci",
      "fromJSON(needs.plan.outputs.selection).staticNeeded }}",
      "false }}",
    ],
    ["ci", "--check static --container", "--check static"],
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
