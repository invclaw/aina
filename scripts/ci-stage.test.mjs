import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  statSync,
  accessSync,
  constants,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { batch, nightlySlot, validateReport } from "./ci-schedule.mjs";
import { relatedTests } from "./safari/related.mjs";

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
  "a pinned checkout supplies both plans and reports, failed retries leave the previous range pending",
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
    writeFileSync(
      join(cwd, "scripts/local-ci.mjs"),
      `
 import {execFileSync} from "node:child_process";
 import {writeFileSync} from "node:fs";
 import {dirname} from "node:path";
 if(dirname(process.cwd())!==process.env.TMPDIR)throw new Error("Git mount must use temporary storage outside private state");
 const args=process.argv;
 const full=args.includes("full");
 const mode=args.includes("--docker")?"docker":"native";
 const ids=["version-lockstep","plugin-sdk-version","safari","source-nul","provider-ratchet","repo-rules","test-process-identity","maintenance-fixtures","branch-ref-owner","ci-parity"];
 if(full)ids.push("build","static","test:integration","render-invariants","plugin-forks","package-smoke","bb-box-platform","bb-box-machines","bb-box-package","bb-box-static","test:server (2 shards)","test:app (8 shards)","test:plugins-1","test:plugins-2","test:packages-host","test:packages-build","test:packages-other","format","sdk-build","bundle-budget","mcp-gateway","query-functions");
 if(mode==="native")ids.splice(0,ids.length,...args[args.indexOf("--only")+1].split(","));
 const unverified=full&&mode==="docker"?[{id:"appimage-lifecycle"},{id:"fork-maintenance"}]:[];
 const meta={headSha:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),treeSha:"tree",stage:full?"full":"incremental",baseSha:args[args.indexOf("--base")+1],dirty:false};
 if(args.includes("--dry-run")) console.log(JSON.stringify({...meta,executionMode:mode,unverified,steps:ids.map(id=>({id,status:"run"}))}));
 else {
 if(!args.includes("--retry-failed"))process.exit(1);
 writeFileSync(args[args.indexOf("--report-file")+1],JSON.stringify({...meta,schemaVersion:2,environment:{mode},coverage:{unverified},outcome:"incomplete",platform:"linux",ok:true,results:ids.map(id=>({id,status:"passed"}))}));
 if(process.env.FAIL_BATCH)process.exit(1);
 }
 `,
    );
    writeFileSync(join(cwd, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    git("add", ".");
    const first = commit();
    git("remote", "add", "origin", cwd);
    const run = (fail = "") =>
      spawnSync(
        process.execPath,
        [join(import.meta.dirname, "ci-schedule.mjs"), state, "incremental"],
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
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const green = () => JSON.parse(readFileSync(join(state, "green.json")));
    assert.equal(green().sha, first);
    const second = commit();
    assert.notEqual(run("yes").status, 0);
    assert.deepEqual(readdirSync(temp), []);
    assert.equal(green().sha, first);
    assert.equal(run().status, 0);
    assert.equal(green().base, first);
    assert.equal(green().sha, second);
    assert.deepEqual(readdirSync(temp), []);
    assert.match(green().candidates, /#99/u);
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
  assert.ok(policy().packaging);
});

await test("Local CI retries only failed checks and returns nonzero on persistent failure", (t) => {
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
    'import {appendFileSync,readFileSync} from "node:fs";appendFileSync("attempts","b"); if(readFileSync("attempts","utf8")==="ab") console.log("Cached: 1 cached, 2 total"); console.error("version drift");process.exit(1);',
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
      "--retry-failed",
      "--base",
      base,
      "--json",
    ],
    { cwd, encoding: "utf8", env: { ...process.env, TMPDIR: cwd } },
  );
  assert.equal(result.status, 1);
  assert.equal(readFileSync(join(cwd, "attempts"), "utf8"), "abb");
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  const failed = report.results[1];
  assert.match(
    failed.firstFailure,
    /Cached: 1 cached, 2 total\nversion drift/u,
  );
  assert.match(failed.tail, /version drift/u);
  assert.deepEqual(failed.cacheSummary, []);
  assert.deepEqual(failed.firstAttempt.cacheSummary, [
    "Cached: 1 cached, 2 total",
  ]);
  assert.ok(failed.durationMs >= failed.firstAttempt.durationMs);
  assert.notEqual(failed.firstAttempt.logPath, failed.logPath);
  for (const path of [failed.firstAttempt.logPath, failed.logPath])
    assert.match(readFileSync(path, "utf8"), /version drift/);
});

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
        "--retry-failed",
        "--only",
        "bb-box-static",
        "--continue-on-error",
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

await test("relatedTests resolves reverse-import consumers, suffix tests, and falls back safely", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bb-related-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (rel, content) => {
    const full = join(dir, rel);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  };
  write(
    "tsconfig.json",
    `{
      // JSONC comment in tsconfig
      "compilerOptions": {
        "paths": {
          "@/*": ["./src/*"],
        },
      },
    }`,
  );
  write("src/cache-owner.ts", "export const owner = 1;\n");
  write(
    "src/mutations.ts",
    'import { owner } from "./cache-owner.js";\nexport const m = owner;\n',
  );
  write(
    "src/RootView.contract.test.tsx",
    'import { m } from "@/mutations";\nexport const x = m;\n',
  );
  write("src/widget.ts", "export const w = 1;\n");
  write("src/widget.dom.test.tsx", "export {};\n");
  write("src/untested.ts", "export const lonely = 1;\n");
  write("locales/en.json", '{"ok":"OK"}\n');
  write("src/locales/en/core.ts", "export default { ok: 'OK' };\n");
  write(
    "src/locale-packs.ts",
    'export const packs = import.meta.glob<unknown>("./locales/*/*.{ts,json}");\n',
  );
  write(
    "src/locale-packs.test.ts",
    'import { packs } from "./locale-packs";\nexport const p = packs;\n',
  );
  write("src/sidebar.bench.test.tsx", 'import { w } from "./widget";\n');
  write("src/test/setup.ts", "export const setup = true;\n");
  write(
    "src/setup-user.test.ts",
    'import { setup } from "./test/setup";\nexport const s = setup;\n',
  );
  write("src/e2e.spec.ts", "export {};\n");

  assert.deepEqual(
    relatedTests(dir, ["src/cache-owner.ts", "src/RootView.contract.test.tsx"]),
    ["src/RootView.contract.test.tsx"],
  );
  assert.deepEqual(relatedTests(dir, ["src/widget.ts"]), [
    "src/widget.dom.test.tsx",
  ]);
  assert.deepEqual(relatedTests(dir, ["src/locales/en/core.ts"]), [
    "src/locale-packs.test.ts",
  ]);
  assert.deepEqual(relatedTests(dir, ["src/sidebar.bench.test.tsx"]), []);
  assert.deepEqual(relatedTests(dir, ["src/test/setup.ts"]), []);
  assert.deepEqual(relatedTests(dir, ["src/e2e.spec.ts"]), []);
  assert.deepEqual(relatedTests(dir, ["src/untested.ts"]), []);
  assert.deepEqual(relatedTests(dir, ["locales/en.json"]), []);
  assert.deepEqual(relatedTests(dir, ["src/deleted.ts"]), []);

  write("src/hub.ts", "export const hub = 1;\n");
  for (let i = 0; i < 20; i += 1) {
    write(
      `src/consumer-${i}.test.ts`,
      'import { hub } from "./hub";\nexport const v = hub;\n',
    );
  }
  assert.deepEqual(relatedTests(dir, ["src/hub.ts"]), []);
});
