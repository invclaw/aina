import assert from "node:assert/strict";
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
