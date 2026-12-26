import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  }).trim();
const compare = (cwd, revision, version, pin) =>
  execFileSync(
    process.execPath,
    [join(import.meta.dirname, "upstream-review.mjs"), revision, version, pin],
    { cwd, encoding: "utf8", stdio: "pipe" },
  );

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bb-review-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "test@example.org");
  function write(path, value) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  }
  function commit(subject) {
    git(root, "add", ".");
    git(root, "commit", "-qm", subject);
    return git(root, "rev-parse", "HEAD");
  }
  return { root, write, commit };
}

await test("directory split can block merging without any conflicted paths", (t) => {
  const { root, write, commit } = fixture(t);
  write("z/b", "b");
  write("z/c", "c");
  commit("base");
  git(root, "switch", "-qc", "stable");
  write("z/d", "d");
  const release = commit("add d");
  git(root, "tag", "v1.0.0");
  git(root, "switch", "-q", "main");
  for (const [file, dir] of [
    ["b", "y"],
    ["c", "w"],
  ]) {
    mkdirSync(join(root, dir));
    git(root, "mv", "z/" + file, dir + "/" + file);
  }
  const project = commit("split");
  const facts = JSON.parse(compare(root, project, "v1.0.0", release));
  assert.equal(facts.conflicted, true);
  assert.deepEqual(facts.conflicts, []);
  assert.equal(
    JSON.parse(compare(root, release, "v1.0.0", release)).conflicted,
    false,
  );
});

await test("pinned upstream facts are reproducible across clones without ref changes", (t) => {
  const { root, write, commit } = fixture(t);
  const paths = [
    "domain",
    "plugin-sdk",
    "server-contract",
    "host-daemon-contract",
    "provider-bridge-protocol",
    "sdk",
    "provider-bridge-acp",
    "query-tags",
    "skill-index",
    "process-utils",
    "text-utils",
  ]
    .map((pkg) => "packages/" + pkg + "/src/index.ts")
    .sort();
  function mode(value) {
    for (const path of paths) write(path, `export type Mode = "${value}";\n`);
  }
  mode("base");
  commit("initial");
  write("shared", "base");
  const base = commit("shared");
  git(root, "switch", "-qc", "stable");
  write("upstream-only", "new");
  commit("docs");
  write("shared", "common");
  mode("new");
  const release = commit("fix(sdk): support new mode");
  const tag = "desktop-v1.0.0";
  git(root, "tag", "-a", tag, "-m", "stable");
  git(root, "switch", "-q", "main");
  write("shared", "common");
  commit("fix: local change");
  mode("local");
  const project = commit("custom mode");
  const outputs = ["one", "two"].map((name) => {
    const cwd = join(root, name);
    git(root, "clone", "-q", "--no-local", root, cwd);
    git(cwd, "config", "diff.noprefix", name === "one" ? "true" : "false");
    const refs = () =>
      git(cwd, "for-each-ref", "--format=%(refname) %(objectname)");
    const before = refs();
    const run = (version, pin, revision = project) =>
      compare(cwd, revision, version, pin);
    assert.throws(() => run(tag, project), /pin mismatch/);
    assert.throws(() => run("v1.0.0-beta", release), /stable/);
    assert.throws(
      () => run(tag, release, git(cwd, "rev-parse", tag)),
      /project commit/,
    );
    const output = run(tag, release);
    assert.equal(refs(), before);
    return output;
  });
  assert.equal(outputs[0], outputs[1]);
  const facts = JSON.parse(outputs[0]);
  assert.equal(facts.base, base);
  assert.equal(facts.conflicted, true);
  assert.deepEqual(facts.conflicts, paths);
  assert.deepEqual(facts.overlap, [...paths, "shared"]);
  for (const patch of [facts.apiDiff, facts.localApiDiff]) {
    for (const path of paths) assert.ok(patch.includes(path), path);
    assert.doesNotMatch(patch, /upstream-only|shared/);
  }
  assert.match(facts.localApiDiff, /\+export type Mode = "local"/);
  assert.match(facts.apiDiff, /\+export type Mode = "new"/);
  assert.deepEqual(facts.candidateFixes, [
    { commit: release, subject: "fix(sdk): support new mode" },
  ]);
});

await test("upstream intake distinguishes clean, equivalent and conflicting patches and resumes from a pin", (t) => {
  const { root, write, commit } = fixture(t);
  write("common", "original");
  const base = commit("base");
  git(root, "switch", "-qc", "upstream");
  write("added", "new");
  const first = commit("Avoid doing the same work twice");
  write("shared", "same");
  const second = commit("Include a change already applied locally");
  write("common", "upstream");
  const tip = commit("Change the default");
  git(root, "switch", "-q", "main");
  write("shared", "same");
  commit("Local equivalent");
  write("common", "local");
  const project = commit(
    `Adapt the default\n\n(cherry picked from commit ${tip})`,
  );
  const refs = () => git(root, "show-ref");
  const before = refs();
  const scan = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          join(
            import.meta.dirname,
            "../.bb/skills/upstream-intake/scripts/scan.mjs",
          ),
          project,
          tip,
          ...args,
        ],
        { cwd: root, encoding: "utf8", stdio: "pipe" },
      ),
    );
  const report = scan();
  assert.equal(report.base, base);
  assert.deepEqual(
    report.candidates.filter((c) => c.sourceRecorded).map((c) => c.commit),
    [tip],
  );
  assert.deepEqual(
    report.candidates.map(({ commit, trial, patchMatch, conflicts }) => [
      commit,
      trial,
      patchMatch,
      conflicts,
    ]),
    [
      [first, "clean", false, []],
      [second, "unchanged", true, []],
      [tip, "conflict", false, ["common"]],
    ],
  );
  assert.deepEqual(scan(first).candidates, report.candidates.slice(1));
  assert.deepEqual(scan(tip).candidates, []);
  assert.throws(() => scan(project));
  assert.throws(() => scan("main"));
  assert.equal(refs(), before);
  assert.equal(git(root, "status", "--porcelain"), "");
});
