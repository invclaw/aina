import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";
import { expect, it } from "vitest";

const workflow = (name) =>
  parse(
    readFileSync(
      new URL(`../../../.github/workflows/${name}.yml`, import.meta.url),
      "utf8",
    ),
  );
const ci = workflow("ci");
const cwd = new URL("../../..", import.meta.url);
const gate = ci.jobs.required;
const selection = execFileSync(
  process.execPath,
  ["scripts/plan-ci.mjs", "--full"],
  { cwd, encoding: "utf8" },
);
function fullChecks() {
  const needs = Object.fromEntries(
    gate.needs.map((job) => [job, { result: "success" }]),
  );
  needs.plan.outputs = {
    dependencies: "true",
    "query-functions": "true",
    selection,
  };
  return needs;
}
function run(needs, actor = "first-time") {
  expect(gate.steps.at(-1).run).toBe("node scripts/required-checks.mjs");
  return spawnSync(process.execPath, ["scripts/required-checks.mjs"], {
    cwd,
    env: { ...process.env, GITHUB_ACTOR: actor, NEEDS: JSON.stringify(needs) },
  }).status;
}

it.skipIf(process.platform === "win32")(
  "runs the full schedule until this revision succeeds and never skips manual runs",
  () => {
    const bin = mkdtempSync(join(tmpdir(), "ci-history-"));
    try {
      writeFileSync(
        join(bin, "gh"),
        '#!/bin/sh\n[ "$HISTORY" != unavailable ] || exit 1\nif [ "$2" = list ]; then echo "$HISTORY"; else echo "$JOBS"; fi\n',
        { mode: 0o755 },
      );
      const run = {
        event: "schedule",
        conclusion: "success",
        headSha: "current",
        databaseId: 42,
      };
      const mode = (event, history = run, conclusion = "success") =>
        execFileSync("bash", ["scripts/ci-run-mode.sh"], {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            GITHUB_EVENT_NAME: event,
            GITHUB_SHA: "current",
            HISTORY:
              history === null ? "unavailable" : JSON.stringify([history]),
            JOBS: JSON.stringify({
              jobs: [
                {
                  name: "Node Compatibility Smoke (Linux, Node 22)",
                  conclusion,
                },
              ],
            }),
          },
        }).trim();
      expect(mode("pull_request")).toBe("affected");
      expect(mode("push")).toBe("integration");
      expect(mode("workflow_dispatch")).toBe("full");
      expect(mode("schedule")).toBe("integration");
      expect(mode("schedule", { ...run, event: "workflow_dispatch" })).toBe(
        "integration",
      );
      expect(mode("schedule", run, "skipped")).toBe("full");
      for (const history of [
        null,
        { ...run, event: "push" },
        { ...run, conclusion: "failure" },
        { ...run, headSha: "older" },
      ])
        expect(mode("schedule", history)).toBe("full");
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  },
);

it.skipIf(process.platform === "win32")(
  "skips bb box setup only for a verified unrelated merge",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "box-scope-"));
    try {
      const git = (...args) =>
        execFileSync("git", args, {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
        }).trim();
      git("init", "-q");
      git("config", "user.name", "Test");
      git("config", "user.email", "test@example.org");
      git("commit", "--allow-empty", "-m", "base");
      const base = git("rev-parse", "HEAD");
      const check = workflow("bb-box").jobs.scope.steps.find(
        (step) => step.id === "diff",
      ).run;
      const unchanged = (head) => {
        const output = join(dir, "output");
        writeFileSync(output, "");
        execFileSync("bash", ["-e", "-c", check], {
          cwd: dir,
          stdio: "pipe",
          env: {
            ...process.env,
            PR_HEAD: head,
            GITHUB_OUTPUT: output,
            GITHUB_STEP_SUMMARY: "/dev/null",
          },
        });
        return readFileSync(output, "utf8").trim();
      };
      expect(unchanged(base)).toBe("");
      for (const path of [
        "README.md",
        "bb-box/file",
        ".github/workflows/bb-box.yml",
      ]) {
        git("checkout", "--detach", base);
        execFileSync("mkdir", ["-p", "bb-box", ".github/workflows"], {
          cwd: dir,
        });
        writeFileSync(join(dir, path), "changed");
        git("add", path);
        git("commit", "-m", "change");
        const head = git("rev-parse", "HEAD");
        git("checkout", "--detach", base);
        git("merge", "--no-ff", "--no-edit", "--no-autostash", head);
        expect(unchanged(base)).toBe("");
        expect(unchanged(head)).toBe(
          path === "README.md" ? "unchanged=true" : "",
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it("installs root dependencies before i18n even without lightweight checks", () => {
  const steps = ci.jobs.plan.steps.filter((step) => step.if === undefined);
  const setup = steps.findIndex(
    (step) => step.uses === "./.github/actions/setup-workspace-tools",
  );
  const install = steps.findIndex(
    (step) =>
      step.run === "pnpm --filter . install --frozen-lockfile --ignore-scripts",
  );
  const i18n = steps.findIndex((step) =>
    step.run?.includes("--check i18n-guardrails"),
  );
  expect(setup).toBeGreaterThanOrEqual(0);
  expect(install).toBeGreaterThan(setup);
  expect(i18n).toBeGreaterThan(install);
});

it("pins the workspace tools before running shared checks on Roka", () => {
  const targets = Object.values(ci.jobs).filter((job) =>
    job.steps?.some((step) => step.run?.includes("--roka")),
  );
  expect(targets).toHaveLength(8);
  for (const job of targets) {
    expect(job["runs-on"]).toBe("roka-ci");
    const setup = job.steps.findIndex(
      (step) => step.uses === "./.github/actions/setup-workspace-tools",
    );
    expect(setup).toBeGreaterThanOrEqual(0);
    expect(job.steps[setup].with).toMatchObject({
      "node-version": "${{ env.PRIMARY_NODE_VERSION }}",
      "pnpm-version": "${{ env.PNPM_VERSION }}",
    });
    expect(
      job.steps.findIndex((step) => step.run?.includes("--roka")),
    ).toBeGreaterThan(setup);
  }
});

it("rejects a Roka check outside its runner and never falls back from Docker", () => {
  for (const [flags, reason] of [
    [["--roka"], "self-hosted Linux Actions runner"],
    [["--container", "--roka"], "either --roka or --container"],
  ]) {
    const result = spawnSync(
      process.execPath,
      [
        "scripts/ci-check-runner.mjs",
        "--check",
        "ci-parity",
        "--force",
        ...flags,
      ],
      {
        cwd,
        env: { ...process.env, RUNNER_ENVIRONMENT: "github-hosted" },
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(reason);
  }
});

it("runs required workflows for every pull request", () => {
  for (const name of ["ci", "bb-box", "version-lockstep", "safari-compat"]) {
    expect(workflow(name).on.pull_request).toBeNull();
  }
  expect(gate.if).toBe("always()");
  for (const job of gate.needs)
    expect(ci.jobs[job].if ?? "").not.toMatch(
      /github|actor|author_association/i,
    );
});

for (const actor of ["first-time", "owner", "dependabot[bot]"]) {
  it(`requires selected PR checks for ${actor}`, () => {
    const needs = fullChecks();
    expect(run(needs, actor)).toBe(0);
    needs.dependencies.result = "skipped";
    expect(run(needs, actor)).toBe(1);
    needs.plan.outputs.dependencies = "false";
    expect(run(needs, actor)).toBe(0);
    delete needs.plan.outputs;
    expect(run(needs, actor)).toBe(1);
  });
}
for (const job of gate.needs) {
  it(`blocks unsuccessful or missing ${job}`, () => {
    const needs = fullChecks();
    for (const result of ["failure", "skipped", "cancelled"]) {
      needs[job].result = result;
      expect(run(needs)).toBe(1);
    }
    delete needs[job];
    expect(run(needs)).toBe(1);
  });
}
it("does not publish packages on a push to main", () => {
  expect(Object.keys(workflow("fork-release").on)).toEqual([
    "workflow_dispatch",
  ]);
  expect(workflow("bb-box").jobs.publish.if).toBe(
    "${{ github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' }}",
  );
  expect(workflow("bb-box").jobs.required.name).toBe("bb box");
  expect(workflow("bb-box").jobs.check.if).toContain("unchanged != 'true'");
  expect(workflow("ci-health").jobs.report.if).toBeUndefined();
  expect(workflow("ci-health").jobs.report["runs-on"]).toBe("roka-ci");
  expect(workflow("deploy-telemetry").jobs.deploy.if).toBe(
    "github.repository == 'get-bb/bb'",
  );
  expect(workflow("deploy-telemetry-db").jobs.deploy.if).toBe(
    "github.repository == 'get-bb/bb'",
  );
});
