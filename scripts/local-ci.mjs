#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { resolveCiStage } from "./lib/ci-stage.mjs";
import {
  dedupeTestShards,
  detectUnverifiedPlatforms,
  selectCiChecks,
  splitFilterArgs,
  touchesBbBox,
  touchesForkMaintenance,
} from "./lib/ci-checks.mjs";
import { openRunHistory } from "./lib/ci-history.mjs";
import {
  NATIVE_SUPPLEMENT_CHECKS,
  localCandidate,
  judgeLocal,
  unverifiedShadow,
} from "./lib/ci-shadow.mjs";
import { executeChecks } from "./lib/ci-execute.mjs";
import { CiSelectionError, checkMappings } from "./lib/ci-paths.mjs";
import {
  QueueError,
  QueueStore,
  defaultQueueDir,
  evaluateWaiters,
} from "./ci-queue.mjs";
import { scheduleStatus } from "./ci-schedule.mjs";
import { ReceiptStore, computeReceiptInputs } from "./ci-receipts.mjs";
import {
  buildKey,
  imageTag,
  readImageLock,
  resolveImage,
} from "./ci-image.mjs";
import {
  bootstrapDocker,
  prepareDockerRun,
  runDockerCommand,
  shellJoin,
} from "./ci-docker.mjs";
import { detectResources, selectResources } from "./resource-profile.mjs";
import { buildResourceBudget } from "./resource-runtime.mjs";

export {
  dedupeTestShards,
  detectUnverifiedPlatforms,
  splitFilterArgs,
  touchesBbBox,
  touchesForkMaintenance,
};

const GiB = 1024 ** 3;

export function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: "string", default: "origin/main" },
      stage: { type: "string" },
      purpose: { type: "string", default: "daily" },
      full: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "report-file": { type: "string" },
      "post-pr": { type: "string" },
      repo: { type: "string", default: "invclaw/aina" },
      "skip-dirty-check": { type: "boolean", default: false },
      docker: { type: "boolean", default: false },
      native: { type: "boolean", default: false },
      "native-diagnostics": { type: "boolean", default: false },
      "native-supplement": { type: "boolean", default: false },
      only: { type: "string" },
      "list-checks": { type: "boolean", default: false },
      "no-resume": { type: "boolean", default: false },
      "keep-workspace": { type: "boolean", default: false },
      "queue-timeout": { type: "string" },
      "queue-dir": { type: "string" },
      "no-queue": { type: "boolean", default: false },
      "no-build-image": { type: "boolean", default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  const stage = resolveCiStage(values);
  if (
    values.purpose !== "daily" &&
    !(values.purpose === "nightly" && stage === "full")
  )
    throw new Error("Expected daily or full nightly verification");
  let postPr = null;
  if (values["post-pr"] !== undefined) {
    if (!/^[1-9]\d*$/u.test(values["post-pr"])) {
      throw new Error("--post-pr must be a positive PR number");
    }
    postPr = Number(values["post-pr"]);
  }
  if (values.docker && (values.native || values["native-diagnostics"])) {
    throw new Error("--docker and native diagnostics are mutually exclusive");
  }
  if (
    values["native-supplement"] &&
    (values.docker ||
      values.native ||
      values["native-diagnostics"] ||
      values.only ||
      values["no-queue"] ||
      values["skip-dirty-check"])
  ) {
    throw new Error(
      "--native-supplement cannot be combined with --docker, --native, --native-diagnostics, --only, --no-queue, or --skip-dirty-check",
    );
  }
  let queueTimeoutMs = 2 * 60 * 60_000;
  if (values["queue-timeout"] !== undefined) {
    if (!/^[1-9]\d*$/u.test(values["queue-timeout"])) {
      throw new Error(
        "--queue-timeout must be a positive integer (milliseconds)",
      );
    }
    queueTimeoutMs = Number(values["queue-timeout"]);
  }
  const only = values.only
    ? values.only
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
    : null;
  return {
    base: values.base,
    full: stage === "full",
    stage,
    purpose: values.purpose,
    dryRun: values["dry-run"],
    json: values.json,
    reportFile: values["report-file"],
    postPr,
    repo: values.repo,
    skipDirtyCheck: values["skip-dirty-check"],
    executionMode:
      values["native-supplement"] ||
      values.native ||
      values["native-diagnostics"]
        ? "native"
        : values.docker
          ? "docker"
          : "auto",
    nativeDiagnostics: values["native-diagnostics"],
    nativeSupplement: values["native-supplement"],
    only,
    listChecks: values["list-checks"],
    resume: !values["no-resume"] && process.env.TURBO_FORCE !== "true",
    keepWorkspace: values["keep-workspace"],
    queueTimeoutMs,
    queueDir: values["queue-dir"],
    queueEnabled: !values["no-queue"],
    buildImage: !values["no-build-image"],
  };
}

export function buildStepEnv(baseEnv = process.env, extra = {}) {
  const merged = { ...baseEnv, ...extra };
  const localBin = join(merged.HOME || tmpdir(), ".local", "bin");
  const nodeBin = dirname(process.execPath);
  const currentEntries = (merged.PATH || "")
    .split(delimiter)
    .filter(Boolean)
    .filter((entry) => entry !== localBin && entry !== nodeBin);
  const preferLocalBin =
    existsSync(join(localBin, "claude")) && !existsSync(join(localBin, "node"));
  const ordered = preferLocalBin
    ? [localBin, nodeBin, ...currentEntries]
    : [nodeBin, localBin, ...currentEntries];
  merged.PATH = ordered.join(delimiter);
  return merged;
}

export function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) {
    const rounded = seconds.toFixed(1);
    if (Number(rounded) < 60) return `${rounded}s`;
  }
  const totalSeconds = Math.round(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const rem = String(totalSeconds % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}h${String(mins).padStart(2, "0")}m${rem}s`
    : `${mins}m${rem}s`;
}

function formatGiB(bytes) {
  return `${(bytes / GiB).toFixed(1)} GiB`;
}

function statusBadge(report) {
  if (!report.ok) {
    return report.outcome === "incomplete" ? "INCOMPLETE" : "FAIL";
  }
  if (
    report.outcome === "incomplete" ||
    (report.coverage?.unverified ?? []).length > 0
  )
    return "INCOMPLETE";
  return "PASS";
}

export function formatMarkdownReport(report) {
  const badge = statusBadge(report);
  const environment = report.environment ?? {};
  const image = environment.image;
  const lines = [
    `## Local Equivalent CI (${badge})`,
    "",
    `- **Head SHA**: \`${report.headSha}\`${report.dirty ? " (dirty working tree)" : ""}`,
    ...(report.runId ? [`- **Run ID**: \`${report.runId}\``] : []),
    `- **Base**: \`${report.baseRef}\` (\`${String(report.baseSha).slice(0, 10)}\`)`,
    `- **Selection**: ${report.stage} / ${report.planReason}`,
    `- **Total duration**: ${formatDuration(report.durationMs)}`,
    `- **Execution mode**: ${environment.mode ?? "native"}${environment.diagnostics ? " (native diagnostics; not Docker-equivalent coverage)" : ""}`,
    `- **Node / Host**: ${report.nodeVersion} (${report.platform}/${report.arch})`,
  ];
  if (report.failure)
    lines.push(
      `- **Failure**: ${report.failure.phase} / ${report.failure.kind} — ${report.error}`,
    );
  if (image) {
    lines.push(
      `- **Image**: \`${image.id ?? image.tag ?? "unresolved"}\`${image.source ? ` (${image.source})` : ""}${image.baseDigest ? `, base \`${image.baseDigest}\`` : ""}`,
    );
  }
  if (report.budget) {
    lines.push(
      `- **Budget**: ${report.budget.cpuQuotaPercent}% CPU, ${formatGiB(report.budget.memoryMaxBytes)} memory, ${report.budget.turboConcurrency} Turbo tasks, ${report.budget.vitestWorkers} Vitest workers`,
    );
  }
  if (report.queue) {
    lines.push(
      `- **Queue**: ${report.queue.profile} profile, waited ${formatDuration(report.queue.waitedMs ?? 0)}, ${report.queue.allocationReason ?? report.queue.reason ?? "admitted"}`,
    );
  }
  if (report.resources?.measured) {
    lines.push(
      `- **Peak usage**: ${(report.resources.peakMemoryBytes / 1024 ** 3).toFixed(2)} GiB memory, ${(report.resources.cpuUsageUsec / 1_000_000).toFixed(1)} CPU-seconds`,
    );
  }
  lines.push(
    "",
    "| Check | Gate | Status | Mode | Duration | Evidence |",
    "|---|---|---|---|---|---|",
  );
  for (const entry of report.results ?? []) {
    let statusText = entry.status + (entry.firstAttempt ? " (retried)" : "");
    if (entry.status === "skipped")
      statusText = `skipped (${entry.reason ?? entry.skipReason})`;
    if (entry.status === "unverified")
      statusText = `unverified (${entry.reason})`;
    const mode = entry.reused ? "reused" : (environment.mode ?? "native");
    const evidence = entry.reused
      ? `receipt ${entry.provenance?.createdAt ? new Date(entry.provenance.createdAt).toISOString() : "verified"}`
      : entry.logPath
        ? `[log](file://${entry.logPath})`
        : "";
    lines.push(
      `| \`${entry.id}\` | ${entry.gate ?? ""} | ${statusText} | ${mode} | ${formatDuration(entry.durationMs ?? 0)} | ${evidence} |`,
    );
  }
  const reused = (report.results ?? []).filter((entry) => entry.reused);
  if (reused.length > 0) {
    lines.push("", "### Reused stages");
    for (const entry of reused) {
      lines.push(
        `- \`${entry.id}\`: ${entry.reuseReason}; receipt ${entry.provenance?.receipt ?? "unknown"} (original ${formatDuration(entry.provenance?.originalDurationMs ?? 0)})`,
      );
    }
  }
  if (report.coverage) {
    lines.push(
      "",
      "### Coverage",
      `- Passed: ${report.coverage.passed.length}`,
      `- Skipped: ${report.coverage.skipped.length}`,
      `- Unverified: ${report.coverage.unverified.length}`,
    );
    for (const gap of report.coverage.unverified) {
      lines.push(`  - \`${gap.id}\`: ${gap.reason}`);
    }
  }
  if ((report.selectionNotes ?? []).length > 0) {
    lines.push("", "### Selection notes");
    for (const note of report.selectionNotes) lines.push(`- ${note}`);
  }
  if ((report.unverifiedPlatforms ?? []).length > 0) {
    lines.push("", "### Unverified Platform Coverage");
    for (const gap of report.unverifiedPlatforms) lines.push(`- ${gap}`);
  }
  if ((report.gaps ?? []).length > 0) {
    lines.push("", "### Gaps");
    for (const gap of report.gaps) lines.push(`- ${gap}`);
  }
  if (report.shadow) {
    const { verdict, reason, checks, platformGaps, warnings } = report.shadow;
    lines.push(
      "",
      "### Shadow coverage (advisory)",
      "",
      `- Verdict: ${verdict} (${reason})`,
      `- Platform gaps: ${platformGaps?.join(", ") || (platformGaps ? "none" : "unknown")}`,
      `- Operational warnings: ${warnings?.map((item) => item.reason).join(", ") || (warnings ? "none" : "unknown")}`,
    );
    for (const item of checks ?? [])
      lines.push(`- ${item.id}: ${item.state} — ${item.reason}`);
  }
  lines.push("", "> AGENT GENERATED");
  return `${lines.join("\n")}\n`;
}

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  }).trim();
}

function commandExists(name) {
  return spawnSync("which", [name], { stdio: "ignore" }).status === 0;
}

function dockerAvailable() {
  return (
    spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], {
      stdio: "ignore",
    }).status === 0
  );
}

export function planningTurboLock(repoRoot) {
  const lock = readFileSync(
    join(repoRoot, "pnpm-lock.yaml"),
    "utf8",
  ).replaceAll("\r\n", "\n");
  const sections = lock.split(/^(?=\S)/mu);
  const blocks = (section, key) =>
    sections
      .filter((text) => text.startsWith(section + ":\n"))
      .flatMap((text) =>
        text
          .split(/^  (?=\S)/mu)
          .filter((block) => block.startsWith(key + ":\n")),
      );
  const roots = blocks("importers", ".");
  const entries = roots.flatMap(
    (section) => section.match(/^      turbo:(?:\n        .*)*/gmu) ?? [],
  );
  const version =
    entries.length === 1 &&
    /^      turbo:\n        specifier: .*\n        version: (\d+\.\d+\.\d+(?:-[\w.-]+)?)$/u.exec(
      entries[0],
    )?.[1];
  if (!version)
    throw new Error("Expected one root turbo version in pnpm-lock.yaml");
  const name =
    process.platform === "linux" &&
    { x64: "linux-64", arm64: "linux-arm64" }[process.arch];
  if (!name) return { version };
  const key = `'@turbo/${name}@${version}'`;
  const matches = blocks("packages", key);
  const resolutions =
    matches.length === 1 && matches[0].match(/^    resolution:.*$/gmu);
  const integrity =
    resolutions?.length === 1 &&
    /^    resolution: \{integrity: (sha512-[A-Za-z0-9+/]{86}==)\}$/u.exec(
      resolutions[0],
    )?.[1];
  if (!integrity)
    throw new Error(
      `Expected one SHA-512 integrity for ${key} in pnpm-lock.yaml`,
    );
  return { version, name, integrity };
}

function planningTurbo(repoRoot, tempDir, env) {
  const {
    version: turboVersion,
    name,
    integrity,
  } = planningTurboLock(repoRoot);
  let binary = join(repoRoot, "node_modules/.bin/turbo");
  if (!existsSync(binary)) {
    if (!name)
      throw new Error(
        "Standalone planning requires Linux x64 or arm64. Install workspace dependencies on this platform.",
      );
    const url = `https://registry.npmjs.org/@turbo/${name}/-/${name}-${turboVersion}.tgz`;
    const archive = execFileSync(
      "curl",
      ["-q", "-fsS", "--max-time", "60", url],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    if (
      "sha512-" + createHash("sha512").update(archive).digest("base64") !==
      integrity
    )
      throw new Error("Standalone Turbo archive integrity mismatch");
    execFileSync("tar", ["-xz", "-C", tempDir, "--strip-components=1"], {
      input: archive,
    });
    binary = join(tempDir, "bin/turbo");
  }
  const actual = execFileSync(binary, ["--version"], {
    cwd: repoRoot,
    env,
    encoding: "utf8",
  }).trim();
  if (actual !== turboVersion)
    throw new Error(
      `Turbo version mismatch: expected ${turboVersion}, got ${actual}`,
    );
  return binary;
}

function comparisonBase(repoRoot, base, head) {
  const options = { cwd: repoRoot, encoding: "utf8" };
  const find = () => spawnSync("git", ["merge-base", base, head], options);
  let result = find();
  if (result.status !== 0 && /^[0-9a-f]{40}$/u.test(base)) {
    const shallow =
      git(["rev-parse", "--is-shallow-repository"], repoRoot) === "true";
    const fetch = spawnSync(
      "git",
      [
        "fetch",
        "--no-tags",
        "--no-recurse-submodules",
        ...(shallow ? ["--depth=64"] : ["--depth=1"]),
        "origin",
        base,
        ...(shallow ? [head] : []),
      ],
      {
        ...options,
        timeout: 60000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      },
    );
    if (fetch.status === 0) result = find();
  }
  if (result.status !== 0)
    throw new CiSelectionError(
      "CI_EVIDENCE_INVALID",
      `No comparison base for ${base}. Fetch it or pass a valid --base. Do not edit path mappings for this error.`,
    );
  return result.stdout.trim();
}

function computeCiPlan({
  repoRoot,
  baseSha,
  full,
  stage,
  scheduleStateDir,
  tempDir,
  env,
}) {
  if (full) {
    const raw = execFileSync(
      process.execPath,
      ["scripts/plan-ci.mjs", "--full"],
      {
        cwd: repoRoot,
        env,
        encoding: "utf8",
      },
    );
    return {
      ...JSON.parse(raw),
      "windows-tests": { include: [] },
      foundation: false,
      windowsPackaging: false,
      packagingMacos: false,
      reason: "Forced full Linux coverage (--full)",
    };
  }
  const affectedPath = join(tempDir, "ci-affected.json");
  const query = spawnSync(
    planningTurbo(repoRoot, tempDir, env),
    ["query", "affected", "--base", baseSha, "--head", "HEAD"],
    {
      cwd: repoRoot,
      env,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  if (query.status !== 0) {
    throw new CiSelectionError(
      "CI_EVIDENCE_INVALID",
      `turbo query affected failed (exit ${query.status}): ${(query.stderr || query.stdout || "").trim()}\nCheck the planning tool and comparison history, then rerun. Do not edit path mappings for this error.`,
    );
  }
  writeFileSync(affectedPath, query.stdout);
  const raw = execFileSync(
    process.execPath,
    [
      "scripts/plan-ci.mjs",
      "--stage",
      stage,
      "--base",
      baseSha,
      "--affected",
      affectedPath,
      ...(scheduleStateDir ? ["--schedule-state", scheduleStateDir] : []),
    ],
    { cwd: repoRoot, env, encoding: "utf8" },
  );
  return JSON.parse(raw);
}

function provisionalBudget() {
  const selected = selectResources(detectResources(), process.env);
  return {
    selected,
    turboConcurrency: Math.max(
      1,
      Math.min(4, Math.floor(selected.cpuQuotaPercent / 100)),
    ),
    vitestWorkers: selected.workers,
    cpuQuotaPercent: selected.cpuQuotaPercent,
    memoryMaxBytes: selected.memoryMaxBytes,
    memoryHighBytes: selected.memoryHighBytes,
    workers: selected.workers,
  };
}

export function budgetFromAllocation(allocation, profile) {
  const memoryHighBytes =
    allocation.memoryHighBytes ??
    Math.floor((allocation.memoryMaxBytes * 0.9) / (64 * 1024 ** 2)) *
      (64 * 1024 ** 2);
  const workers = Math.max(
    1,
    Math.min(
      allocation.workers ?? 1,
      Math.floor(allocation.cpuQuotaPercent / 100),
      Math.floor(memoryHighBytes / (2 * GiB)),
    ),
  );
  const budget = {
    selected: allocation,
    turboConcurrency: Math.max(
      1,
      Math.min(4, Math.floor(allocation.cpuQuotaPercent / 100)),
    ),
    vitestWorkers: workers,
    ...allocation,
    memoryHighBytes,
    workers,
  };
  budget.resourceBudget = buildResourceBudget(
    profile === "package" ? "package" : "verification",
    {
      ...allocation,
      memoryHighBytes,
      workers,
    },
    workers,
  );
  return budget;
}

export function frozenEnv(budget) {
  return {
    BB_RESOURCE_CPU_QUOTA_PERCENT: String(budget.cpuQuotaPercent),
    BB_RESOURCE_MEMORY_MAX_BYTES: String(budget.memoryMaxBytes),
    BB_RESOURCE_MEMORY_HIGH_BYTES: String(budget.memoryHighBytes),
    BB_RESOURCE_VITEST_WORKERS: String(budget.workers),
    VITEST_MAX_WORKERS: String(budget.vitestWorkers),
    ...(budget.resourceBudget
      ? { BB_RESOURCE_BUDGET: JSON.stringify(budget.resourceBudget) }
      : {}),
  };
}

function resolveChecks({
  repoRoot,
  selection,
  changedFiles,
  baseRef,
  baseSha,
  depsChanged,
  hasXvfb,
  budget,
  only,
  executionMode,
  nativeSupplement = false,
  fullRun,
  queryArtifactsDir,
}) {
  if (nativeSupplement) {
    const dockerPlan = selectCiChecks({
      repoRoot,
      selection,
      changedFiles,
      baseRef,
      baseSha,
      depsChanged,
      hasXvfb: true,
      queryArtifactsDir,
      budget,
      mode: "local",
      executionMode: "docker",
      fullRun,
    });
    const wantedIds = new Set(
      dockerPlan.unverified
        .map(({ id }) => NATIVE_SUPPLEMENT_CHECKS[id])
        .filter(Boolean),
    );
    const nativePlan = selectCiChecks({
      repoRoot,
      selection,
      changedFiles,
      baseRef,
      baseSha,
      depsChanged,
      hasXvfb,
      queryArtifactsDir,
      budget,
      mode: "local",
      executionMode: "native",
      fullRun,
    });
    return {
      ...nativePlan,
      checks: nativePlan.checks.filter((check) => wantedIds.has(check.id)),
      skipped: [],
      unverified: nativePlan.unverified.filter(
        (gap) =>
          NATIVE_SUPPLEMENT_CHECKS[gap.id] &&
          wantedIds.has(NATIVE_SUPPLEMENT_CHECKS[gap.id]),
      ),
    };
  }
  const result = selectCiChecks({
    repoRoot,
    selection,
    changedFiles,
    baseRef,
    baseSha,
    depsChanged,
    hasXvfb,
    queryArtifactsDir,
    budget,
    mode: "local",
    executionMode,
    fullRun,
  });
  if (!only) return result;
  const matches = (id) =>
    only.some(
      (prefix) =>
        id === prefix ||
        id.startsWith(`${prefix}:`) ||
        id.startsWith(`${prefix} `),
    );
  return {
    ...result,
    checks: result.checks.filter((check) => matches(check.id)),
    skipped: result.skipped.filter((check) => matches(check.id)),
    unverified: result.unverified.filter((check) => matches(check.id)),
  };
}

export function queueProfile(checks, executionMode, selection) {
  if (checks.some((check) => check.profile === "package")) return "package";
  if (
    executionMode === "docker" &&
    selection.lightweight &&
    checks.every((check) => ["none", "root"].includes(check.dependencyScope))
  )
    return "light";
  if (checks.some((check) => check.nativeIsolation)) return "heavy";
  return "light";
}

function describeImage(repoRoot) {
  try {
    return { ...resolveImage({ repoRoot, build: false }), status: "ready" };
  } catch (error) {
    const image = readImageLock(repoRoot);
    const key = buildKey({
      dockerfile: readFileSync(
        join(repoRoot, "docker/local-ci/Dockerfile"),
        "utf8",
      ),
      image,
    });
    return {
      status: "not-built",
      tag: imageTag(image, key),
      buildKey: key,
      baseDigest: image.baseDigest,
      nodeVersion: image.nodeVersion,
      pnpmVersion: image.pnpmVersion,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

function previewQueue({ opts, profile, exclusive }) {
  if (!opts.queueEnabled)
    return { enabled: false, reason: "queue disabled by --no-queue" };
  const store = new QueueStore({
    dir: opts.queueDir ?? defaultQueueDir(),
  });
  const status = store.status({ writeRecovered: false });
  const waiter = {
    token: "preview",
    profile,
    exclusive,
    createdAt: Date.now(),
  };
  const allocation = evaluateWaiters({
    profile,
    token: waiter.token,
    capacity: status.capacity,
    state: {
      reservations: status.active,
      waiters: [...status.waiters, waiter],
    },
  });
  return {
    enabled: true,
    probeFailure: status.probeFailure,
    profile,
    active: status.active.map((entry) => ({
      profile: entry.profile,
      cpuQuotaPercent: entry.cpuQuotaPercent,
      memoryMaxBytes: entry.memoryMaxBytes,
    })),
    waiters: status.waiters.length,
    position: allocation.position ?? status.waiters.length + 1,
    admittedNow: allocation.admitted,
    reason: allocation.admitted
      ? "capacity is available; a run would acquire a slot"
      : allocation.reason,
    allocation: allocation.allocation ?? null,
    capacity: {
      effectiveCpus: status.capacity.effectiveCpus,
      heavySlots: status.capacity.heavySlots,
      memoryBudgetBytes: status.capacity.memoryBudgetBytes,
    },
  };
}

function receiptEvaluation({ receipts, check, ctx, imageId }) {
  if (!receipts) return { valid: false, reason: "receipts disabled" };
  return receipts.evaluate(
    check,
    computeReceiptInputs({ check, ctx, imageId }),
  );
}

function receiptPreview({ receipts, checks, ctx, imageId }) {
  return checks
    .filter((check) => check.resumable)
    .map((check) => ({
      id: check.id,
      resumable: true,
      ...receiptEvaluation({ receipts, check, ctx, imageId }),
    }));
}

function isMainlineCommit(repoRoot, sha) {
  return (
    spawnSync(
      "git",
      ["merge-base", "--is-ancestor", sha, "refs/remotes/origin/main"],
      { cwd: repoRoot, stdio: "ignore" },
    ).status === 0
  );
}

function commandCause(check, result, rawOutput) {
  if (result.scopeRefused) return "isolation-failed";
  const output = stripVTControlCharacters(rawOutput);
  if (
    result.oomKilled ||
    result.exitCode === 137 ||
    /FATAL ERROR: .*heap out of memory/iu.test(output)
  )
    return "oom";
  if (result.signal || [130, 143].includes(result.exitCode)) return "cancelled";
  if ([125, 126, 127].includes(result.exitCode)) return "untrusted";
  if (check.id === "dependencies-audit") {
    return /^check-dependencies-audit error: .*\b(?:ECONNRESET|EAI_AGAIN|ETIMEDOUT)\b/mu.test(
      output,
    )
      ? "transient"
      : "unknown";
  }
  if (
    /^(?:.*\bAssertionError\b|Version mismatch: bb-app=|.*error TS\d+:|The plugin SDK surface changed without a version bump:|.*ERR_PNPM_OUTDATED_LOCKFILE\b)/mu.test(
      output,
    )
  )
    return "deterministic";
  return "unknown";
}

function publicResult(entry) {
  const result = { ...entry };
  for (const key of [
    "logPath",
    "tail",
    "firstFailure",
    "provenance",
    "receiptPath",
    "reuseReason",
    "outputs",
  ])
    delete result[key];
  if (entry.firstAttempt)
    result.firstAttempt = publicResult(entry.firstAttempt);
  return result;
}

const messages = {
  "queue-lock-timeout": "Timed out waiting for the CI queue lock.",
  "queue-capacity-timeout": "Timed out waiting for a verification slot.",
  "queue-budget-refused": "The requested verification budget is unavailable.",
  "queue-state-corrupt": "Corrupt CI queue state.",
  "docker-probe-failed": "Docker probe failed.",
  interrupted: "Local CI was interrupted.",
  "bootstrap-failed": "Docker workspace setup failed.",
  "execution-failed": "CI execution failed.",
  "cleanup-failed": "CI resource cleanup failed.",
  "selection-failed": "Could not select CI checks.",
  "setup-failed": "Local CI setup failed.",
};

function describeFailure(run, error) {
  const details = error instanceof QueueError ? error.details : {};
  const kind = details.kind ?? run.kind;
  const failure = {
    phase: run.phase,
    kind,
    profile: run.profile,
    durationMs: Date.now() - run.started,
    position: details.position ?? run.position,
    blockReason:
      kind === "queue-lock-timeout"
        ? "state-lock"
        : (details.blockReason ?? run.blockReason),
    retries: details.retries ?? run.retries,
  };
  const code = error instanceof CiSelectionError ? error.code + " " : "";
  return { failure, error: code + messages[kind] };
}

function writeFailureReport(path, run, error) {
  if (!path) return;
  const report = {
    schemaVersion: 2,
    ok: false,
    outcome: "failed",
    ...run.revisions,
    stage: run.stage,
    environment: { mode: run.mode },
    ...(run.firstFailure ?? describeFailure(run, error)),
    results: [],
  };
  report.shadow = unverifiedShadow(
    run.candidate ?? {
      event: "local",
      ...run.revisions,
      commitSha: run.revisions.headSha ?? null,
      required: null,
      targets: null,
    },
    report.failure.kind,
  );
  try {
    const markdown = [
      "## Local Equivalent CI (FAIL)",
      "",
      report.error,
      "Shadow coverage: unverified",
      "",
      ...Object.entries({
        ...run.revisions,
        stage: run.stage,
        mode: run.mode,
        ...report.failure,
      })
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => "- **" + key + "**: " + value),
      "",
      "> AGENT GENERATED",
      "",
    ].join("\n");
    writeFileSync(
      path,
      path.endsWith(".json")
        ? JSON.stringify(report, null, 2) + "\n"
        : markdown,
    );
  } catch (writeError) {
    process.stderr.write(
      `Could not write failure report: ${writeError.message}\n`,
    );
  }
}

function isSampledRun(opts) {
  return (
    !process.env.CI &&
    !opts.dryRun &&
    !opts.listChecks &&
    !opts.only &&
    !opts.skipDirtyCheck &&
    opts.queueEnabled &&
    opts.executionMode !== "native"
  );
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const run = {
    revisions: {},
    stage: opts.stage,
    mode: opts.executionMode,
    start(phase, kind) {
      this.phase = phase;
      this.kind = kind;
      this.started = Date.now();
      this.retries = 0;
      this.position = undefined;
      this.blockReason = undefined;
    },
  };
  run.start("setup", "setup-failed");
  try {
    await runLocalCi(opts, run);
    run.history?.finish(run.report);
  } catch (error) {
    if (run.phase !== "publish")
      writeFailureReport(opts.reportFile, run, error);
    run.history?.finish(
      run.report,
      (run.firstFailure ?? describeFailure(run, error)).failure,
    );
    throw error;
  } finally {
    if (run.tempDir) {
      try {
        rmSync(run.tempDir, { recursive: true, force: true });
      } catch (error) {
        process.stderr.write(
          `Temporary directory cleanup failed: ${error.message}\n`,
        );
      }
    }
  }
}

async function runLocalCi(opts, run) {
  const scheduleStateDir =
    process.platform === "linux"
      ? join(
          process.env.XDG_STATE_HOME ||
            join(process.env.HOME || "", ".local/state"),
          "bb-ci",
          "linux",
        )
      : null;
  if (
    !opts.json &&
    scheduleStateDir &&
    existsSync(join(scheduleStateDir, "poll.json"))
  ) {
    const sched = scheduleStatus(scheduleStateDir);
    if (sched.missing || sched.nightlyMissing) {
      process.stderr.write(
        `[schedule] warning: bb-ci-regression is stale (poll missing=${sched.missing}, nightly missing=${sched.nightlyMissing}); run scripts/ci-schedule status\n`,
      );
    }
  }
  const repoRoot = git(["rev-parse", "--show-toplevel"], process.cwd());
  const headSha = git(["rev-parse", "HEAD"], repoRoot);
  run.revisions.headSha = headSha;
  const treeSha = git(["rev-parse", "HEAD^{tree}"], repoRoot);
  run.revisions.treeSha = treeSha;
  if (
    opts.executionMode === "native" &&
    !opts.dryRun &&
    !existsSync(join(repoRoot, "node_modules"))
  ) {
    throw new Error(
      `Missing node_modules in ${repoRoot}. Run pnpm install --frozen-lockfile --prefer-offline first.`,
    );
  }
  const dirtyStatus = git(["status", "--short"], repoRoot);
  const dirty = dirtyStatus.length > 0;
  if (isSampledRun(opts)) {
    run.history = openRunHistory(repoRoot, {
      stage: opts.stage,
      mode: opts.executionMode,
      headSha,
      treeSha,
    });
    run.revisions.runId = run.history.runId;
  }
  if (dirty && !opts.skipDirtyCheck) {
    throw new Error(
      "Working tree has uncommitted changes. Commit first or pass --skip-dirty-check.",
    );
  }
  if (dirty && opts.postPr !== null) {
    throw new Error("Refusing --post-pr on a dirty working tree.");
  }
  run.start("selection", "selection-failed");
  const baseSha = comparisonBase(repoRoot, opts.base, headSha);
  run.revisions.baseSha = baseSha;
  if (!(opts.stage === "full" && isMainlineCommit(repoRoot, headSha))) {
    checkMappings({ cwd: repoRoot, base: baseSha, head: headSha });
  }
  run.start("docker-probe", "docker-probe-failed");
  const dockerUsable = dockerAvailable();
  let executionMode = opts.executionMode;
  if (executionMode === "auto") {
    if (!dockerUsable) {
      if (!opts.dryRun) {
        throw new Error(
          "Docker is not available. Install/start Docker or pass --native-diagnostics for explicit native diagnostics (not Docker-equivalent coverage).",
        );
      }
      executionMode = "native";
    } else {
      executionMode = "docker";
    }
  }
  if (executionMode === "docker" && !dockerUsable && !opts.dryRun) {
    throw new Error(
      "Docker is not available. Install/start Docker or pass --native-diagnostics for explicit native diagnostics (not Docker-equivalent coverage).",
    );
  }
  run.mode = executionMode;
  run.history?.update({ mode: executionMode, baseSha });
  run.start("selection", "selection-failed");
  if (executionMode === "docker" && dirty && !opts.dryRun) {
    throw new Error(
      "Docker mode cannot produce clean evidence from a dirty checkout. Commit first or use --native-diagnostics for diagnostics.",
    );
  }

  const changedFiles = git(
    ["diff", "--name-only", "--no-renames", baseSha, "HEAD", "--"],
    repoRoot,
  )
    .split("\n")
    .filter(Boolean);

  const env = buildStepEnv(process.env);
  const logDir = mkdtempSync(
    join(tmpdir(), `bb-local-ci-${headSha.slice(0, 8)}-`),
  );
  run.tempDir = logDir;
  const queryArtifactsDir =
    executionMode === "docker"
      ? "/outputs/query-functions"
      : join(logDir, "query-functions");
  const plan = computeCiPlan({
    repoRoot,
    baseSha,
    full: opts.full,
    stage: opts.stage,
    scheduleStateDir,
    tempDir: logDir,
    env,
  });
  const depsChanged =
    execFileSync(
      process.execPath,
      ["scripts/ci-dependencies-changed.mjs", baseSha],
      {
        cwd: repoRoot,
        env,
        encoding: "utf8",
      },
    ).trim() === "true";
  const hasXvfb = executionMode === "docker" ? true : commandExists("xvfb-run");
  run.start("budget", "queue-budget-refused");
  const provisional = provisionalBudget();
  run.start("selection", "selection-failed");
  let selected = resolveChecks({
    repoRoot,
    selection: plan,
    changedFiles,
    baseRef: opts.base,
    baseSha,
    depsChanged,
    hasXvfb,
    budget: provisional,
    only: opts.only,
    executionMode,
    nativeSupplement: opts.nativeSupplement,
    fullRun: opts.full,
    queryArtifactsDir,
  });
  if (opts.only && selected.checks.length === 0) {
    throw new Error(
      `--only matched no selected CI check: ${opts.only.join(", ")}`,
    );
  }
  const unverifiedPlatforms = detectUnverifiedPlatforms({
    plan,
    changedFiles,
    hasXvfb,
  });
  if (opts.full) {
    unverifiedPlatforms.push(
      "Forced full Linux coverage does not include the Windows or macOS native jobs",
    );
  }
  const receiptStore = new ReceiptStore({ cwd: repoRoot });
  let image = executionMode === "docker" ? describeImage(repoRoot) : null;
  let imageId = image?.id ?? null;
  const ctx = {
    repoRoot,
    headSha,
    treeSha,
    baseSha,
    dirty,
    executionMode,
    budget: provisional,
    imageId,
  };
  run.candidate = localCandidate(ctx, opts, selected, unverifiedPlatforms);
  const profile = queueProfile(selected.checks, executionMode, plan);
  const exclusive = executionMode === "native";
  run.profile = profile;
  run.start("queue-preview", "setup-failed");
  const queuePreview = previewQueue({ opts, profile, exclusive });
  run.start("selection", "selection-failed");
  if (opts.listChecks) {
    for (const check of selected.checks) {
      process.stdout.write(`${check.id}\t${check.reason}\n`);
    }
    return;
  }
  if (opts.dryRun) {
    const previewPayload = {
      dryRun: true,
      headSha,
      treeSha,
      baseRef: opts.base,
      baseSha,
      dirty,
      changedFiles,
      depsChanged,
      stage: opts.stage,
      forced: env.TURBO_FORCE === "true",
      planReason: plan.reason,
      selectionNotes: plan.notes ?? [],
      executionMode,
      diagnostics: executionMode === "native" && !opts.nativeSupplement,
      ...(opts.nativeSupplement ? { supplement: true } : {}),
      image,
      budget: provisional,
      queue: queuePreview,
      receipts: receiptPreview({
        receipts: receiptStore,
        checks: selected.checks,
        ctx,
        imageId,
      }),
      steps: [
        ...selected.checks.map((check) => ({
          id: check.id,
          gate: check.gate,
          status: "run",
          reason: check.reason,
          isolated: check.nativeIsolation,
          command: check.commands
            .map((command) => shellJoin([command.command, ...command.args]))
            .join(" && "),
          resumable: check.resumable,
        })),
        ...selected.skipped.map((check) => ({
          id: check.id,
          gate: check.gate,
          status: "skip",
          reason: check.reason,
          skipReason: check.reason,
          isolated: false,
          command: null,
        })),
      ],
      unverified: selected.unverified,
      unverifiedPlatforms,
    };
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(previewPayload, null, 2)}\n`);
    } else {
      process.stdout.write(
        `Local CI dry-run for ${headSha.slice(0, 10)} (base ${opts.base} @ ${baseSha.slice(0, 10)})\n`,
      );
      process.stdout.write(`Selection: ${opts.stage} / ${plan.reason}\n`);
      process.stdout.write(
        `Execution: ${executionMode}${executionMode === "docker" ? ` (${image?.id ?? image?.tag ?? "image unresolved"})` : opts.nativeSupplement ? " (native supplement; requires matching Docker report)" : " (native diagnostics; not Docker-equivalent coverage)"}\n`,
      );
      process.stdout.write(
        `Queue: ${queuePreview.enabled === false ? queuePreview.reason : `${queuePreview.profile}, ${queuePreview.admittedNow ? "slot available now" : queuePreview.reason}`}\n`,
      );
      for (const check of selected.checks) {
        process.stdout.write(
          `  [run${check.nativeIsolation ? " isolated" : ""}] ${check.id} (${check.reason})\n`,
        );
      }
      for (const check of selected.skipped) {
        process.stdout.write(`  [skip] ${check.id} (${check.reason})\n`);
      }
      for (const gap of selected.unverified) {
        process.stdout.write(`  [unverified] ${gap.id} (${gap.reason})\n`);
      }
      for (const gap of unverifiedPlatforms) {
        process.stdout.write(`  [platform gap] ${gap}\n`);
      }
    }
    return;
  }

  let queueStore = null;
  let reservation = null;
  let queueInfo = null;
  let workspaceRun = null;
  let cleaned = false;
  const activeContainers = new Set();
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const name of activeContainers) {
      spawnSync("docker", ["rm", "--force", name], { stdio: "ignore" });
    }
    activeContainers.clear();
    let failure;
    try {
      if (reservation && queueStore) queueStore.release(reservation.token);
    } catch (error) {
      failure = error;
    }
    try {
      workspaceRun?.cleanup();
    } catch (error) {
      failure ??= error;
    }
    if (failure) throw failure;
  };
  const cleanupAfterFailure = () => {
    try {
      cleanup();
    } catch (error) {
      process.stderr.write(`Cleanup failed: ${error.message}\n`);
    }
  };
  const onSignal = (signal) => {
    process.stderr.write(
      `local-ci interrupted (${signal}); releasing resources\n`,
    );
    run.kind = "interrupted";
    writeFailureReport(opts.reportFile, run);
    run.history?.finish(
      undefined,
      (run.firstFailure ?? describeFailure(run)).failure,
    );
    cleanupAfterFailure();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  let budget = provisional;
  try {
    const needsQueue =
      opts.queueEnabled &&
      process.env.BB_CI_QUEUE !== "0" &&
      selected.checks.length > 0 &&
      (opts.resume
        ? !selected.checks.every(
            (check) =>
              check.resumable &&
              receiptEvaluation({
                receipts: receiptStore,
                check,
                ctx,
                imageId,
              }).valid,
          )
        : true);
    if (needsQueue) {
      queueStore = new QueueStore({ dir: opts.queueDir ?? defaultQueueDir() });
      const startedWaiting = Date.now();
      let lastWait = "";
      run.start("queue-acquire", "setup-failed");
      const acquisition = await queueStore.acquireAsync({
        profile,
        label: `${repoRoot.split("/").at(-1)}@${headSha.slice(0, 8)}`,
        cwd: repoRoot,
        timeoutMs: opts.queueTimeoutMs,
        exclusive,
        onWait: (decision) => {
          run.position = decision.position;
          run.blockReason = decision.blockReason;
          run.retries++;
          const text = `queue position ${decision.position}: ${decision.reason}`;
          if (text !== lastWait) {
            lastWait = text;
            process.stderr.write(`[queue] ${text}\n`);
          }
        },
      });
      reservation = acquisition.reservation;
      run.start("budget", "queue-budget-refused");
      budget = budgetFromAllocation(reservation, profile);
      queueInfo = {
        profile,
        waitedMs: Date.now() - startedWaiting,
        positionAtStart: acquisition.position ?? 1,
        capacity: {
          effectiveCpus: acquisition.capacity.effectiveCpus,
          heavySlots: acquisition.capacity.heavySlots,
        },
        allocationReason: `admitted ${reservation.cpuQuotaPercent}% CPU, ${formatGiB(reservation.memoryMaxBytes)}`,
      };
      Object.assign(env, frozenEnv(budget));
      run.start("selection", "selection-failed");
      selected = resolveChecks({
        repoRoot,
        selection: plan,
        changedFiles,
        baseRef: opts.base,
        baseSha,
        depsChanged,
        hasXvfb,
        budget,
        only: opts.only,
        executionMode,
        nativeSupplement: opts.nativeSupplement,
        fullRun: opts.full,
        queryArtifactsDir,
      });
    } else {
      Object.assign(env, frozenEnv(budget));
    }

    ctx.budget = budget;
    ctx.imageId = imageId;

    run.tempDir = null;
    let bootstrapError;
    const progress = (entry) => {
      if (opts.json) return;
      if (entry.status === "running") {
        process.stderr.write(`[START] ${entry.id} (${entry.reuseReason})\n`);
        return;
      }
      const tag =
        entry.status === "passed"
          ? entry.reused
            ? "REUSE"
            : "PASS"
          : entry.status === "skipped"
            ? "SKIP"
            : "FAIL";
      const extra = entry.reused
        ? " (receipt)"
        : entry.status === "failed" && entry.logPath
          ? ` -> ${entry.logPath}`
          : "";
      process.stderr.write(
        `[${tag} ${formatDuration(entry.durationMs ?? 0)}] ${entry.id}${extra}\n`,
      );
    };

    const executeCheck = async (check, retry = false) => {
      const safeId = check.id.replace(/[^a-zA-Z0-9._-]+/gu, "_");
      const logPath = join(logDir, `${safeId}${retry ? ".retry" : ""}.log`);
      if (executionMode === "docker") {
        if (!workspaceRun) {
          run.start("bootstrap", "bootstrap-failed");
          image ??= resolveImage({ repoRoot, build: opts.buildImage });
          imageId = image.id;
          ctx.imageId = imageId;
          const selectedBudget = budget;
          workspaceRun = prepareDockerRun({
            repoRoot,
            headSha,
            imageId: image.id,
            nodeVersion: image.nodeVersion,
            selected: selectedBudget,
            env,
            keepWorkspace: opts.keepWorkspace,
          });
          workspaceRun.image = image;
          if (queueStore && reservation) {
            queueStore.attachContainer(reservation.token, workspaceRun.name);
          }
          mkdirSync(join(workspaceRun.paths.outputsDir, "query-functions"), {
            recursive: true,
          });
          chmodSync(
            join(workspaceRun.paths.outputsDir, "query-functions"),
            0o777,
          );
          if (
            selected.checks.some((entry) => entry.dependencyScope !== "none")
          ) {
            process.stderr.write(
              "[docker] bootstrapping workspace dependencies\n",
            );
            const boot = bootstrapDocker(workspaceRun, {
              rootOnly: profile === "light",
              logPath: join(logDir, "docker-bootstrap.log"),
            });
            if (boot.exitCode !== 0) {
              throw new Error(
                `Docker workspace dependency install failed; see ${join(logDir, "docker-bootstrap.log")}`,
              );
            }
          }
        }
        const startedAt = Date.now();
        run.start("execution", "execution-failed");
        let lastPeaks = null;
        for (const command of check.commands) {
          const commandName =
            command.command === process.execPath ? "node" : command.command;
          const hostCwd = command.cwd ?? repoRoot;
          const relativeCwd = relative(repoRoot, hostCwd);
          if (relativeCwd.startsWith("..")) {
            throw new Error(
              `Check ${check.id} runs outside the repository (${hostCwd})`,
            );
          }
          const result = runDockerCommand({
            run: workspaceRun,
            command: commandName,
            args: command.args,
            cwd: relativeCwd || ".",
            env:
              check.id === "maintenance-fixtures"
                ? command.env
                : {
                    ...frozenEnv(budget),
                    ...(env.TURBO_FORCE === "true"
                      ? { TURBO_FORCE: "true" }
                      : {}),
                    ...command.env,
                  },
            timeoutMs: 45 * 60_000,
            logPath,
            append: check.commands.indexOf(command) > 0,
            onCreate: (containerName) => {
              activeContainers.add(containerName);
              if (queueStore && reservation) {
                queueStore.attachContainer(reservation.token, containerName);
              }
            },
          });
          activeContainers.delete(result.container);
          lastPeaks = {
            memoryPeakBytes:
              Math.max(
                result.peaks?.memoryPeakBytes ?? 0,
                lastPeaks?.memoryPeakBytes ?? 0,
              ) || null,
            cpuUsageUsec:
              (lastPeaks?.cpuUsageUsec ?? 0) +
              (result.peaks?.cpuUsageUsec ?? 0),
          };
          appendFileSync(
            logPath,
            `\n[docker] exit ${result.exitCode}: ${commandName} ${command.args.join(" ")}\n`,
          );
          if (result.exitCode !== 0) {
            const tail = existsSync(logPath)
              ? readFileSync(logPath, "utf8")
                  .split("\n")
                  .slice(-40)
                  .join("\n")
                  .trim()
              : null;
            return {
              status: "failed",
              oomKilled: result.oomKilled,
              exitCode: result.exitCode,
              durationMs: Date.now() - startedAt,
              logPath,
              tail,
              peaks: lastPeaks,
            };
          }
        }
        return {
          status: "passed",
          durationMs: Date.now() - startedAt,
          logPath,
          peaks: lastPeaks,
        };
      }

      const startedAt = Date.now();
      for (const command of check.commands) {
        const commandEnv = buildStepEnv(env, {
          ...frozenEnv(budget),
          ...command.env,
          ...(reservation
            ? { BB_CI_RESERVATION: reservation.token }
            : opts.queueEnabled
              ? {}
              : { BB_CI_QUEUE: "0" }),
        });
        if (check.id === "maintenance-fixtures") {
          for (const key of Object.keys(commandEnv))
            if (key.startsWith("BB_RESOURCE_") || key === "BB_CI_RESERVATION")
              delete commandEnv[key];
        }
        let commandName = command.command;
        let args = command.args;
        if (
          check.nativeIsolation &&
          process.platform === "linux" &&
          existsSync(join(repoRoot, "scripts/run-resource-isolated"))
        ) {
          commandName = join(repoRoot, "scripts/run-resource-isolated");
          args = [
            "--profile",
            check.profile,
            "--",
            "bash",
            "-c",
            'echo BB_CHECK_STARTED >&2; exec "$@"',
            "bb-check",
            command.command,
            ...command.args,
          ];
        }
        const fd = openSync(logPath, "a");
        let child;
        try {
          child = spawnSync(commandName, args, {
            cwd: command.cwd ?? repoRoot,
            env: commandEnv,
            stdio: ["ignore", fd, fd],
            timeout: 45 * 60_000,
          });
        } finally {
          closeSync(fd);
        }
        const exitCode = child.status ?? 1;
        appendFileSync(
          logPath,
          `\n[local] exit ${exitCode}: ${commandName} ${args.join(" ")}\n`,
        );
        if (exitCode !== 0) {
          const tail = readFileSync(logPath, "utf8")
            .split("\n")
            .slice(-40)
            .join("\n")
            .trim();
          return {
            status: "failed",
            scopeRefused:
              commandName !== command.command &&
              (readFileSync(logPath, "utf8").match(/^BB_CHECK_STARTED$/gmu)
                ?.length ?? 0) <= check.commands.indexOf(command),
            signal: child.signal,
            exitCode,
            durationMs: Date.now() - startedAt,
            logPath,
            tail,
          };
        }
      }
      return { status: "passed", durationMs: Date.now() - startedAt, logPath };
    };

    if (
      executionMode === "docker" &&
      selected.checks.some(
        (check) =>
          !opts.resume ||
          !check.resumable ||
          !receiptEvaluation({
            receipts: receiptStore,
            check,
            ctx,
            imageId,
          }).valid,
      )
    ) {
      run.start("bootstrap", "bootstrap-failed");
      image = resolveImage({ repoRoot, build: opts.buildImage });
      imageId = image.id;
      ctx.imageId = imageId;
    }
    mkdirSync(join(logDir, "query-functions"), { recursive: true });
    const startedAt = Date.now();
    run.start("execution", "execution-failed");
    run.candidate = localCandidate(ctx, opts, selected, unverifiedPlatforms);
    const execution = await executeChecks({
      candidate: run.candidate,
      checks: selected.checks,
      ctx,
      imageId,
      receipts: receiptStore,
      reuse: opts.resume,
      purpose: opts.purpose,
      execute: async (check, retry) => {
        let result;
        try {
          result = await executeCheck(check, retry);
        } catch (error) {
          if (run.phase === "bootstrap" && !run.firstFailure) {
            bootstrapError = error;
            run.firstFailure = describeFailure(run, error);
          }
          throw error;
        }
        const output = readFileSync(result.logPath, "utf8");
        return {
          ...result,
          ...(result.status === "failed"
            ? { failure: { kind: commandCause(check, result, output) } }
            : {}),
          cacheSummary:
            output.match(/Cached:\s+\d+ cached,\s+\d+ total/gu) ?? [],
        };
      },
      onProgress: (entry) => {
        if (entry.status === "failed" && !run.firstFailure) {
          run.firstFailure = describeFailure(run);
          run.firstFailure.failure.kind =
            (entry.firstAttempt ?? entry).failure?.kind ?? run.kind;
        }
        progress(entry);
      },
    });
    if (bootstrapError) throw bootstrapError;
    const skippedResults = selected.skipped.map((check) => ({
      id: check.id,
      title: check.title,
      gate: check.gate,
      status: "skipped",
      reason: check.reason,
      durationMs: 0,
      reused: false,
    }));
    const allResults = [...execution.results, ...skippedResults];
    const failed = execution.failed;
    const passed = allResults.filter((entry) => entry.status === "passed");
    const skipped = allResults.filter((entry) => entry.status === "skipped");
    const unverified = [
      ...selected.unverified.map((entry) => ({
        id: entry.id,
        reason: entry.reason,
      })),
      ...allResults
        .filter((entry) => entry.status === "unverified")
        .map((entry) => ({
          id: entry.id,
          reason: entry.reason,
        })),
    ];
    const report = {
      schemaVersion: 2,
      ok: !failed,
      outcome: failed
        ? "failed"
        : opts.only ||
            executionMode === "native" ||
            unverified.length ||
            unverifiedPlatforms.length
          ? "incomplete"
          : "passed",
      ...(run.history ? { runId: run.history.runId } : {}),
      headSha,
      treeSha,
      baseRef: opts.base,
      baseSha,
      dirty,
      stage: opts.stage,
      forced: env.TURBO_FORCE === "true",
      planReason: plan.reason,
      selectionNotes: plan.notes ?? [],
      durationMs: Date.now() - startedAt,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      environment: {
        mode: executionMode,
        diagnostics: executionMode === "native" && !opts.nativeSupplement,
        ...(opts.nativeSupplement ? { supplement: true } : {}),
        image,
        uid: process.getuid?.() ?? null,
        cleanEnv: executionMode === "docker",
      },
      budget: {
        cpuQuotaPercent: budget.cpuQuotaPercent,
        memoryMaxBytes: budget.memoryMaxBytes,
        memoryHighBytes: budget.memoryHighBytes,
        turboConcurrency: budget.turboConcurrency,
        vitestWorkers: budget.vitestWorkers,
      },
      queue: queueInfo,
      resources: {
        peakMemoryBytes: Math.max(
          0,
          ...allResults.map((entry) => entry.peaks?.memoryPeakBytes ?? 0),
        ),
        cpuUsageUsec: allResults.reduce(
          (total, entry) => total + (entry.peaks?.cpuUsageUsec ?? 0),
          0,
        ),
        measured: allResults.some(
          (entry) => entry.peaks?.memoryPeakBytes != null,
        ),
      },
      results: allResults,
      coverage: {
        passed: passed.map((entry) => entry.id),
        skipped: skipped.map((entry) => entry.id),
        unverified,
      },
      unverifiedPlatforms,
      gaps: [
        ...(opts.only
          ? [
              `Diagnostic selection limited to ${selected.checks.map((check) => check.id).join(", ")}`,
            ]
          : []),
        ...unverifiedPlatforms,
        ...(executionMode === "native" && !opts.nativeSupplement
          ? [
              "Native diagnostics do not provide Docker-equivalent environment coverage.",
            ]
          : []),
        ...(opts.nativeSupplement
          ? [
              "Native supplement requires a matching Docker report for full candidate coverage.",
            ]
          : []),
      ],
      logDir: null,
      commentUrl: null,
    };
    run.start("cleanup", "cleanup-failed");
    if (!failed && !opts.keepWorkspace) {
      rmSync(logDir, { recursive: true, force: true });
      for (const entry of report.results) {
        entry.logPath = null;
        if (entry.firstAttempt) entry.firstAttempt.logPath = null;
      }
    }
    if (failed) {
      const firstFail = allResults.find((entry) => entry.status === "failed");
      const cause = firstFail.firstAttempt ?? firstFail;
      Object.assign(report, run.firstFailure);
      report.failure.interrupted = execution.interrupted;
      report.error += ` ${firstFail.id} (exit ${cause.exitCode ?? "unknown"}).`;
      if (firstFail.firstAttempt) report.failure.retries = 1;
      report.baseRef = baseSha;
      report.results = allResults.map(publicResult);
      process.stderr.write(report.error + "\n");
      for (const attempt of [firstFail.firstAttempt, firstFail]) {
        if (attempt?.tail)
          process.stderr.write(
            `\n--- tail of ${firstFail.id} (${attempt.logPath}) ---\n${attempt.tail}\n`,
          );
      }
    }
    if (failed) cleanupAfterFailure();
    else cleanup();
    const current = spawnSync("git", ["rev-parse", "HEAD", "HEAD^{tree}"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    report.shadow =
      current.status === 0 &&
      current.stdout.trim() === [headSha, treeSha].join("\n")
        ? judgeLocal(run.candidate, execution)
        : unverifiedShadow(run.candidate, "checkout changed or unavailable");
    run.report = report;
    run.start("publish", "setup-failed");
    const markdown = formatMarkdownReport(report);
    if (opts.reportFile) {
      writeFileSync(
        opts.reportFile,
        opts.reportFile.endsWith(".json")
          ? `${JSON.stringify(report, null, 2)}\n`
          : markdown,
      );
    }
    if (!failed && opts.postPr !== null) {
      report.commentUrl = postPrComment({
        repo: opts.repo,
        prNumber: opts.postPr,
        headSha,
        markdown,
      });
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(markdown);
      if (report.commentUrl) {
        process.stdout.write(`Posted PR comment: ${report.commentUrl}\n`);
      }
    }
    if (failed) process.exitCode = 1;
  } finally {
    cleanupAfterFailure();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

function postPrComment({ repo, prNumber, headSha, markdown }) {
  const prJson = execFileSync(
    "gh",
    [
      "pr",
      "view",
      String(prNumber),
      "-R",
      repo,
      "--json",
      "headRefOid,state,url",
    ],
    { encoding: "utf8" },
  );
  const pr = JSON.parse(prJson);
  if (pr.headRefOid !== headSha) {
    throw new Error(
      `Refusing to post to PR #${prNumber}: remote head (${pr.headRefOid}) does not match local HEAD (${headSha}). Push first.`,
    );
  }
  return execFileSync(
    "gh",
    ["pr", "comment", String(prNumber), "-R", repo, "--body-file", "-"],
    { input: markdown, encoding: "utf8" },
  ).trim();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(
      `local-ci error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
