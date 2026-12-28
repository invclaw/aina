import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { planningTurboLock } from "./local-ci.mjs";

const root = resolve(import.meta.dirname, "..");
const script = (name) => join(import.meta.dirname, name);
const MAPPINGS = "scripts/ci-path-mappings.json";

function fixture(t, files = {}) {
  const home = mkdtempSync(join(tmpdir(), "ci-mappings-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const cwd = join(home, "repo");
  const bin = join(home, ".local/bin");
  mkdirSync(join(cwd, "node_modules/.bin"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), "");
  const calls = join(home, "turbo-calls");
  writeFileSync(
    join(cwd, "node_modules/.bin/turbo"),
    `#!/bin/sh\nif [ "$1" = --version ]; then echo ${planningTurboLock(root).version}; exit; fi\necho "$@" >> '${calls}'\necho "query exploded" >&2\nexit 1\n`,
    { mode: 0o755 },
  );
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const put = (path, contents = "changed\n") => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), contents);
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "--allow-empty", "-m", "change");
    return git("rev-parse", "HEAD");
  };
  git("init", "--initial-branch=main");
  put(".git/info/exclude", "node_modules/\n");
  git("config", "user.name", "CI Test");
  git("config", "user.email", "ci@example.test");
  git("config", "commit.gpgsign", "false");
  for (const [path, contents] of Object.entries(files)) put(path, contents);
  put("README.md", "base\n");
  const base = commit();
  const run = (name, args, options = {}) =>
    spawnSync(process.execPath, [script(name), ...args], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        TMPDIR: home,
        HOME: home,
      },
      ...options,
    });
  return {
    inventory: () => run("check-ci-mappings.mjs", ["--list-unmapped"]),
    home,
    cwd,
    base,
    git,
    put,
    commit,
    turboCalls: () => (existsSync(calls) ? readFileSync(calls, "utf8") : ""),
    check: (from = base) =>
      run("check-ci-mappings.mjs", ["--base", from, "--head", "HEAD"]),
    push: (sha, from = base) =>
      run("safari/push.mjs", ["--dry-run"], {
        input: `refs/heads/topic ${sha} refs/heads/topic ${from}\n`,
      }),
    local: (args = []) =>
      run("local-ci.mjs", [
        "--native-diagnostics",
        "--dry-run",
        "--queue-dir",
        join(home, "queue"),
        "--base",
        base,
        ...args,
      ]),
  };
}

const mappings = (data) => JSON.stringify(data);

function assertBlocked(result, code, ...details) {
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, new RegExp(code, "u"));
  for (const detail of details)
    assert.ok(result.stderr.includes(detail), `${detail}\n${result.stderr}`);
}

await test("every PR entry point lists all gaps before any Turbo query or queueing", (t) => {
  const f = fixture(t);
  f.put("new-tooling/settings.json");
  f.put("scripts/new-maintenance-check.mjs");
  f.put("apps/app/src/index.ts");
  f.put("package.json", "{}");
  const sha = f.commit();
  const gaps = [
    "new-tooling/settings.json",
    "scripts/new-maintenance-check.mjs",
    "docs/ci-selector-guidelines.md",
    MAPPINGS,
    "node scripts/check-ci-mappings.mjs --base",
  ];
  const report = join(f.home, "report.md");
  writeFileSync(report, "## Local Equivalent CI (PASS)\n");
  assertBlocked(f.check(), "CI_MAPPING_REQUIRED", ...gaps);
  assertBlocked(f.push(sha), "CI_MAPPING_REQUIRED", ...gaps);
  for (const args of [[], ["--stage", "full"], ["--full", "--json"]]) {
    const result = f.local([...args, "--report-file", report]);
    assertBlocked(result, "CI_MAPPING_REQUIRED", ...gaps);
    assert.equal(result.stdout, "");
  }
  assert.equal(f.turboCalls(), "");
  assert.equal(existsSync(join(f.home, "queue")), false);
  assert.match(readFileSync(report, "utf8"), /FAIL[^]*CI_MAPPING_REQUIRED/u);
  assert.ok(existsSync(join(root, "docs/ci-selector-guidelines.md")));
});

await test("query and baseline failures are evidence errors, not mapping work", (t) => {
  const f = fixture(t);
  f.put("apps/app/src/index.ts");
  f.commit();
  const missing = f.local(["--base", "f".repeat(40)]);
  assertBlocked(missing, "CI_EVIDENCE_INVALID");
  assert.equal(f.turboCalls(), "");
  f.put("pnpm-lock.yaml", readFileSync(join(root, "pnpm-lock.yaml")));
  f.commit();
  const query = f.local();
  assertBlocked(query, "CI_EVIDENCE_INVALID", "query exploded");
  assert.equal(query.stdout, "");
  assert.match(f.turboCalls(), /query affected/u);
  for (const result of [missing, query]) {
    assert.doesNotMatch(result.stderr, /CI_MAPPING|ci-selector-guidelines/u);
    assert.doesNotMatch(result.stderr, /full CI|full Linux/u);
  }
});

await test("only full runs of a commit already on main skip diff classification", (t) => {
  const f = fixture(t);
  for (const name of ["plan-ci.mjs", "ci-dependencies-changed.mjs"])
    f.put("scripts/" + name, `import "${pathToFileURL(script(name)).href}";`);
  f.put(
    "scripts/ci-test-shards.json",
    readFileSync(script("ci-test-shards.json")),
  );
  f.put("scripts/unclassified.mjs");
  const sha = f.commit();
  f.git("update-ref", "refs/remotes/origin/main", sha);
  assertBlocked(f.local(), "CI_MAPPING_REQUIRED");
  assertBlocked(f.local(["--stage", "incremental"]), "CI_MAPPING_REQUIRED");
  const scheduled = f.local(["--stage", "full", "--json"]);
  assert.equal(scheduled.status, 0, scheduled.stderr);
  const preview = JSON.parse(scheduled.stdout);
  assert.equal(preview.stage, "full");
  assert.match(preview.planReason, /full Linux/u);
});

await test("a reusable rule covers the next file while adjacent paths stay blocked", (t) => {
  const f = fixture(t, {
    "packages/scripts/package.json": '{"name":"@bb/scripts"}',
  });
  f.put("scripts/monthly-email/render.mjs");
  f.commit();
  assertBlocked(f.check(), "CI_MAPPING_REQUIRED");
  f.put(MAPPINGS, mappings({ repository: ["scripts/monthly-email/"] }));
  const fixed = f.commit();
  const passed = f.check();
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(
    passed.stdout,
    /scripts\/monthly-email\/render\.mjs\trepository/u,
  );
  assert.equal(f.push(fixed).status, 0);
  f.put("scripts/monthly-email/send.mjs");
  f.commit();
  assert.equal(f.check(fixed).status, 0);
  f.put("scripts/monthly-report.mjs");
  f.commit();
  assertBlocked(
    f.check(fixed),
    "CI_MAPPING_REQUIRED",
    "scripts/monthly-report.mjs",
  );
});

await test("a directory mapping excludes siblings with the same name prefix", (t) => {
  const f = fixture(t, {
    [MAPPINGS]: mappings({ repository: ["tools/release/"] }),
    "tools/release/build.mjs": "base\n",
  });
  f.put("tools/release/nested/check.mjs");
  const covered = f.commit();
  assert.equal(f.check().status, 0);
  const sibling = "tools/release-old/check.mjs";
  f.put(sibling);
  const head = f.commit();
  assertBlocked(f.check(covered), "CI_MAPPING_REQUIRED", sibling);
  assertBlocked(f.push(head), "CI_MAPPING_REQUIRED", sibling);
  assert.equal(f.turboCalls(), "");
});

await test("untouched backlog passes, while editing, deleting or moving it needs a rule", (t) => {
  const f = fixture(t, { "scripts/legacy.mjs": "old\n" });
  f.put("apps/app/src/index.ts");
  f.commit();
  assert.equal(f.check().status, 0);
  assert.equal(f.inventory().stdout, "scripts/legacy.mjs\n");
  for (const change of [
    () => f.put("scripts/legacy.mjs"),
    () => rmSync(join(f.cwd, "scripts/legacy.mjs")),
    () => {
      f.put("apps/app/scripts/legacy.mjs", "old\n");
      rmSync(join(f.cwd, "scripts/legacy.mjs"));
    },
  ]) {
    f.git("reset", "--hard", f.base);
    change();
    f.commit();
    assertBlocked(f.check(), "CI_MAPPING_REQUIRED", "scripts/legacy.mjs");
    f.put(MAPPINGS, mappings({ repository: ["scripts/legacy.mjs"] }));
    f.commit();
    const result = f.check();
    assert.equal(result.status, 0, result.stderr);
  }
});

await test("inventory reports unused mappings without blocking or mixing them with gaps", (t) => {
  const f = fixture(t, {
    [MAPPINGS]: mappings({ repository: ["scripts/legacy.mjs"] }),
  });
  const inventory = f.inventory();
  assert.equal(inventory.status, 0, inventory.stderr);
  assert.equal(inventory.stdout, "");
  assert.match(
    inventory.stderr,
    /Unused mapping: repository:scripts\/legacy.mjs/u,
  );
});

await test("routine mapping data cannot weaken, override or approve coverage", (t) => {
  const f = fixture(t, {
    [MAPPINGS]: mappings({
      repository: ["scripts/build.mjs", "tools/"],
    }),
    "scripts/build.mjs": "build\n",
    "tools/a.mjs": "a\n",
    "scripts/safari/rule.mjs": "rule\n",
  });
  const kept = ["scripts/build.mjs", "tools/"];
  const cases = [
    "{ not json",
    mappings({ repository: kept, approved: true }),
    mappings({ repository: kept, commands: ["true"] }),
    mappings({ repository: [...kept, "scripts/"] }),
    mappings({ repository: [...kept, "new/*.mjs"] }),
    mappings({ repository: kept, maintenance: ["tools/a.mjs"] }),
    mappings({ repository: [...kept, "scripts/build.mjs"] }),
    mappings({ repository: [...kept, "scripts/nothing-here.mjs"] }),
    mappings({ repository: kept, maintenance: [MAPPINGS] }),
    mappings({ repository: kept, docs: ["scripts/check-i18n.mjs"] }),
    mappings({ repository: kept, maintenance: ["packages/plugin-sdk/"] }),
    mappings({ repository: kept, maintenance: ["scripts/lib/ci-checks.mjs"] }),
    mappings({ repository: kept, maintenance: ["scripts/safari/rule.mjs"] }),
    mappings({ repository: ["scripts/build.mjs"] }),
    mappings({ repository: ["tools/"], maintenance: ["scripts/build.mjs"] }),
    mappings({ repository: ["scripts/build.mjs", "tools/a.mjs"] }),
  ];
  for (const data of cases) {
    f.git("reset", "--hard", f.base);
    f.put(MAPPINGS, data);
    f.commit();
    assertBlocked(f.check(), "CI_MAPPING_INVALID");
  }
  f.git("reset", "--hard", f.base);
  f.put("tools/new.sh");
  f.put(MAPPINGS, mappings({ repository: kept, docs: ["tools/new.sh"] }));
  f.commit();
  assertBlocked(f.check(), "CI_MAPPING_INVALID");
  f.git("reset", "--hard", f.base);
  rmSync(join(f.cwd, MAPPINGS));
  f.commit();
  assertBlocked(f.check(), "CI_MAPPING_INVALID", "was removed");
  f.git("reset", "--hard", f.base);
  rmSync(join(f.cwd, "scripts/build.mjs"));
  f.put(MAPPINGS, mappings({ repository: ["tools/"] }));
  f.commit();
  const result = f.check();
  assert.equal(result.status, 0, result.stderr);
});
