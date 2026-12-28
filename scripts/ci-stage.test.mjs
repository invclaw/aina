import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  statSync,
  accessSync,
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { basename, join } from "node:path";
import { tmpdir } from "node:os";
import {
  batch,
  nightlySlot,
  scheduleStatus,
  validateReport,
} from "./ci-schedule.mjs";

const FAKE_LOCAL_CI = `
 import {execFileSync} from "node:child_process";
 import {writeFileSync} from "node:fs";
 import {dirname} from "node:path";
 if(dirname(process.cwd())!==process.env.TMPDIR)throw new Error("Git mount must use temporary storage outside private state");
 const args=process.argv;
 const full=args.includes("full");
 const mode=args.includes("--docker")?"docker":"native";
 const ids=["version-lockstep","plugin-sdk-version","safari","source-nul","provider-ratchet","repo-rules","i18n-guardrails","test-process-identity","maintenance-fixtures","branch-ref-owner","ci-parity"];
 if(full)ids.push("build","static","test:integration","render-invariants","plugin-forks","package-smoke","bb-box-platform","bb-box-machines","bb-box-package","bb-box-static","test:server (2 shards)","test:app (8 shards)","test:plugins-1","test:plugins-2","test:packages-host","test:packages-build","test:packages-other","format","sdk-build","bundle-budget","mcp-gateway","query-functions");
 if(mode==="native")ids.splice(0,ids.length,...(args.includes("--only")?args[args.indexOf("--only")+1].split(","):full?["package-smoke","fork-maintenance"]:[]));
 const unverified=full&&mode==="docker"?[{id:"appimage-lifecycle"},{id:"fork-maintenance"}]:[];
 const meta={headSha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),treeSha:"tree",stage:full?"full":"incremental",baseSha:args[args.indexOf("--base")+1],dirty:false};
 const step=args.includes("--dry-run")?"preview":"execute";
 if(process.env.FAIL_BATCH===mode+"-"+step){
   writeFileSync(args[args.indexOf("--report-file")+1],JSON.stringify({...meta,schemaVersion:2,environment:{mode},outcome:"failed",ok:false,failure:{phase:step==="preview"?"queue-preview":"queue-acquire",kind:"queue-lock-timeout"}, error:"Timed out waiting for the CI queue lock."}));
   process.exit(1);
 }
 if(args.includes("--dry-run")) console.log(JSON.stringify({...meta,executionMode:mode,unverified,budget:{workers:2},forced:process.env.TURBO_FORCE==="true",depsChanged:false,image:{id:"fixture"},steps:ids.map(id=>({id,status:"run"}))}));
 else {
 if(["assertion","check"].includes(process.env.FAIL_BATCH) && mode==="docker"){
   if(process.env.FAIL_BATCH==="assertion" && args[args.indexOf("--purpose")+1]!=="nightly")process.exit(2);
   writeFileSync(args[args.indexOf("--report-file")+1],JSON.stringify({...meta,schemaVersion:2,environment:{mode,image:{id:"fixture"}},outcome:"failed",ok:false,failure:{phase:"execution",kind:"deterministic",interrupted:false},coverage:{unverified:[{id:"consumer"}]},error:"Assertion failed."}));
   process.exit(1);
 }
 if(args.includes("--retry-failed")||args.includes("--continue-on-error")||!["daily","nightly"].includes(args[args.indexOf("--purpose")+1]))process.exit(1);
 writeFileSync(args[args.indexOf("--report-file")+1],JSON.stringify({...meta,schemaVersion:2,environment:{mode},coverage:{unverified},forced:process.env.TURBO_FORCE==="true",outcome:"incomplete",platform:"linux",ok:true,results:ids.map(id=>({id,status:"passed"}))}));
 if(process.env.FAIL_BATCH==="yes")process.exit(1);
 }
`;

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), "bb-stage-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "ci@example.test");
  git("config", "user.name", "CI");
  git("config", "commit.gpgsign", "false");
  let revision = 0;
  const commit = (file = "README.md") => {
    mkdirSync(join(cwd, "docs"), { recursive: true });
    writeFileSync(join(cwd, file), String(++revision));
    git("add", file);
    git("commit", "-qm", "change (#99)");
    return git("rev-parse", "HEAD");
  };
  return { cwd, git, commit };
}

await test("Shanghai night starts at 02:00 and Sundays bypass cache", () => {
  assert.deepEqual(nightlySlot(new Date("2026-12-19T17:59:59Z")), {
    day: "2026-12-19",
    force: false,
  });
  assert.deepEqual(nightlySlot(new Date("2026-12-19T18:00:00Z")), {
    day: "2026-12-20",
    force: true,
  });
});

await test("Sunday cache bypass ends at the first Shanghai slot of the new year", () => {
  const sunday = { day: "2023-12-31", force: true };
  for (const time of ["00:00:00", "01:59:59"]) {
    assert.deepEqual(nightlySlot(new Date(`2024-01-01T${time}+08:00`)), sunday);
  }
  assert.deepEqual(nightlySlot(new Date("2024-01-01T02:00:00+08:00")), {
    day: "2024-01-01",
    force: false,
  });
});

await test("coalesces arrivals, retains last green after failures and interruptions", (t) => {
  const { cwd, git, commit } = fixture(t);
  const state = join(cwd, "state");
  const first = commit();
  const calls = [];
  const run = (verify) =>
    batch({
      state,
      git,
      head: () => git("rev-parse", "HEAD"),
      verify: (job) => {
        calls.push(job);
        verify?.(job);
      },
    });
  run();
  assert.equal(calls[0].stage, "full");
  run();
  assert.equal(calls.length, 1);
  const green = join(state, "green.json");
  writeFileSync(
    green,
    JSON.stringify({ ...JSON.parse(readFileSync(green)), stage: "fast" }),
  );
  run();
  assert.equal(calls.length, 2);
  assert.equal(calls.at(-1).stage, "full");
  commit();
  commit();
  assert.throws(() =>
    run(() => {
      throw new Error("failed");
    }),
  );
  assert.equal(calls.at(-1).base, first);
  assert.equal(calls.at(-1).stage, "incremental");
  let arrival;
  run(() => {
    if (!arrival) arrival = commit();
  });
  assert.equal(calls.at(-2).base, first);
  assert.equal(calls.at(-1).sha, arrival);
  assert.equal(
    JSON.parse(readFileSync(join(state, "green.json"))).sha,
    arrival,
  );
  writeFileSync(
    join(state, "green.json"),
    '{"sha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}',
  );
  run();
  assert.equal(calls.at(-1).stage, "full");
  writeFileSync(join(state, "green.json"), "{");
  run();
  assert.equal(calls.at(-1).stage, "full");
});

await test("push covers first push and multiple commits, skips deletions and rejects an unknown base", (t) => {
  const { cwd, git, commit } = fixture(t);
  const base = commit();
  git("update-ref", "refs/remotes/origin/main", base);
  commit("docs/ROADMAP.md");
  const sha = commit();
  const zero = "0".repeat(40);
  const push = (head, remote) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "safari/push.mjs"), "--dry-run"],
      {
        cwd,
        input: `HEAD ${head} refs/heads/topic ${remote}\n`,
        encoding: "utf8",
      },
    );
  for (const remote of [zero, base]) {
    const result = push(sha, remote);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /docs\/ROADMAP.md/u);
    assert.match(result.stdout, /README.md/u);
  }
  assert.equal(push(zero, sha).status, 0);
  assert.notEqual(push(sha, "c".repeat(40)).status, 0);
});

await test("pre-push checks i18n once for UI and translation changes and propagates failure", (t) => {
  const { cwd, git, commit } = fixture(t);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "plugins/demo/app"), { recursive: true });
  writeFileSync(
    join(cwd, "scripts/check-i18n.mjs"),
    'console.log("checking translations"); process.exit(1);',
  );
  git("add", ".");
  const base = commit();
  const push = (sha) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "safari/push.mjs")],
      {
        cwd,
        input: `HEAD ${sha} refs/heads/topic ${base}\n`,
        encoding: "utf8",
      },
    );
  assert.equal(push(commit("docs/ROADMAP.md")).status, 0);
  commit("plugins/demo/app/i18n-locales.ts");
  const checked = push(commit("plugins/demo/app/list.tsx"));
  assert.notEqual(checked.status, 0);
  assert.equal(checked.stdout.match(/checking translations/g)?.length, 1);
});

await test("nightly runs once per successful slot and retries missed work", (t) => {
  const { cwd, git, commit } = fixture(t);
  const sha = commit();
  const state = join(cwd, "state");
  const run = (verify) =>
    batch({
      state,
      git,
      head: () => sha,
      verify,
      night: { day: "2026-12-20", force: true },
    });
  assert.throws(() =>
    run(() => {
      throw new Error("interrupted");
    }),
  );
  let count = 0;
  writeFileSync(
    join(state, "nightly.json"),
    JSON.stringify({ day: "2026-12-20" }),
  );
  run((job) => {
    assert.equal(job.stage, "full");
    assert.equal(job.night.force, true);
    count++;
  });
  run(() => count++);
  assert.equal(count, 1);
});

await test("rejects a different revision, partial report, skipped work or incomplete full plan", () => {
  const job = { sha: "head", base: "base", stage: "incremental" };
  const plan = {
    headSha: "head",
    baseSha: "base",
    dirty: false,
    executionMode: "docker",
    stage: job.stage,
    treeSha: "tree",
    unverified: [],
    steps: [
      "safari",
      "version-lockstep",
      "plugin-sdk-version",
      "source-nul",
      "provider-ratchet",
      "repo-rules",
      "i18n-guardrails",
      "test-process-identity",
      "maintenance-fixtures",
      "branch-ref-owner",
      "ci-parity",
    ].map((id) => ({ id, status: "run" })),
  };
  const report = {
    ...plan,
    schemaVersion: 2,
    environment: { mode: "docker" },
    outcome: "passed",
    coverage: { unverified: [] },
    platform: "linux",
    ok: true,
    results: plan.steps.map(({ id }) => ({ id, status: "passed" })),
  };
  validateReport(plan, report, job);
  for (const patch of [
    { headSha: "other" },
    { schemaVersion: 1 },
    { environment: { mode: "native" } },
    { stage: "fast" },
    { coverage: { unverified: [{ id: "failed" }] } },
    { results: [] },
    { results: [{ id: "build", status: "skipped" }] },
    { platform: "win32" },
    { dirty: true },
    { ok: false },
  ])
    assert.throws(() => validateReport(plan, { ...report, ...patch }, job));
  assert.throws(() => validateReport(plan, report, { ...job, stage: "full" }));
});

await test(
  "installed pre-push runs owner types and a sibling test, propagating failure",
  { skip: process.platform !== "linux" },
  (t) => {
    const { cwd, git, commit } = fixture(t);
    const script = join(import.meta.dirname, "safari");
    mkdirSync(join(cwd, "scripts/safari"), { recursive: true });
    writeFileSync(
      join(cwd, "scripts/safari/push.mjs"),
      readFileSync(join(script, "push.mjs")),
    );
    writeFileSync(
      join(cwd, "scripts/safari/related.mjs"),
      readFileSync(join(script, "related.mjs")),
    );
    mkdirSync(join(cwd, "scripts/lib"));
    writeFileSync(
      join(cwd, "scripts/lib/ci-paths.mjs"),
      readFileSync(join(import.meta.dirname, "lib/ci-paths.mjs")),
    );
    mkdirSync(join(cwd, "packages/value/src"), { recursive: true });
    writeFileSync(
      join(cwd, "packages/value/package.json"),
      JSON.stringify({
        name: "@bb/value",
        scripts: { test: "vitest run", typecheck: "tsrs" },
      }),
    );
    writeFileSync(join(cwd, "packages/value/src/value.test.ts"), "");
    writeFileSync(
      join(cwd, "scripts/run-resource-isolated"),
      '#!/bin/sh\necho scope-start\nshift\nexec "$@"\n',
      { mode: 0o755 },
    );
    writeFileSync(
      join(cwd, "pnpm"),
      '#!/bin/sh\necho "$@"\nif [ "$4" = test ]; then exit 3; fi\n',
      { mode: 0o755 },
    );
    git("add", ".");
    const base = commit();
    const sha = commit("packages/value/src/value.ts");
    execFileSync(process.execPath, [join(script, "install.mjs")], {
      cwd,
      env: { ...process.env, CI: "" },
    });
    const result = spawnSync(".git/hooks/pre-push", [], {
      cwd,
      env: { ...process.env, PATH: `${cwd}:${process.env.PATH}` },
      input: `refs/heads/main ${sha} refs/heads/main ${base}\n`,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.equal(
      result.stdout.split("\n").filter((line) => line === "scope-start").length,
      1,
      "all owner checks share one resource scope",
    );
    assert.match(result.stdout, /run typecheck --filter=@bb\/value/u);
    assert.match(
      result.stdout,
      /run test --filter=@bb\/value -- src\/value.test.ts/u,
    );
  },
);

await test(
  "a pinned checkout supplies both plans and reports, failures leave the previous range pending",
  { skip: process.platform !== "linux" },
  (t) => {
    const { cwd, git, commit } = fixture(t);
    const state = join(cwd, "state");
    let scratch = tmpdir();
    try {
      accessSync("/dev/shm", constants.W_OK);
      if (statSync("/dev/shm").dev !== statSync(cwd).dev) {
        scratch = "/dev/shm";
      }
    } catch (error) {
      if (!["ENOENT", "EACCES"].includes(error.code)) throw error;
    }
    const temp = mkdtempSync(join(scratch, "ci-stage-"));
    t.after(() => rmSync(temp, { recursive: true, force: true }));
    mkdirSync(join(cwd, "scripts"));
    writeFileSync(join(cwd, "scripts/local-ci.mjs"), FAKE_LOCAL_CI);
    writeFileSync(join(cwd, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    git("add", ".");
    const first = commit();
    git("remote", "add", "origin", cwd);
    const run = (fail = "", mode = "incremental") =>
      spawnSync(
        process.execPath,
        [join(import.meta.dirname, "ci-bootstrap.mjs"), state, mode],
        {
          cwd,
          env: {
            ...process.env,
            PATH: cwd + ":" + process.env.PATH,
            FAIL_BATCH: fail,
            TMPDIR: temp,
          },
          encoding: "utf8",
        },
      );
    for (const [mode, step] of [
      ["docker", "preview"],
      ["native", "preview"],
      ["docker", "execute"],
      ["native", "execute"],
    ]) {
      assert.equal(run(mode + "-" + step).status, 1);
      const file = readdirSync(state)
        .filter((name) => /^\d+-[a-f0-9]+\.json$/u.test(name))
        .sort()
        .at(-1);
      const failed = JSON.parse(readFileSync(join(state, file)));
      assert.equal(failed.status, "failed");
      assert.equal(failed.failure.mode, mode);
      assert.equal(failed.failure.step, step);
      assert.equal(
        failed.failure.phase,
        step === "preview" ? "queue-preview" : "queue-acquire",
      );
      assert.equal(failed.failure.kind, "queue-lock-timeout");
      assert.match(failed.error, /queue lock/u);
      assert.ok(readFileSync(join(state, failed.failure.diagnostic)).length);
      assert.ok(!readdirSync(state).includes("green.json"));
      assert.ok(!readdirSync(state).includes("nightly.json"));
    }
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const green = () => JSON.parse(readFileSync(join(state, "green.json")));
    assert.equal(green().sha, first);
    const second = commit();
    assert.notEqual(run("yes").status, 0);
    const record = readdirSync(state).find((name) =>
      name.endsWith("-" + second + ".json"),
    );
    const failed = JSON.parse(readFileSync(join(state, record)));
    assert.equal(failed.failure.step, "execute");
    assert.equal(failed.failure.kind, "command-failed");
    assert.match(failed.error, /execute failed \(1\)/u);
    assert.deepEqual(readdirSync(temp), []);
    assert.equal(green().sha, first);
    assert.equal(run().status, 0);
    assert.equal(green().base, first);
    assert.equal(green().sha, second);
    assert.deepEqual(readdirSync(temp), []);
    assert.match(green().candidates, /#99/u);
    const next = commit();
    assert.equal(run("assertion", "tick").status, 1);
    const repeat = run("assertion", "tick");
    assert.equal(repeat.status, 1);
    const { poll, nightly } = scheduleStatus(state);
    assert.deepEqual(poll.failure?.unverified, ["consumer"], repeat.stderr);
    assert.equal(
      readdirSync(state).filter((name) => name.endsWith(next + ".json")).length,
      1,
    );
    assert.deepEqual(
      JSON.parse(
        readFileSync(poll.failedRecord + ".native.report.json"),
      ).results.map((r) => r.id),
      ["fork-maintenance"],
    );
    assert.equal(green().sha, second);
    assert.equal(nightly, null);
  },
);

await test("the blocking policy independently retains high-risk and ambiguous changes", (t) => {
  const { cwd, commit } = fixture(t);
  const base = commit();
  mkdirSync(join(cwd, "scripts"));
  writeFileSync(
    join(cwd, "scripts/ci-test-shards.json"),
    readFileSync(join(import.meta.dirname, "ci-test-shards.json")),
  );
  writeFileSync(
    join(cwd, "affected.json"),
    JSON.stringify({
      data: {
        affectedTasks: {
          items: [{ name: "test", package: { name: "@bb/app" } }],
        },
      },
    }),
  );
  const policy = () =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(import.meta.dirname, "plan-ci.mjs"),
          "--base",
          base,
          "--affected",
          "affected.json",
        ],
        { cwd, stdio: "pipe" },
      ),
    );
  commit("docs/ROADMAP.md");
  assert.equal(policy().tests.include.length, 0);
  commit("scripts/plan-ci.mjs");
  const plan = policy();
  assert.ok(
    plan.buildNeeded &&
      plan.packaging &&
      plan.staticNeeded &&
      plan.forks &&
      plan.renderInvariants,
  );
  for (const id of [
    "server-1",
    "app-1",
    "integration",
    "packages-other",
    "plugins-1",
  ])
    assert.ok(
      plan.tests.include.some((job) => job.shard === id),
      id,
    );
  writeFileSync(join(cwd, "affected.json"), "{}");
  assert.throws(policy, /CI_EVIDENCE_INVALID/u);
});

await test("Local CI stops on version drift and redacts failure output", (t) => {
  checkDeterministicFailure(
    t,
    "The plugin SDK surface changed without a version bump: version drift",
  );
});

await test("Local CI recognizes a coloured assertion failure", (t) => {
  checkDeterministicFailure(t, "\x1b[31mAssertionError\x1b[0m: values differ");
});

function checkDeterministicFailure(t, message) {
  const { cwd, git, commit } = fixture(t);
  for (const dir of ["scripts", ".github/workflows", "node_modules"])
    mkdirSync(join(cwd, dir), { recursive: true });
  writeFileSync(
    join(cwd, "scripts/ci-test-shards.json"),
    readFileSync(join(import.meta.dirname, "ci-test-shards.json")),
  );
  writeFileSync(join(cwd, "scripts/plan-ci.mjs"), 'console.log("{}");');
  writeFileSync(
    join(cwd, "scripts/ci-dependencies-changed.mjs"),
    'console.log("false");',
  );
  writeFileSync(
    join(cwd, ".github/workflows/check-version-lockstep.mjs"),
    'import {appendFileSync} from "node:fs";appendFileSync("attempts","a");',
  );
  writeFileSync(
    join(cwd, ".github/workflows/check-plugin-sdk-version.mjs"),
    `import {appendFileSync,readFileSync} from "node:fs";appendFileSync("attempts","b"); if(readFileSync("attempts","utf8")==="ab") console.log("Cached: 1 cached, 2 total"); console.error(${JSON.stringify(message)}, "TOKEN=private",process.cwd());process.exit(1);`,
  );
  git("add", ".");
  const base = commit();
  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "local-ci.mjs"),
      "--native-diagnostics",
      "--no-queue",
      "--no-resume",
      "--stage",
      "full",
      "--base",
      base,
      "--json",
    ],
    { cwd, encoding: "utf8", env: { ...process.env, TMPDIR: cwd } },
  );
  assert.equal(result.status, 1);
  assert.equal(readFileSync(join(cwd, "attempts"), "utf8"), "ab");
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  const failed = report.results[1];
  assert.equal(report.failure.phase, "execution");
  assert.equal(report.failure.kind, "deterministic");
  assert.match(report.error, /plugin-sdk-version/u);
  assert.doesNotMatch(result.stdout, /TOKEN|private/u);
  assert.ok(!result.stdout.includes(cwd));
  assert.ok(result.stderr.includes(`Cached: 1 cached, 2 total\n${message}`));
  assert.equal(result.stderr.split(message).length, 2);
  assert.deepEqual(failed.cacheSummary, ["Cached: 1 cached, 2 total"]);
  assert.ok(report.coverage.unverified.length);
  assert.ok(
    report.results
      .slice(2)
      .every((r) => ["unverified", "skipped"].includes(r.status)),
  );
}

await test(
  "a refused scope cannot turn green through retries",
  { skip: process.platform !== "linux" },
  (t) => {
    const { cwd, git, commit } = fixture(t);
    for (const dir of [
      "scripts",
      ".github/workflows",
      "node_modules",
      "bb-box",
    ])
      mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(
      join(cwd, "scripts/ci-test-shards.json"),
      readFileSync(join(import.meta.dirname, "ci-test-shards.json")),
    );
    writeFileSync(join(cwd, "scripts/plan-ci.mjs"), 'console.log("{}");');
    writeFileSync(
      join(cwd, "scripts/ci-dependencies-changed.mjs"),
      'console.log("false");',
    );
    for (const file of ["check-version-lockstep", "check-plugin-sdk-version"])
      writeFileSync(join(cwd, ".github/workflows/" + file + ".mjs"), "");
    writeFileSync(
      join(cwd, "scripts/run-resource-isolated"),
      "#!/bin/sh\necho refused >> attempts\nexit 1\n",
      { mode: 0o755 },
    );
    writeFileSync(join(cwd, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    git("add", ".");
    const base = commit();
    const result = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "local-ci.mjs"),
        "--native-diagnostics",
        "--no-queue",
        "--no-resume",
        "--stage",
        "full",
        "--only",
        "bb-box-static",
        "--base",
        base,
        "--json",
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          TMPDIR: cwd,
          PATH: cwd + ":" + process.env.PATH,
          HOME: cwd,
        },
      },
    );
    assert.equal(result.status, 1);
    assert.equal(
      readFileSync(join(cwd, "bb-box/attempts"), "utf8"),
      "refused\n",
    );
    assert.equal(JSON.parse(result.stdout).results.at(-1).scopeRefused, true);
  },
);

await test("an edited selector test cannot narrow a push that changes the planner", (t) => {
  const { cwd, git, commit } = fixture(t);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "packages/scripts/test"), { recursive: true });
  writeFileSync(
    join(cwd, "packages/scripts/package.json"),
    JSON.stringify({ name: "@bb/scripts", scripts: { test: "vitest run" } }),
  );
  git("add", ".");
  const base = commit();
  commit("packages/scripts/test/ci-selection.test.mjs");
  const sha = commit("scripts/plan-ci.mjs");
  const result = execFileSync(
    process.execPath,
    [join(import.meta.dirname, "safari/push.mjs"), "--dry-run"],
    { cwd, input: `HEAD ${sha} refs/heads/topic ${base}\n` },
  );
  assert.deepEqual(JSON.parse(result).commands, [
    ["test", "--filter=@bb/scripts"],
  ]);
});

await test("scheduleStatus reports stale polls and missing nightly slots", (t) => {
  const { cwd } = fixture(t);
  const state = join(cwd, "state");
  mkdirSync(state, { recursive: true });
  const now = new Date("2026-12-26T02:30:00Z");
  writeFileSync(
    join(state, "poll.json"),
    JSON.stringify({ at: now.getTime() - 2 * 3600 * 1000 }),
  );
  const stale = scheduleStatus(state, now);
  assert.equal(stale.missing, true);
  assert.equal(stale.nightlyMissing, true);

  writeFileSync(
    join(state, "poll.json"),
    JSON.stringify({ at: now.getTime() - 5 * 60 * 1000 }),
  );
  writeFileSync(
    join(state, "nightly.json"),
    JSON.stringify({
      status: "passed",
      platform: "linux",
      schemaVersion: 2,
      stage: "full",
      started: 100,
      finished: 200,
      sha: "a".repeat(40),
      base: "a".repeat(40),
      night: { day: "2026-12-26", force: false },
    }),
  );
  const healthy = scheduleStatus(state, now);
  assert.equal(healthy.missing, false);
  assert.equal(healthy.nightlyMissing, false);
});

await test(
  "ci-schedule enable refuses a linked git worktree",
  { skip: process.platform !== "linux" },
  (t) => {
    const { cwd, git, commit } = fixture(t);
    mkdirSync(join(cwd, "scripts"), { recursive: true });
    writeFileSync(
      join(cwd, "scripts/ci-schedule"),
      readFileSync(join(import.meta.dirname, "ci-schedule")),
      { mode: 0o755 },
    );
    git("add", ".");
    commit();
    const wt = mkdtempSync(join(tmpdir(), "bb-stage-wt-"));
    rmSync(wt, { recursive: true, force: true });
    t.after(() => rmSync(wt, { recursive: true, force: true }));
    git("worktree", "add", "-b", "topic-wt", wt);
    const result = spawnSync(join(wt, "scripts/ci-schedule"), ["enable"], {
      cwd: wt,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /linked git worktree/u);
  },
);

for (const kind of ["deterministic", "transient", "unknown"]) {
  await test(`same-slot ${kind} failure survives a scheduler restart`, (t) => {
    const { cwd, git, commit } = fixture(t);
    const state = join(cwd, "state");
    let sha = commit();
    const night = nightlySlot(new Date("2026-12-19T17:59:59Z"));
    const inputs = {
      plan: "A",
      image: "one",
      parameters: "args",
      external: "feed",
    };
    const calls = [];
    function tick(current = inputs, slot = night) {
      try {
        batch({
          state,
          git,
          head: () => sha,
          night: slot,
          inputs: current,
          verify(job) {
            calls.push(job);
            throw Object.assign(new Error("assertion"), {
              failure: {
                kind,
                retries: kind === "transient" ? 1 : 0,
                unverified: ["dependent"],
              },
            });
          },
        });
      } catch (error) {
        assert.equal(error.message, "assertion");
      }
    }
    tick();
    tick();
    assert.equal(calls.length, 1);
    const { poll, green, nightly } = scheduleStatus(state);
    assert.equal(poll.failedRecord, calls[0].record);
    assert.deepEqual(poll.failure.unverified, ["dependent"]);
    assert.equal(green, null);
    assert.equal(nightly, null);
    for (const field of Object.keys(inputs))
      tick({ ...inputs, [field]: "changed" });
    tick(null);
    tick(null);
    tick(inputs, { ...night, manual: true });
    assert.equal(calls.length, 8);
    sha = commit();
    tick();
    tick(inputs, nightlySlot(new Date("2026-12-19T18:00:00Z")));
    assert.equal(calls.length, 10);
    assert.equal(calls.at(-1).night.force, true);
    assert.equal(scheduleStatus(state).green, null);
  });
}

await test("only a confirmed registry outage retries the audit, preserving both attempts", (t) => {
  const { cwd, git, commit } = fixture(t);
  for (const dir of ["scripts", "node_modules"]) mkdirSync(join(cwd, dir));
  writeFileSync(
    join(cwd, "scripts/ci-test-shards.json"),
    readFileSync(join(import.meta.dirname, "ci-test-shards.json")),
  );
  writeFileSync(join(cwd, "scripts/plan-ci.mjs"), 'console.log("{}");');
  writeFileSync(
    join(cwd, "scripts/ci-dependencies-changed.mjs"),
    'console.log("true");',
  );
  writeFileSync(
    join(cwd, "scripts/check-dependencies-audit.mjs"),
    readFileSync(join(import.meta.dirname, "check-dependencies-audit.mjs")),
  );
  for (const file of ["package.json", "pnpm-lock.yaml"])
    writeFileSync(join(cwd, file), "{}");
  mkdirSync(join(cwd, ".local/bin"), { recursive: true });
  writeFileSync(join(cwd, ".local/bin/claude"), "");
  writeFileSync(
    join(cwd, ".local/bin/pnpm"),
    `#!/bin/sh
echo audit >> "$TMPDIR/calls"
if test "$OUTAGE" = yes; then echo '{"error":{"summary":"read ECONNRESET"}}'; elif test -d scripts; then echo '{"advisories":{"1":{"severity":"high","module_name":"foo"}}}'; else echo '{"advisories":{}}'; fi
`,
    { mode: 0o755 },
  );
  git("add", ".");
  const base = commit();
  for (const outage of ["yes", "no"]) {
    const tmp = mkdtempSync(join(tmpdir(), "bb-audit-test-"));
    t.after(() => rmSync(tmp, { recursive: true, force: true }));
    const result = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "local-ci.mjs"),
        "--native-diagnostics",
        "--no-queue",
        "--no-resume",
        "--stage",
        "full",
        "--only",
        "dependencies-audit",
        "--base",
        base,
        "--json",
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: cwd + ":" + process.env.PATH,
          HOME: cwd,
          TMPDIR: tmp,
          OUTAGE: outage,
        },
      },
    );
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(
      report.failure.kind,
      outage === "yes" ? "transient" : "unknown",
      result.stderr,
    );
    assert.equal(report.failure.retries, outage === "yes" ? 1 : 0);
    assert.equal(readFileSync(join(tmp, "calls"), "utf8"), "audit\naudit\n");
    if (outage === "yes") {
      const audit = report.results[0];
      assert.equal(audit.firstAttempt.failure.kind, "transient");
      assert.equal(
        audit.firstAttempt.durationMs + audit.attemptDurationMs,
        audit.durationMs,
      );
      assert.doesNotMatch(result.stdout, /ECONNRESET/u);
    }
  }
});

const MONDAY = "2026-12-21T04:00:00Z";

function deployment(t) {
  const origin = fixture(t);
  const { cwd, git } = origin;
  cpSync(import.meta.dirname, join(cwd, "scripts"), { recursive: true });
  writeFileSync(join(cwd, "scripts/local-ci.mjs"), FAKE_LOCAL_CI);
  git("add", ".");
  const first = origin.commit();
  const host = mkdtempSync(join(tmpdir(), "bb-host-"));
  t.after(() => rmSync(host, { recursive: true, force: true }));
  const root = join(host, "root");
  git("clone", "-q", cwd, root);
  mkdirSync(join(host, "bin"));
  mkdirSync(join(host, "tmp"));
  writeFileSync(join(host, "bin/pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(
    join(host, "clock.mjs"),
    `const Real = Date;
const shift = Real.parse(process.env.FAKE_NOW) - Real.now();
globalThis.Date = class extends Real {
  constructor(...args) { super(...(args.length ? args : [Real.now() + shift])); }
  static now() { return Real.now() + shift; }
};
`,
  );
  const state = join(host, "state/bb-ci/linux");
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  const records = () =>
    readdirSync(state)
      .filter((name) => /^\d+-[a-f0-9]{40}\.json$/u.test(name))
      .sort()
      .map((name) => read(join(state, name)));
  let ticks = 0;
  return {
    ...origin,
    first,
    state,
    records,
    read: (name) => read(join(state, name)),
    tmp: () => readdirSync(join(host, "tmp")),
    change(file, edit) {
      const path = join(cwd, file);
      if (edit) writeFileSync(path, edit(readFileSync(path, "utf8")));
      else rmSync(path);
      git("add", "-A", "scripts");
      git("commit", "-qm", "change " + file);
      return git("rev-parse", "HEAD");
    },
    tick({ now = MONDAY, fail = "", mode = "tick" } = {}) {
      return spawnSync("bash", [join(root, "scripts/ci-schedule"), mode], {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: join(host, "bin") + ":" + process.env.PATH,
          XDG_STATE_HOME: join(host, "state"),
          TMPDIR: join(host, "tmp"),
          NODE_OPTIONS: "--import=" + join(host, "clock.mjs"),
          FAKE_NOW: new Date(Date.parse(now) + ticks++ * 60000).toISOString(),
          FAIL_BATCH: fail,
        },
      });
    },
  };
}

const linux = { skip: process.platform !== "linux" };

await test(
  "a stale root runs the candidate's batch logic after Local CI renames a flag",
  linux,
  (t) => {
    const d = deployment(t);
    const cold = d.tick({ now: "2026-12-19T18:00:00Z" });
    assert.equal(cold.status, 0, cold.stderr);
    assert.equal(d.read("nightly.json").night.force, true);
    assert.equal(d.read("green.json").sha, d.first);

    d.change("scripts/local-ci.mjs", (s) =>
      s
        .replaceAll('"--purpose"', '"--reason"')
        .replace(
          "const args=process.argv;",
          'const args=process.argv;\nif(args.includes("--purpose")){console.error("Unknown option --purpose");process.exit(1);}',
        ),
    );
    const next = d.change("scripts/ci-schedule.mjs", (s) =>
      s.replace('"--purpose",', '"--reason",'),
    );
    const result = d.tick({ now: "2026-12-19T19:00:00Z" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(d.read("green.json").sha, next);
    assert.equal(d.read("green.json").base, d.first);
    assert.deepEqual(d.tmp(), []);
  },
);

await test(
  "a candidate without the batch entry uses the root's",
  linux,
  (t) => {
    const d = deployment(t);
    assert.equal(d.tick().status, 0);
    const old = d.change("scripts/ci-batch.mjs");
    const result = d.tick();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /no scripts\/ci-batch\.mjs/u);
    assert.equal(d.read("green.json").sha, old);
  },
);

for (const [name, broken, expected] of [
  ["does not load", () => "import './missing.mjs';\n", "entry-failed"],
  ["exits without a result", () => "process.exit(0);\n", "entry-failed"],
]) {
  await test(
    `a candidate entry that ${name} fails visibly and the next commit recovers`,
    linux,
    (t) => {
      const d = deployment(t);
      assert.equal(d.tick().status, 0);
      const nightly = d.read("nightly.json");
      const good = readFileSync(join(d.cwd, "scripts/ci-batch.mjs"), "utf8");
      const bad = d.change("scripts/ci-batch.mjs", broken);
      const tuesday = { now: "2026-12-22T04:00:00Z" };
      assert.equal(d.tick(tuesday).status, 1);
      assert.equal(d.tick(tuesday).status, 1);
      const failed = d.records().filter((record) => record.sha === bad);
      assert.equal(failed.length, 1);
      assert.equal(failed[0].status, "failed");
      assert.equal(failed[0].failure.phase, "scheduler-entry");
      assert.equal(failed[0].failure.kind, expected);
      assert.equal(d.read("poll.json").failedRecord, failed[0].record);
      assert.equal(d.read("green.json").sha, d.first);
      assert.deepEqual(d.read("nightly.json"), nightly);
      assert.deepEqual(d.tmp(), []);

      const fixed = d.change("scripts/ci-batch.mjs", () => good);
      const result = d.tick(tuesday);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(d.read("green.json").sha, fixed);
    },
  );
}

for (const step of ["preview", "execute"]) {
  await test(
    `a failed daily incremental ${step} is not dispatched again until something changes`,
    linux,
    (t) => {
      const d = deployment(t);
      assert.equal(d.tick().status, 0);
      const sha = d.commit();
      const fail = step === "preview" ? "docker-preview" : "check";
      const count = () => d.records().filter((r) => r.sha === sha).length;
      for (let poll = 0; poll < 3; poll++) {
        assert.equal(d.tick({ fail }).status, 1);
        assert.equal(count(), 1);
      }
      assert.equal(d.read("poll.json").failedRecord, d.records().at(-1).record);
      assert.equal(d.tick({ fail, mode: "incremental" }).status, 1);
      assert.equal(count(), 2);
      assert.equal(d.tick({ fail, now: "2026-12-22T04:00:00Z" }).status, 1);
      assert.equal(count(), 3);
      const next = d.commit();
      const result = d.tick({ now: "2026-12-22T04:00:00Z" });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(d.read("green.json").sha, next);
    },
  );
}

const quarantined = (d, file) =>
  readdirSync(d.state).filter((name) => name.startsWith(file + ".corrupt-"));

for (const file of ["green.json", "nightly.json"]) {
  await test(
    `corrupt ${file} is set aside and handled like a missing file`,
    linux,
    (t) => {
      const d = deployment(t);
      assert.equal(d.tick().status, 0);
      writeFileSync(join(d.state, file), "{");
      assert.match(scheduleStatus(d.state).error, /Corrupt scheduler state/u);
      assert.deepEqual(quarantined(d, file), [], "status only reads");
      if (file === "green.json") d.commit();

      const failed = d.tick({ fail: "check" });
      assert.equal(failed.status, 1, failed.stderr);
      assert.equal(d.records().at(-1).stage, "full");
      assert.ok(!readdirSync(d.state).includes(file), "nothing advanced");
      const [aside, ...others] = quarantined(d, file);
      assert.deepEqual(others, []);
      assert.equal(readFileSync(join(d.state, aside), "utf8"), "{");
      assert.deepEqual(scheduleStatus(d.state).corruptState, [aside]);

      const next = d.commit();
      const result = d.tick();
      assert.equal(result.status, 0, result.stderr);
      assert.equal(d.read(file).sha, next);
      assert.deepEqual(scheduleStatus(d.state).corruptState, [aside]);
    },
  );
}

await test(
  "a corrupt batch record does not block its candidate",
  linux,
  (t) => {
    const d = deployment(t);
    assert.equal(d.tick().status, 0);
    d.commit();
    assert.equal(d.tick({ fail: "check" }).status, 1);
    const { record } = d.records().at(-1);
    writeFileSync(record, "{");
    const result = d.tick();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(quarantined(d, basename(record)).length, 1);
  },
);

await test("newer state fails clearly and is left alone", linux, (t) => {
  const d = deployment(t);
  assert.equal(d.tick().status, 0);
  const content = '{"schemaVersion":3,"status":"passed"}';
  const message = /Unsupported scheduler state version 3 .*green\.json/u;
  writeFileSync(join(d.state, "green.json"), content);
  d.commit();
  const count = d.records().length;
  const result = d.tick();
  assert.equal(result.status, 1);
  assert.match(result.stderr, message);
  assert.equal(readFileSync(join(d.state, "green.json"), "utf8"), content);
  assert.equal(d.records().length, count + 1);
  assert.equal(d.records().at(-1).failure.phase, "state");
  assert.match(scheduleStatus(d.state).error, message);
});
