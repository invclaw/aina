import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseNpmPackFilename } from "./fork-release/package-runtime.mjs";
import {
  buildCutoverScript,
  buildReleaseNotes,
  buildReleaseSteps,
  computeNextTag,
  databaseMigrationsChanged,
  detectHostTarget,
  parseCliArgs,
} from "./local-release.mjs";

await test("parseNpmPackFilename supports npm 11 array and npm 12 object JSON formats", () => {
  assert.equal(
    parseNpmPackFilename(JSON.stringify([{ filename: "bb-app-0.52.0.tgz" }])),
    "bb-app-0.52.0.tgz",
  );
  assert.equal(
    parseNpmPackFilename(
      JSON.stringify({ "bb-app": { filename: "bb-app-0.52.0.tgz" } }),
    ),
    "bb-app-0.52.0.tgz",
  );
  assert.throws(() => parseNpmPackFilename("[]"), /Invalid npm pack result/);
});

await test("detectHostTarget adapts to native Linux, macOS arm64, and Windows x64 hosts", () => {
  assert.deepEqual(detectHostTarget("linux", "x64"), {
    kind: "linux-runtime",
    platform: "linux",
    arch: "x64",
    label: "linux-x64",
    defaultWithSdk: true,
    supportsInstall: true,
  });
  assert.equal(detectHostTarget("linux", "arm64").label, "linux-arm64");
  assert.equal(detectHostTarget("darwin", "arm64").kind, "macos-desktop");
  assert.equal(detectHostTarget("win32", "x64").kind, "windows-desktop");
  assert.throws(
    () => detectHostTarget("darwin", "x64"),
    /Unsupported local release host/,
  );
});

await test("computeNextTag increments dated fork revisions cleanly", () => {
  assert.equal(
    computeNextTag({
      version: "0.52.0",
      date: "20261218",
      existingTags: [
        "fork-v0.52.0-20261217.3",
        "fork-v0.52.0-20261218.1",
        "fork-v0.52.0-20261218.2",
      ],
    }),
    "fork-v0.52.0-20261218.3",
  );
  assert.equal(
    computeNextTag({
      version: "0.52.0",
      date: "20261219",
      existingTags: ["fork-v0.52.0-20261218.2"],
    }),
    "fork-v0.52.0-20261219.1",
  );
});

await test("parseCliArgs validates flags and host-specific constraints", () => {
  const linuxTarget = detectHostTarget("linux", "x64");
  const macTarget = detectHostTarget("darwin", "arm64");

  const linuxOpts = parseCliArgs(["--install", "--dry-run"], linuxTarget);
  assert.equal(linuxOpts.withSdk, true);
  assert.equal(linuxOpts.install, true);
  assert.equal(linuxOpts.repo, "invclaw/aina");
  assert.equal(
    parseCliArgs(["--publish", "--repo", "example/fork"], linuxTarget).repo,
    "example/fork",
  );

  const winTarget = detectHostTarget("win32", "x64");
  const nightlyOpts = parseCliArgs(["--channel", "nightly"], winTarget);
  assert.equal(nightlyOpts.channel, "nightly");
  assert.throws(
    () => parseCliArgs(["--channel", "nightly"], linuxTarget),
    /only supported for Windows/,
  );
  assert.throws(
    () => parseCliArgs(["--channel", "canary"], winTarget),
    /Invalid --channel/,
  );

  const macOpts = parseCliArgs(["--publish", "--draft"], macTarget);
  assert.equal(macOpts.withSdk, false);
  assert.equal(macOpts.draft, true);

  assert.throws(
    () => parseCliArgs(["--install"], macTarget),
    /--install is only supported on Linux/,
  );
  assert.throws(
    () => parseCliArgs(["--draft"], linuxTarget),
    /--draft requires --publish/,
  );
  assert.throws(
    () => parseCliArgs(["--tag", "v0.52.0"], linuxTarget),
    /Invalid --tag/,
  );
});

await test("buildReleaseSteps selects native pipeline per host platform", () => {
  const base = {
    tag: "fork-v0.52.0-20261218.2",
    sourceSha: "10b21a274e516c86c68fc649169161556814be0a",
    outputDir: "/tmp/out",
    repoSlug: "invclaw/aina",
    skipMaintenanceTests: false,
    runnerTemp: "/tmp/run",
    hasWebkit16: false,
  };

  const linuxSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("linux", "x64"),
    withSdk: true,
  }).map((step) => step.id);
  assert.deepEqual(linuxSteps, [
    "verify-tag",
    "install-deps",
    "fork-maintenance",
    "launcher-check",
    "smoke-tarball",
    "check-native-modules",
    "package-runtime",
    "smoke-runtime",
    "package-and-smoke-sdk",
  ]);

  const macSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("darwin", "arm64"),
    withSdk: false,
  }).map((step) => step.id);
  assert.deepEqual(macSteps, [
    "verify-tag",
    "install-deps",
    "build-and-smoke-macos-dmg",
  ]);

  const winSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("win32", "x64"),
    withSdk: false,
  }).map((step) => step.id);
  assert.deepEqual(winSteps, [
    "install-deps",
    "configure-windows-version",
    "build-windows-installer",
    "smoke-windows-desktop",
    "windows-version-feed",
    "stage-windows-assets",
    "verify-windows-assets",
  ]);

  const winNightlySteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("win32", "x64"),
    withSdk: false,
    channel: "nightly",
  });
  const stageStep = winNightlySteps.find(
    (step) => step.id === "stage-windows-assets",
  );
  assert.equal(stageStep.env.BB_DESKTOP_RELEASE_CHANNEL, "nightly");
  assert.equal(
    stageStep.env.BB_DESKTOP_UPDATE_BASE_URL,
    "https://github.com/invclaw/aina/releases/download/fork-desktop-nightly/",
  );

  const notes = buildReleaseNotes({
    repoSlug: "invclaw/aina",
    tag: base.tag,
    sourceSha: base.sourceSha,
    hostLabels: ["linux-x64"],
    withSdk: true,
  });
  assert.match(notes, /commit 10b21a274e516c86c68fc649169161556814be0a\./);
  assert.match(notes, /linux-x64/);
  const nightlyNotes = buildReleaseNotes({
    repoSlug: "invclaw/aina",
    tag: base.tag,
    sourceSha: base.sourceSha,
    hostLabels: ["windows-x64"],
    withSdk: false,
    channel: "nightly",
  });
  assert.match(nightlyNotes, /Prebuilt aina Nightly from commit/);
});

function runCutover({ backupDatabase, health = "ok", copyFails = false }) {
  const root = mkdtempSync(join(tmpdir(), "bb-cutover-test-"));
  const path = (...parts) => join(root, ...parts);
  const stub = (file, body) => {
    writeFileSync(file, `#!/bin/bash\n${body}\n`);
    chmodSync(file, 0o755);
  };
  for (const dir of [
    "stubs",
    "new/bin",
    "home/.local/bin",
    "data/db-backups/older",
  ]) {
    mkdirSync(path(dir), { recursive: true });
  }
  writeFileSync(path("data/bb.db"), "before");
  writeFileSync(path("data/bb.db-wal"), "before-wal");
  writeFileSync(path("data/db-backups/older/bb.db"), "older");
  writeFileSync(path("dropin"), "old-dropin\n");
  writeFileSync(path("config.json"), JSON.stringify({ service: {} }));
  writeFileSync(path("cli.mjs"), "");
  symlinkSync(process.execPath, path("new/bin/node"));
  stub(path("home/.local/bin/bb"), "echo 2.0.0");
  stub(path("stubs/sleep"), "exit 0");
  if (copyFails) stub(path("stubs/cp"), "exit 1");
  stub(
    path("stubs/curl"),
    health === "ok"
      ? `echo '{"currentCommit":"new-sha","currentVersion":"2.0.0"}'`
      : "exit 1",
  );
  stub(
    path("stubs/systemctl"),
    `echo "$1" >> '${path("calls")}'
case "$*" in
  start*) if grep -q ExecStart '${path("dropin")}'; then echo migrated > '${path("data/bb.db")}'; rm -f '${path("data/bb.db-wal")}'; fi ;;
  is-active*|*ActiveState*) echo active ;;
  *NRestarts*) echo 0 ;;
  *WorkingDirectory*) echo '${path("new")}' ;;
esac`,
  );
  writeFileSync(
    path("cutover.sh"),
    buildCutoverScript({
      unit: "bb-test.service",
      dropInPath: path("dropin"),
      configPath: path("config.json"),
      cliScript: path("cli.mjs"),
      targetDir: path("new"),
      sourceSha: "new-sha",
      expectedVer: "2.0.0",
      cliBackup: path("rollback/cli"),
      resultFile: path("result.json"),
      logFile: path("log"),
      cliHome: path("home"),
      dataDir: path("data"),
      bindHost: "127.0.0.1",
      serverPort: 1,
      daemonPort: 2,
      cutoverId: "current",
      backupDatabase,
    }),
  );
  const child = spawnSync("bash", [path("cutover.sh")], {
    env: { ...process.env, PATH: `${path("stubs")}:${process.env.PATH}` },
    encoding: "utf8",
  });
  try {
    const read = (file) =>
      existsSync(path(file)) ? readFileSync(path(file), "utf8").trim() : null;
    return {
      status: child.status,
      result: JSON.parse(read("result.json") ?? "null"),
      database: read("data/bb.db"),
      wal: read("data/bb.db-wal"),
      dropIn: read("dropin"),
      starts: read("calls")
        .split("\n")
        .filter((call) => call === "start").length,
      backups: readdirSync(path("data/db-backups")),
      backedUp: read("data/db-backups/current/bb.db"),
      failedUpgrade: read("data/db-backups/current/failed-upgrade/bb.db"),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const linuxOnly = { skip: process.platform !== "linux" };

await test(
  "cutover backs up a migrating database and removes older backups",
  linuxOnly,
  () => {
    const run = runCutover({ backupDatabase: true });
    assert.equal(run.status, 0);
    assert.equal(run.result.status, "succeeded");
    assert.match(run.result.databaseBackup, /db-backups\/current$/);
    assert.equal(run.database, "migrated");
    assert.equal(run.backedUp, "before");
    assert.deepEqual(run.backups, ["current"]);
  },
);

await test(
  "cutover without migrations makes no backup and clears the previous one",
  linuxOnly,
  () => {
    const run = runCutover({ backupDatabase: false });
    assert.equal(run.status, 0);
    assert.equal(run.result.databaseBackup, "");
    assert.deepEqual(run.backups, []);
  },
);

await test(
  "a failed upgrade restores the database before the old service starts",
  linuxOnly,
  () => {
    const run = runCutover({ backupDatabase: true, health: "down" });
    assert.equal(run.status, 1);
    assert.equal(run.result.status, "rolled_back");
    assert.equal(run.result.databaseRestore, "ok");
    assert.equal(run.dropIn, "old-dropin");
    assert.equal(run.database, "before");
    assert.equal(run.wal, "before-wal");
    assert.equal(run.failedUpgrade, "migrated");
    assert.deepEqual(run.backups, ["current"]);
  },
);

await test(
  "a failed backup restarts the old service and keeps the previous backup",
  linuxOnly,
  () => {
    const run = runCutover({ backupDatabase: true, copyFails: true });
    assert.equal(run.status, 1);
    assert.equal(run.result.reason, "database_backup_failed");
    assert.equal(run.starts, 1);
    assert.equal(run.dropIn, "old-dropin");
    assert.equal(run.database, "before");
    assert.deepEqual(run.backups, ["older"]);
  },
);

await test("databaseMigrationsChanged backs up unless migrations are known to match", () => {
  const root = mkdtempSync(join(tmpdir(), "bb-migrations-test-"));
  const git = (...args) => {
    const child = spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(child.status, 0, child.stderr);
    return child.stdout.trim();
  };
  const commit = (file) => {
    writeFileSync(join(root, file), file);
    git("add", ".");
    git("-c", "core.hooksPath=/dev/null", "commit", "-qm", file);
    return git("rev-parse", "HEAD");
  };
  try {
    git("init", "-q");
    mkdirSync(join(root, "packages/db/drizzle"), { recursive: true });
    const first = commit("packages/db/drizzle/0001.sql");
    const unrelated = commit("readme");
    const migrated = commit("packages/db/drizzle/0002.sql");
    assert.equal(databaseMigrationsChanged(root, first, unrelated), false);
    assert.equal(databaseMigrationsChanged(root, unrelated, migrated), true);
    assert.equal(databaseMigrationsChanged(root, null, migrated), true);
    assert.equal(databaseMigrationsChanged(root, "0".repeat(40), first), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test(
  "--json --install prints only the report on stdout",
  linuxOnly,
  () => {
    const root = mkdtempSync(join(tmpdir(), "bb-release-json-test-"));
    const repo = join(root, "repo");
    const bin = join(root, "home/.local/bin");
    const tag = "fork-v1.0.0-20260101.1";
    const release = `bb-${tag}-linux-${process.arch}`;
    const files = {
      "packages/bb-app/package.json": '{"version":"1.0.0"}',
      "scripts/fork-release/tag.sh": "",
      "scripts/ensure-native-modules.mjs": "",
      "scripts/fork-release/enhanced/launch.test.mjs": "",
      "scripts/fork-release/smoke-runtime.mjs": "",
      "scripts/fork-cutover.mjs": 'console.log("cutover plan");',
      "scripts/fork-machine-cli.mjs": "",
      "scripts/fork-release/package-runtime.mjs": `
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
const out = process.argv[3];
const archive = out + "/${release}.tar.gz";
mkdirSync("${release}/bin", { recursive: true });
writeFileSync("${release}/bin/node", "#!/bin/sh\\necho cli check\\n");
chmodSync("${release}/bin/node", 0o755);
execFileSync("tar", ["-czf", archive, "${release}"]);
const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(archive + ".sha256", hash + "  ${release}.tar.gz\\n");
`,
    };
    const env = {
      ...process.env,
      HOME: join(root, "home"),
      PATH: `${bin}:${process.env.PATH}`,
      GIT_CONFIG_GLOBAL: "/dev/null",
    };
    delete env.WEBKIT16_PLAYWRIGHT_PATH;
    const git = (...args) => {
      const child = spawnSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "core.hooksPath=/dev/null",
          ...args,
        ],
        { cwd: repo, env, encoding: "utf8" },
      );
      assert.equal(child.status, 0, child.stderr);
    };
    try {
      mkdirSync(bin, { recursive: true });
      for (const name of ["claude", "pnpm", "systemd-run"]) {
        writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} output\n`);
        chmodSync(join(bin, name), 0o755);
      }
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(join(repo, file, ".."), { recursive: true });
        writeFileSync(join(repo, file), content);
      }
      const config = join(root, "config.json");
      writeFileSync(
        config,
        JSON.stringify({
          service: {
            systemdUnit: "bb-test.service",
            systemdDropInPath: join(root, "dropin"),
            repoPath: join(root, "old"),
            dataDir: join(root, "data"),
            serverPort: 1,
            hostDaemonPort: 2,
          },
        }),
      );
      git("init", "-q");
      git("add", ".");
      git("commit", "-qm", "fixture");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      const child = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("./local-release.mjs", import.meta.url)),
          "--json",
          "--install",
          "--no-sdk",
          "--skip-maintenance-tests",
          "--tag",
          tag,
          "--config",
          config,
          "--install-dir",
          join(root, "install"),
        ],
        { cwd: repo, env, encoding: "utf8" },
      );
      assert.equal(child.status, 0, child.stderr);
      const report = JSON.parse(child.stdout);
      assert.equal(report.ok, true);
      assert.match(report.installPlan.unitName, /^bb-cutover-/);
      assert.match(child.stderr, /cutover plan/);
      assert.match(child.stderr, /systemd-run output/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
