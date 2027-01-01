import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { desktopVersion } from "./fork-release/windows-desktop.mjs";

const PROGRESS_STDIO = ["inherit", 2, 2];
const TAG_PATTERN =
  /^fork-v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-([1-9][0-9]{7})\.([1-9][0-9]*)$/u;

export function detectHostTarget(
  platform = process.platform,
  arch = process.arch,
) {
  if (platform === "linux" && (arch === "x64" || arch === "arm64")) {
    return {
      kind: "linux-runtime",
      platform,
      arch,
      label: `linux-${arch}`,
      defaultWithSdk: true,
      supportsInstall: true,
    };
  }
  if (platform === "darwin" && arch === "arm64") {
    return {
      kind: "macos-desktop",
      platform,
      arch,
      label: "macos-arm64",
      defaultWithSdk: false,
      supportsInstall: false,
    };
  }
  if (platform === "win32" && arch === "x64") {
    return {
      kind: "windows-desktop",
      platform,
      arch,
      label: "windows-x64",
      defaultWithSdk: false,
      supportsInstall: false,
    };
  }
  throw new Error(
    `Unsupported local release host: ${platform}/${arch}. Supported hosts: linux/x64, linux/arm64, darwin/arm64, win32/x64.`,
  );
}

export function formatUtcDate(now = new Date()) {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export function computeNextTag({ version, date, existingTags }) {
  const prefix = `fork-v${version}-${date}.`;
  let maxRevision = 0;
  for (const tag of existingTags) {
    if (!tag.startsWith(prefix)) continue;
    const suffix = tag.slice(prefix.length);
    if (!/^[1-9]\d*$/u.test(suffix)) continue;
    const rev = Number(suffix);
    if (rev > maxRevision) maxRevision = rev;
  }
  return `${prefix}${maxRevision + 1}`;
}

export function parseCliArgs(argv, hostTarget = detectHostTarget()) {
  const { values } = parseArgs({
    args: argv,
    options: {
      ref: { type: "string", default: "origin/main" },
      tag: { type: "string" },
      output: { type: "string" },
      "with-sdk": { type: "boolean", default: false },
      "no-sdk": { type: "boolean", default: false },
      install: { type: "boolean", default: false },
      "install-dir": { type: "string" },
      config: { type: "string" },
      publish: { type: "boolean", default: false },
      draft: { type: "boolean", default: false },
      repo: { type: "string", default: "invclaw/aina" },
      channel: { type: "string", default: "latest" },
      "allow-non-main": { type: "boolean", default: false },
      "skip-maintenance-tests": { type: "boolean", default: false },
      "keep-worktree": { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values["with-sdk"] && values["no-sdk"]) {
    throw new Error("--with-sdk cannot be combined with --no-sdk");
  }
  if (values.tag !== undefined && !TAG_PATTERN.test(values.tag)) {
    throw new Error(
      `Invalid --tag "${values.tag}": expected fork-vX.Y.Z-YYYYMMDD.N`,
    );
  }
  if (values.install && !hostTarget.supportsInstall) {
    throw new Error(
      `--install is only supported on Linux hosts (current host: ${hostTarget.label})`,
    );
  }
  if (values.draft && !values.publish) {
    throw new Error("--draft requires --publish");
  }
  if (values.channel !== "latest" && values.channel !== "nightly") {
    throw new Error(
      `Invalid --channel "${values.channel}": expected latest or nightly`,
    );
  }
  if (values.channel === "nightly" && hostTarget.kind !== "windows-desktop") {
    throw new Error(
      `--channel nightly is only supported for Windows desktop builds (current host: ${hostTarget.label})`,
    );
  }
  const withSdk = values["with-sdk"]
    ? true
    : values["no-sdk"]
      ? false
      : hostTarget.defaultWithSdk;
  return {
    ref: values.ref,
    tag: values.tag ?? null,
    output: values.output ?? null,
    withSdk,
    install: values.install,
    installDir: values["install-dir"] ?? null,
    config: values.config ?? null,
    publish: values.publish,
    draft: values.draft,
    repo: values.repo,
    channel: values.channel,
    allowNonMain: values["allow-non-main"],
    skipMaintenanceTests: values["skip-maintenance-tests"],
    keepWorktree: values["keep-worktree"],
    dryRun: values["dry-run"],
    json: values.json,
  };
}

export function buildReleaseSteps({
  hostTarget,
  tag,
  sourceSha,
  outputDir,
  repoSlug,
  channel = "latest",
  withSdk,
  skipMaintenanceTests,
  runnerTemp,
  hasWebkit16,
}) {
  const steps = [];
  const sharedEnv = {
    RELEASE_TAG: tag,
    GITHUB_SHA: sourceSha,
    RUNNER_TEMP: runnerTemp,
  };

  if (hostTarget.kind === "linux-runtime") {
    steps.push({
      id: "verify-tag",
      command: "bash",
      args: ["scripts/fork-release/tag.sh", "--check"],
      env: sharedEnv,
      isolated: false,
    });
    steps.push({
      id: "install-deps",
      command: "pnpm",
      args: ["install", "--frozen-lockfile", "--prefer-offline"],
      env: sharedEnv,
      isolated: true,
      profile: "package",
    });
    if (!skipMaintenanceTests) {
      steps.push({
        id: "fork-maintenance",
        command: process.execPath,
        args: [
          "--test",
          "scripts/resource-profile.test.mjs",
          "scripts/fork-maintenance.test.mjs",
          "scripts/fork-flow.test.mjs",
          "scripts/daily-security.test.mjs",
          "scripts/fork-release/windows-desktop.test.mjs",
          "scripts/local-release.test.mjs",
        ],
        env: sharedEnv,
        isolated: true,
        profile: "package",
      });
    }
    steps.push({
      id: "launcher-check",
      command: "pnpm",
      args: [
        "exec",
        "turbo",
        "run",
        "typecheck",
        "test",
        "--filter=bb-app",
        "--concurrency=1",
        "--output-logs=errors-only",
      ],
      env: sharedEnv,
      isolated: true,
      profile: "package",
    });
    steps.push({
      id: "smoke-tarball",
      command: "pnpm",
      args: [
        "exec",
        "turbo",
        "run",
        "smoke:tarball",
        "--filter=bb-app",
        "--concurrency=1",
        "--output-logs=errors-only",
      ],
      env: sharedEnv,
      isolated: true,
      profile: "package",
    });
    steps.push({
      id: "check-native-modules",
      command: process.execPath,
      args: ["scripts/ensure-native-modules.mjs", "--check"],
      env: sharedEnv,
      isolated: false,
    });
    steps.push({
      id: "package-runtime",
      command: process.execPath,
      args: ["scripts/fork-release/package-runtime.mjs", ".", outputDir, tag],
      env: sharedEnv,
      isolated: true,
      profile: "package",
    });
    steps.push({
      id: "smoke-runtime",
      command: "bash",
      args: [
        "-euo",
        "pipefail",
        "-c",
        `node --test scripts/fork-release/enhanced/launch.test.mjs && node scripts/fork-release/smoke-runtime.mjs ${shellQuote(join(outputDir, `bb-${tag}-linux-${hostTarget.arch}.tar.gz`))}`,
      ],
      env: sharedEnv,
      isolated: true,
      profile: "package",
    });
    if (hasWebkit16) {
      steps.push({
        id: "smoke-webkit16",
        command: process.execPath,
        args: [
          "scripts/fork-release/smoke-webkit16.mjs",
          join(outputDir, `bb-${tag}-linux-${hostTarget.arch}.tar.gz`),
        ],
        env: sharedEnv,
        isolated: true,
        profile: "package",
      });
    }
  } else if (hostTarget.kind === "macos-desktop") {
    steps.push({
      id: "verify-tag",
      command: "bash",
      args: ["scripts/fork-release/tag.sh", "--check"],
      env: sharedEnv,
      isolated: false,
    });
    steps.push({
      id: "install-deps",
      command: "pnpm",
      args: ["install", "--frozen-lockfile", "--prefer-offline"],
      env: sharedEnv,
      isolated: false,
    });
    steps.push({
      id: "build-and-smoke-macos-dmg",
      command: "bash",
      args: ["scripts/fork-release/macos-desktop.sh"],
      env: sharedEnv,
      isolated: false,
    });
  } else if (hostTarget.kind === "windows-desktop") {
    const releaseTag =
      channel === "nightly" ? "fork-desktop-nightly" : "fork-desktop-latest";
    const winEnv = {
      ...sharedEnv,
      BB_DESKTOP_UPDATE_BASE_URL: `https://github.com/${repoSlug}/releases/download/${releaseTag}/`,
      BB_DESKTOP_RELEASE_CHANNEL: channel,
    };
    steps.push({
      id: "install-deps",
      command: "pnpm",
      args: ["install", "--frozen-lockfile", "--ignore-scripts"],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "configure-windows-version",
      command: process.execPath,
      args: [
        "scripts/fork-release/windows-desktop.mjs",
        "configure",
        ".",
        tag,
        sourceSha,
      ],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "build-windows-installer",
      command: "pnpm",
      args: [
        "exec",
        "turbo",
        "run",
        "desktop:build:win",
        "--filter=@bb/desktop",
        "--output-logs=errors-only",
      ],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "smoke-windows-desktop",
      command: "pnpm",
      args: [
        "exec",
        "turbo",
        "run",
        "smoke:packaged",
        "--filter=@bb/desktop",
        "--force",
        "--output-logs=errors-only",
      ],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "windows-version-feed",
      command: "pnpm",
      args: ["--dir", "apps/desktop", "run", "desktop:version-feed"],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "stage-windows-assets",
      command: process.execPath,
      args: [
        "scripts/fork-release/windows-desktop.mjs",
        "stage",
        ".",
        tag,
        sourceSha,
        outputDir,
      ],
      env: winEnv,
      isolated: false,
    });
    steps.push({
      id: "verify-windows-assets",
      command: process.execPath,
      args: [
        "scripts/fork-release/windows-desktop.mjs",
        "verify",
        outputDir,
        tag,
        sourceSha,
      ],
      env: winEnv,
      isolated: false,
    });
  }

  if (withSdk) {
    steps.push({
      id: "package-and-smoke-sdk",
      command: process.execPath,
      args: [
        "-e",
        [
          'const { execFileSync } = require("node:child_process");',
          "const [outDir, tag, sha] = process.argv.slice(1);",
          'execFileSync(process.execPath, ["scripts/fork-release/package-sdk.mjs", ".", outDir, tag, sha], { stdio: "inherit" });',
          'execFileSync(process.execPath, ["scripts/fork-release/smoke-sdk.mjs", outDir, tag, sha], { stdio: "inherit" });',
        ].join(" "),
        outputDir,
        tag,
        sourceSha,
      ],
      env: sharedEnv,
      isolated: hostTarget.kind === "linux-runtime",
      profile: "package",
    });
  }

  return steps;
}

export function buildReleaseNotes({
  repoSlug,
  tag,
  sourceSha,
  hostLabels,
  withSdk,
  channel = "latest",
}) {
  const product = channel === "nightly" ? "aina Nightly" : "aina";
  const lines = [
    `Prebuilt ${product} from commit ${sourceSha}.`,
    "",
    `Local host release built on: ${hostLabels.join(", ")}${withSdk ? " (+ universal Plugin SDK)" : ""}.`,
    "",
    `For Linux hosts whose architecture is included in this release, use Settings -> Updates or \`bb updates app apply --when-idle\` to upgrade. Other architectures and platforms automatically stay on their own latest release until built on a matching host.`,
    "",
    `[Installation and release instructions](https://github.com/${repoSlug}/blob/${tag}/docs/fork-maintenance.md)`,
  ];
  return `${lines.join("\n")}\n`;
}

export function buildStepEnv(baseEnv = process.env, extra = {}) {
  const merged = { ...baseEnv, ...extra };
  const localBin = join(merged.HOME || homedir(), ".local", "bin");
  const nodeBin = dirname(process.execPath);
  const currentEntries = (merged.PATH || "")
    .split(delimiter)
    .filter(Boolean)
    .filter((entry) => entry !== localBin && entry !== nodeBin);
  const preferLocalBin =
    process.platform !== "win32" &&
    existsSync(join(localBin, "claude")) &&
    !existsSync(join(localBin, "node"));
  const ordered = preferLocalBin
    ? [localBin, nodeBin, ...currentEntries]
    : [nodeBin, localBin, ...currentEntries];
  merged.PATH = ordered.join(delimiter);
  return merged;
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = (seconds % 60).toFixed(0).padStart(2, "0");
  return `${mins}m${rem}s`;
}

function runStep({ step, cwd, baseEnv, logDir, useIsolated }) {
  const startedAt = Date.now();
  const safeId = step.id.replace(/[^a-zA-Z0-9._-]+/gu, "_");
  const logPath = join(logDir, `${safeId}.log`);
  const env = buildStepEnv(baseEnv, step.env);
  let command = step.command;
  let args = step.args;
  if (step.isolated && useIsolated) {
    command = resolve(cwd, "scripts/run-resource-isolated");
    args = [
      ...(step.profile ? ["--profile", step.profile] : []),
      "--",
      step.command,
      ...step.args,
    ];
  }
  const child = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
  const durationMs = Date.now() - startedAt;
  const output = [child.stdout || "", child.stderr || ""].join("");
  writeFileSync(logPath, output);
  const ok = child.status === 0;
  return {
    id: step.id,
    status: ok ? "passed" : "failed",
    exitCode: child.status ?? 1,
    durationMs,
    logPath,
    tail: ok ? null : output.split("\n").slice(-40).join("\n").trim(),
  };
}

function collectProducedAssets({
  hostTarget,
  outputDir,
  worktreeDir,
  tag,
  sourceSha,
  withSdk,
  channel = "latest",
}) {
  const assets = [];
  if (hostTarget.kind === "linux-runtime") {
    const archive = `bb-${tag}-linux-${hostTarget.arch}.tar.gz`;
    const archivePath = join(outputDir, archive);
    const shaPath = `${archivePath}.sha256`;
    const expectedHash = createHash("sha256")
      .update(readFileSync(archivePath))
      .digest("hex");
    const recorded = readFileSync(shaPath, "utf8");
    if (recorded !== `${expectedHash}  ${archive}\n`) {
      throw new Error(`Checksum mismatch for ${archive}`);
    }
    assets.push(archivePath, shaPath);
  } else if (hostTarget.kind === "macos-desktop") {
    const macReleaseDir = join(worktreeDir, "release");
    const dmg = `bb-${tag}-macos-arm64-unsigned.dmg`;
    const dmgSrc = join(macReleaseDir, dmg);
    const shaSrc = `${dmgSrc}.sha256`;
    const sourceTxt = join(macReleaseDir, "macos-source.txt");
    if (readFileSync(sourceTxt, "utf8").trim() !== sourceSha) {
      throw new Error("macOS DMG source SHA mismatch");
    }
    mkdirSync(outputDir, { recursive: true });
    for (const file of [dmgSrc, shaSrc]) {
      const dest = join(outputDir, basename(file));
      writeFileSync(dest, readFileSync(file));
      assets.push(dest);
    }
  } else if (hostTarget.kind === "windows-desktop") {
    const listOutput = execFileSync(
      process.execPath,
      [
        "scripts/fork-release/windows-desktop.mjs",
        "verify",
        outputDir,
        tag,
        sourceSha,
      ],
      {
        cwd: worktreeDir,
        encoding: "utf8",
        env: {
          ...process.env,
          BB_DESKTOP_RELEASE_CHANNEL: channel,
        },
      },
    ).trim();
    for (const name of listOutput.split("\n").filter(Boolean)) {
      assets.push(join(outputDir, name));
    }
  }
  if (withSdk) {
    execFileSync(
      process.execPath,
      ["scripts/fork-release/verify-sdk.mjs", outputDir, tag, sourceSha],
      { cwd: worktreeDir, stdio: PROGRESS_STDIO },
    );
    const stem = `bb-plugin-sdk-${tag}`;
    assets.push(
      join(outputDir, `${stem}.tgz`),
      join(outputDir, `${stem}.tgz.sha256`),
      join(outputDir, `${stem}.json`),
    );
  }
  return assets;
}

function publishToGitHub({
  repoRoot,
  worktreeDir,
  repoSlug,
  tag,
  sourceSha,
  hostTarget,
  withSdk,
  channel = "latest",
  draft,
  assets,
  outputDir,
}) {
  execFileSync("bash", ["scripts/fork-release/tag.sh"], {
    cwd: worktreeDir,
    env: {
      ...process.env,
      GITHUB_SHA: sourceSha,
      RELEASE_TAG: tag,
    },
    stdio: PROGRESS_STDIO,
  });
  const notesPath = join(outputDir, "release-notes.md");
  writeFileSync(
    notesPath,
    buildReleaseNotes({
      repoSlug,
      tag,
      sourceSha,
      hostLabels: [hostTarget.label],
      withSdk,
    }),
  );
  const existingProbe = spawnSync(
    "gh",
    ["release", "view", tag, "-R", repoSlug, "--json", "isDraft,body,url"],
    { encoding: "utf8" },
  );
  if (existingProbe.status === 0) {
    const existing = JSON.parse(existingProbe.stdout);
    if (!existing.body.includes(`commit ${sourceSha}.`)) {
      throw new Error(
        `Existing release ${tag} points to a different commit; refusing to mix assets from ${sourceSha}.`,
      );
    }
  } else {
    execFileSync(
      "gh",
      [
        "release",
        "create",
        tag,
        "-R",
        repoSlug,
        "--verify-tag",
        "--draft",
        "--title",
        channel === "nightly" ? `aina Nightly ${tag}` : `aina ${tag}`,
        "--notes-file",
        notesPath,
      ],
      { stdio: PROGRESS_STDIO },
    );
  }
  execFileSync(
    "gh",
    ["release", "upload", tag, "-R", repoSlug, ...assets, "--clobber"],
    { stdio: PROGRESS_STDIO },
  );
  if (!draft) {
    execFileSync(
      "gh",
      [
        "release",
        "edit",
        tag,
        "-R",
        repoSlug,
        "--draft=false",
        "--latest=false",
      ],
      { stdio: PROGRESS_STDIO },
    );
  }
  if (hostTarget.kind === "windows-desktop" && !draft) {
    execFileSync(
      process.execPath,
      [
        "scripts/fork-release/publish-windows-feed.mjs",
        outputDir,
        tag,
        sourceSha,
      ],
      {
        cwd: repoRoot,
        env: { ...process.env, GH_REPO: repoSlug },
        stdio: PROGRESS_STDIO,
      },
    );
  }
  return execFileSync(
    "gh",
    ["release", "view", tag, "-R", repoSlug, "--json", "url", "--jq", ".url"],
    { encoding: "utf8" },
  ).trim();
}

function installedSource(installDir) {
  try {
    return JSON.parse(readFileSync(join(installDir, "release.json"), "utf8"))
      .source;
  } catch {
    return null;
  }
}

export function databaseMigrationsChanged(repoRoot, fromSha, toSha) {
  if (!fromSha) return true;
  return (
    spawnSync(
      "git",
      ["diff", "--quiet", fromSha, toSha, "--", "packages/db/drizzle"],
      { cwd: repoRoot, stdio: "ignore" },
    ).status !== 0
  );
}

export function buildCutoverScript({
  unit,
  dropInPath,
  configPath,
  cliScript,
  targetDir,
  sourceSha,
  expectedVer,
  cliBackup,
  resultFile,
  logFile,
  cliHome,
  dataDir,
  bindHost,
  serverPort,
  daemonPort,
  cutoverId,
  backupDatabase,
}) {
  return `#!/usr/bin/env bash
set -euo pipefail
UNIT=${shellQuote(unit)}
DROPIN=${shellQuote(dropInPath)}
CONFIG=${shellQuote(configPath)}
CLI_SCRIPT=${shellQuote(cliScript)}
NEW_DIR=${shellQuote(targetDir)}
EXPECTED_SHA=${shellQuote(sourceSha)}
EXPECTED_VER=${shellQuote(expectedVer)}
CLI_BACKUP=${shellQuote(cliBackup)}
RESULT_FILE=${shellQuote(resultFile)}
LOG_FILE=${shellQuote(logFile)}
CLI_HOME=${shellQuote(cliHome)}
DATA_DIR=${shellQuote(dataDir)}
DB_BACKUPS=${shellQuote(join(dataDir, "db-backups"))}
DB_BACKUP=${shellQuote(join(dataDir, "db-backups", cutoverId))}
BACKUP_DATABASE=${backupDatabase ? 1 : 0}
DB_BACKED_UP=0
NEW_SERVICE_STARTED=0

exec > >(tee -a "$LOG_FILE") 2>&1
UNIT_CGROUP="$(systemctl show "$UNIT" -p ControlGroup --value)"
SELF_CGROUP="$(cat /proc/self/cgroup)"
if [ -n "$UNIT_CGROUP" ] && printf '%s\\n' "$SELF_CGROUP" | grep -Fq "$UNIT_CGROUP"; then
  echo "Refusing cutover from inside target unit cgroup: $UNIT_CGROUP"
  exit 1
fi

OLD_DROPIN="$(cat "$DROPIN")"
NEW_DROPIN="[Service]
WorkingDirectory=${targetDir}
ExecStart=
ExecStart=${targetDir}/bin/bb-app --data-dir ${dataDir} --server-bind-host ${bindHost} --server-port ${serverPort} --host-daemon-port ${daemonPort}
OOMPolicy=continue
"

backup_database() {
  mkdir -p "$DB_BACKUPS" && chmod 700 "$DB_BACKUPS" && mkdir "$DB_BACKUP" || return 1
  local file
  for file in bb.db bb.db-wal; do
    if [ "$file" = bb.db ] || [ -e "$DATA_DIR/$file" ]; then
      cp --reflink=auto --preserve=all "$DATA_DIR/$file" "$DB_BACKUP/$file" || return 1
    fi
  done
  DB_BACKED_UP=1
}

restore_database() {
  mkdir "$DB_BACKUP/failed-upgrade" || return 1
  local file
  for file in bb.db-shm bb.db-wal bb.db; do
    if [ -e "$DATA_DIR/$file" ]; then
      mv "$DATA_DIR/$file" "$DB_BACKUP/failed-upgrade/$file" || return 1
    fi
  done
  for file in bb.db-wal bb.db; do
    if [ -e "$DB_BACKUP/$file" ]; then
      mv "$DB_BACKUP/$file" "$DATA_DIR/$file" || return 1
    fi
  done
}

prune_database_backups() {
  [ -d "$DB_BACKUPS" ] || return 0
  find "$DB_BACKUPS" -mindepth 1 -maxdepth 1 ! -name "$(basename "$DB_BACKUP")" -exec rm -rf {} + || echo "Could not remove older database backups in $DB_BACKUPS"
}

rollback() {
  local reason="$1"
  systemctl stop "$UNIT" || true
  local cli_restore="ok"
  if ! "${targetDir}/bin/node" "$CLI_SCRIPT" restore "$CONFIG" "$NEW_DIR" "$CLI_BACKUP"; then
    cli_restore="failed"
  fi
  printf '%s\\n' "$OLD_DROPIN" > "$DROPIN"
  systemctl daemon-reload
  local db_restore="not_needed"
  if [ "$DB_BACKED_UP" -eq 1 ] && [ "$NEW_SERVICE_STARTED" -eq 1 ]; then
    db_restore="ok"
    restore_database || db_restore="failed"
  elif [ "$BACKUP_DATABASE" -eq 1 ]; then
    rm -rf "$DB_BACKUP" || true
  fi
  if [ "$db_restore" != "failed" ]; then
    systemctl start "$UNIT" || true
  fi
  sleep 5
  local old_active
  old_active="$(systemctl is-active "$UNIT" || true)"
  printf '{"status":"rolled_back","reason":"%s","cliRestore":"%s","databaseRestore":"%s","oldServiceState":"%s"}\\n' "$reason" "$cli_restore" "$db_restore" "$old_active" > "$RESULT_FILE"
  exit 1
}

mkdir -p "$(dirname "$CLI_BACKUP")"
rm -rf "$CLI_BACKUP"
systemctl stop "$UNIT"
if [ "$BACKUP_DATABASE" -eq 1 ]; then
  backup_database || rollback "database_backup_failed"
  prune_database_backups
fi
"${targetDir}/bin/node" "$CLI_SCRIPT" install "$CONFIG" "$NEW_DIR" "$CLI_BACKUP" || rollback "machine_cli_install_failed"
printf '%s\\n' "$NEW_DROPIN" > "$DROPIN"
systemctl daemon-reload
NEW_SERVICE_STARTED=1
systemctl start "$UNIT" || rollback "systemd_start_failed"

HEALTH_OK=0
for i in $(seq 1 45); do
  if curl -fsS "http://${bindHost}:${serverPort}/health" >/dev/null 2>&1 && curl -fsS "http://${bindHost}:${daemonPort}/health" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done
[ "$HEALTH_OK" -eq 1 ] || rollback "health_check_timeout"

VERSION_JSON="$(curl -fsS "http://${bindHost}:${serverPort}/api/v1/system/version")" || rollback "version_endpoint_failed"
"${targetDir}/bin/node" -e 'const v=JSON.parse(process.argv[1]); if(v.currentCommit!==process.argv[2]||v.currentVersion!==process.argv[3]) process.exit(1);' "$VERSION_JSON" "$EXPECTED_SHA" "$EXPECTED_VER" || rollback "version_mismatch"
"${targetDir}/bin/node" "$CLI_SCRIPT" verify "$CONFIG" "$NEW_DIR" || rollback "machine_cli_verify_failed"
CLEAN_CLI_VER="$(env -i HOME="$CLI_HOME" PATH="$CLI_HOME/.local/bin:/usr/bin:/bin" bb --version 2>&1 || true)"
printf '%s\\n' "$CLEAN_CLI_VER" | grep -Fq "$EXPECTED_VER" || rollback "clean_env_cli_version_mismatch"

sleep 5
ACTIVE_STATE="$(systemctl show "$UNIT" -p ActiveState --value)"
NRESTARTS="$(systemctl show "$UNIT" -p NRestarts --value)"
WORKDIR="$(systemctl show "$UNIT" -p WorkingDirectory --value)"
[ "$ACTIVE_STATE" = "active" ] && [ "$NRESTARTS" = "0" ] && [ "$WORKDIR" = "$NEW_DIR" ] || rollback "systemd_post_gate_failed"

"${targetDir}/bin/node" -e 'const fs=require("node:fs"); const p=process.argv[1]; const c=JSON.parse(fs.readFileSync(p,"utf8")); c.service.repoPath=process.argv[2]; fs.writeFileSync(p,JSON.stringify(c,null,2)+"\\n");' "$CONFIG" "$NEW_DIR"
prune_database_backups
[ "$DB_BACKED_UP" -eq 1 ] || DB_BACKUP=""
printf '{"status":"succeeded","targetDir":"%s","expectedSha":"%s","expectedVersion":"%s","cleanCliVersion":"%s","databaseBackup":"%s"}\\n' "$NEW_DIR" "$EXPECTED_SHA" "$EXPECTED_VER" "$CLEAN_CLI_VER" "$DB_BACKUP" > "$RESULT_FILE"
`;
}

function scheduleLinuxInstall({
  repoRoot,
  outputDir,
  installBaseDir,
  configPath,
  tag,
  sourceSha,
  arch,
}) {
  const archive = join(outputDir, `bb-${tag}-linux-${arch}.tar.gz`);
  const targetDir = join(installBaseDir, `bb-${tag}-linux-${arch}`);
  const expectedVer = desktopVersion(tag);
  mkdirSync(installBaseDir, { recursive: true });
  rmSync(targetDir, { recursive: true, force: true });
  execFileSync("tar", ["-xzf", archive, "-C", installBaseDir], {
    stdio: PROGRESS_STDIO,
  });
  execFileSync(
    process.execPath,
    ["scripts/fork-cutover.mjs", configPath, targetDir, sourceSha],
    { cwd: repoRoot, stdio: PROGRESS_STDIO },
  );
  const cliNode = join(targetDir, "bin/node");
  const cliScript = resolve(repoRoot, "scripts/fork-machine-cli.mjs");
  execFileSync(cliNode, [cliScript, "check", configPath, targetDir], {
    stdio: PROGRESS_STDIO,
  });

  const cfg = JSON.parse(readFileSync(configPath, "utf8"));
  const unit = cfg.service.systemdUnit;
  const dropInPath = cfg.service.systemdDropInPath;
  const serverPort = cfg.service.serverPort;
  const daemonPort = cfg.service.hostDaemonPort;
  const bindHost = cfg.service.bindHost || "127.0.0.1";
  const dataDir = cfg.service.dataDir;
  const cliHome = cfg.machineCli?.home || homedir();
  const safeTag = tag.replace(/[^a-zA-Z0-9]+/gu, "-");
  const cutoverId = `${safeTag}-${Date.now()}`;
  const cutoverScript = join(installBaseDir, `cutover-${cutoverId}.sh`);
  const resultFile = join(installBaseDir, `cutover-${cutoverId}.result.json`);
  const logFile = join(installBaseDir, `cutover-${cutoverId}.log`);
  const cliBackup = join(installBaseDir, "rollback", `cli-backup-${cutoverId}`);
  const unitName = `bb-cutover-${cutoverId}`;

  const scriptBody = buildCutoverScript({
    unit,
    dropInPath,
    configPath,
    cliScript,
    targetDir,
    sourceSha,
    expectedVer,
    cliBackup,
    resultFile,
    logFile,
    cliHome,
    dataDir,
    bindHost,
    serverPort,
    daemonPort,
    cutoverId,
    backupDatabase: databaseMigrationsChanged(
      repoRoot,
      installedSource(cfg.service.repoPath),
      sourceSha,
    ),
  });

  writeFileSync(cutoverScript, scriptBody);
  chmodSync(cutoverScript, 0o755);
  execFileSync(
    "systemd-run",
    [
      `--unit=${unitName}`,
      "--on-active=8s",
      "--property=Type=oneshot",
      "--property=RemainAfterExit=yes",
      "/bin/bash",
      cutoverScript,
    ],
    { stdio: PROGRESS_STDIO },
  );
  return {
    unitName,
    targetDir,
    cutoverScript,
    resultFile,
    logFile,
  };
}

function main() {
  const hostTarget = detectHostTarget();
  const opts = parseCliArgs(process.argv.slice(2), hostTarget);
  const repoRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
  const sourceSha = git(["rev-parse", `${opts.ref}^{commit}`], repoRoot);
  if (!opts.allowNonMain) {
    const ancestor = spawnSync(
      "git",
      ["merge-base", "--is-ancestor", sourceSha, "origin/main"],
      { cwd: repoRoot, stdio: "ignore" },
    );
    if (ancestor.status !== 0) {
      throw new Error(
        `Refusing release from ${sourceSha}: commit is not in origin/main (pass --allow-non-main to override).`,
      );
    }
  }

  const bbAppPkg = JSON.parse(
    git(["show", `${sourceSha}:packages/bb-app/package.json`], repoRoot),
  );
  const existingTags = new Set(
    git(["tag", "-l", "fork-v*"], repoRoot).split("\n").filter(Boolean),
  );
  const installBaseDir = resolve(
    opts.installDir || join(homedir(), ".local", "opt", "bb"),
  );
  if (existsSync(installBaseDir)) {
    for (const entry of readdirSync(installBaseDir)) {
      const m = /^bb-(fork-v.+)-(?:linux|darwin)-(?:x64|arm64)$/u.exec(entry);
      if (m) existingTags.add(m[1]);
    }
  }
  const tag =
    opts.tag ||
    computeNextTag({
      version: bbAppPkg.version,
      date: formatUtcDate(),
      existingTags: [...existingTags],
    });
  const outputDir = resolve(
    opts.output || join(repoRoot, ".local", "releases", tag),
  );
  const configPath = resolve(
    opts.config || join(repoRoot, "config", "local-aggregate-web.json"),
  );
  const hasWebkit16 = Boolean(process.env.WEBKIT16_PLAYWRIGHT_PATH);
  const runnerTemp = mkdtempSync(join(tmpdir(), `bb-local-release-${tag}-`));
  const steps = buildReleaseSteps({
    hostTarget,
    tag,
    sourceSha,
    outputDir,
    repoSlug: opts.repo,
    channel: opts.channel,
    withSdk: opts.withSdk,
    skipMaintenanceTests: opts.skipMaintenanceTests,
    runnerTemp,
    hasWebkit16,
  });

  if (opts.dryRun) {
    rmSync(runnerTemp, { recursive: true, force: true });
    const dryPayload = {
      dryRun: true,
      hostTarget,
      tag,
      sourceSha,
      outputDir,
      withSdk: opts.withSdk,
      install: opts.install,
      installBaseDir: opts.install ? installBaseDir : null,
      configPath: opts.install ? configPath : null,
      publish: opts.publish,
      draft: opts.draft,
      repo: opts.repo,
      channel: opts.channel,
      steps: steps.map((step) => ({
        id: step.id,
        isolated: Boolean(step.isolated),
        command: [step.command, ...step.args].join(" "),
      })),
    };
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(dryPayload, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Local release dry-run: ${tag} (${hostTarget.label}, ${opts.channel} channel) from ${sourceSha.slice(0, 10)}\n`,
      );
      process.stdout.write(`Output dir: ${outputDir}\n`);
      for (const step of dryPayload.steps) {
        process.stdout.write(
          `  [run${step.isolated ? " isolated" : ""}] ${step.id}\n`,
        );
      }
      if (opts.install) {
        process.stdout.write(
          `  [install] ${installBaseDir}/bb-${tag}-${hostTarget.label} via ${configPath}\n`,
        );
      }
      if (opts.publish) {
        process.stdout.write(
          `  [publish] ${opts.repo} tag ${tag}${opts.draft ? " (draft)" : ""}\n`,
        );
      }
    }
    return;
  }

  mkdirSync(outputDir, { recursive: true });
  const worktreeDir = join(repoRoot, ".worktrees", `local-release-${tag}`);
  const logDir = join(runnerTemp, "logs");
  mkdirSync(logDir, { recursive: true });
  const startedAt = Date.now();
  const results = [];
  let failed = false;
  let assets = [];
  let releaseUrl = null;
  let installPlan = null;

  try {
    if (existsSync(worktreeDir)) {
      throw new Error(
        `Build worktree already exists: ${worktreeDir}. Remove it before retrying.`,
      );
    }
    execFileSync(
      "git",
      ["worktree", "add", "--detach", worktreeDir, sourceSha],
      { cwd: repoRoot, stdio: PROGRESS_STDIO },
    );
    const useIsolated =
      process.platform === "linux" &&
      existsSync(join(worktreeDir, "scripts/run-resource-isolated"));
    for (const step of steps) {
      const result = runStep({
        step,
        cwd: worktreeDir,
        baseEnv: process.env,
        logDir,
        useIsolated,
      });
      results.push(result);
      if (!opts.json) {
        const tagText = result.status === "passed" ? "PASS" : "FAIL";
        process.stderr.write(
          `[${tagText} ${formatDuration(result.durationMs)}] ${result.id}${result.status === "failed" ? ` -> ${result.logPath}` : ""}\n`,
        );
      }
      if (result.status === "failed") {
        failed = true;
        break;
      }
    }
    if (!failed) {
      assets = collectProducedAssets({
        hostTarget,
        outputDir,
        worktreeDir,
        tag,
        sourceSha,
        withSdk: opts.withSdk,
        channel: opts.channel,
      });
      if (opts.publish) {
        releaseUrl = publishToGitHub({
          repoRoot,
          worktreeDir,
          repoSlug: opts.repo,
          tag,
          sourceSha,
          hostTarget,
          withSdk: opts.withSdk,
          channel: opts.channel,
          draft: opts.draft,
          assets,
          outputDir,
        });
      }
    }
  } finally {
    if (!opts.keepWorktree && existsSync(worktreeDir)) {
      rmSync(join(worktreeDir, "release"), { recursive: true, force: true });
      spawnSync("git", ["-C", worktreeDir, "checkout", "--", "."], {
        stdio: "ignore",
      });
      spawnSync("git", ["worktree", "remove", worktreeDir], {
        cwd: repoRoot,
        stdio: "ignore",
      });
    }
    if (!failed) {
      rmSync(runnerTemp, { recursive: true, force: true });
    }
  }

  if (!failed && opts.install) {
    installPlan = scheduleLinuxInstall({
      repoRoot,
      outputDir,
      installBaseDir,
      configPath,
      tag,
      sourceSha,
      arch: hostTarget.arch,
    });
  }

  const report = {
    ok: !failed,
    tag,
    sourceSha,
    hostTarget,
    outputDir,
    assets,
    releaseUrl,
    installPlan,
    durationMs: Date.now() - startedAt,
    results,
    logDir: failed ? logDir : null,
  };

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Local release ${failed ? "FAILED" : "SUCCEEDED"}: ${tag} (${hostTarget.label}, ${formatDuration(report.durationMs)})\n`,
    );
    for (const asset of assets) {
      process.stdout.write(`  asset: ${asset}\n`);
    }
    if (releaseUrl) {
      process.stdout.write(`  release: ${releaseUrl}\n`);
    }
    if (installPlan) {
      process.stdout.write(
        `  cutover scheduled: ${installPlan.unitName} (result: ${installPlan.resultFile})\n`,
      );
    }
    if (failed) {
      const firstFail = results.find((entry) => entry.status === "failed");
      if (firstFail?.tail) {
        process.stderr.write(
          `\n--- tail of ${firstFail.id} (${firstFail.logPath}) ---\n${firstFail.tail}\n`,
        );
      }
    }
  }
  if (failed) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `local-release error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
