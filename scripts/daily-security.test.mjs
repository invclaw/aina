import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

await test("daily security proposes a lockfile fix from remote main without moving either main", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "bb-daily-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    ...process.env,
    PATH: cwd + ":" + process.env.PATH,
    RECORD: join(cwd, "pr"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const git = (...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  git("init", "-qb", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(cwd, "pnpm-lock.yaml"), "old");
  git("add", ".");
  git("commit", "-qm", "stable");
  const base = git("rev-parse", "HEAD");
  git("init", "--bare", "-qb", "main", ".git/remote.git");
  git("remote", "add", "origin", join(cwd, ".git/remote.git"));
  git("push", "-q", "origin", "main");
  git("commit", "--allow-empty", "-qm", "unshared");
  const local = git("rev-parse", "HEAD");
  writeFileSync(
    join(cwd, "pnpm"),
    '#!/bin/sh\nif [ "$1 $2" = "audit --fix=update" ]; then echo "${FIX:-fixed}" >pnpm-lock.yaml; elif [ "$#" = 1 ]; then exit "${AUDIT_STATUS:-0}"; else grep -q fixed pnpm-lock.yaml; fi\n',
    { mode: 0o755 },
  );
  writeFileSync(
    join(cwd, "gh"),
    `#!/bin/sh
case "$1 $2" in
  "api --paginate") echo "$OPEN";;
  "pr create") echo "$@" >>"$RECORD";;
  *) exit 2;;
esac
`,
    { mode: 0o755 },
  );
  const run = (options = {}) =>
    execFileSync(
      "bash",
      [new URL("./daily-security", import.meta.url).pathname],
      { cwd, env: { ...env, OPEN: "", ...options }, encoding: "utf8" },
    );
  run();
  const pr = readFileSync(env.RECORD, "utf8");
  assert.match(pr, /pr create .*--base main --head security\//);
  const branch = pr.match(/--head (\S+)/)[1];
  const head = git("ls-remote", "origin", "refs/heads/" + branch).split(
    "\t",
  )[0];
  assert.equal(git("rev-parse", head + "^"), base);
  assert.equal(git("show", head + ":pnpm-lock.yaml"), "fixed");
  const OPEN = head + "\thttps://github.com/invclaw/aina/pull/72";
  assert.match(run({ OPEN }), /pull\/72/);
  assert.throws(() => run({ OPEN, AUDIT_STATUS: "1" }), { status: 1 });
  assert.equal(readFileSync(env.RECORD, "utf8"), pr);
  assert.equal(
    git("ls-remote", "origin", "refs/heads/security/*").split("\n").length,
    1,
  );
  run({ OPEN, FIX: "fixed-again" });
  assert.equal(readFileSync(env.RECORD, "utf8").match(/pr create/g).length, 2);
  assert.equal(
    git("ls-remote", "origin", "refs/heads/main").split("\t")[0],
    base,
  );
  assert.equal(git("rev-parse", "main"), local);
});
