import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { NATIVE_SUPPLEMENT_CHECKS, judgeCandidate } from "./lib/ci-shadow.mjs";

export function nightlySlot(now) {
  const date = new Date(now.getTime() + 6 * 3600000);
  return {
    day: date.toISOString().slice(0, 10),
    force: date.getUTCDay() === 0,
  };
}

function load(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}
function save(path, value) {
  writeFileSync(path + ".tmp", JSON.stringify(value, null, 2) + "\n");
  renameSync(path + ".tmp", path);
}

function completed(record) {
  return (
    record?.status === "passed" &&
    record.platform === "linux" &&
    record.schemaVersion === 2 &&
    ["incremental", "full"].includes(record.stage) &&
    Number.isSafeInteger(record.finished) &&
    record.finished >= record.started &&
    /^[a-f0-9]{40}$/u.test(record.sha) &&
    /^[a-f0-9]{40}$/u.test(record.base)
  );
}
function coveredNight(record, day) {
  return (
    completed(record) && record.stage === "full" && record.night?.day === day
  );
}

export function scheduleArgs({ base, stage, night }) {
  return [
    "--purpose",
    night && !night.manual ? "nightly" : "daily",
    "--base",
    base,
    "--stage",
    stage,
  ];
}

function failureKey(job, inputs) {
  if (
    job.night?.manual ||
    !inputs?.plan ||
    !inputs.image ||
    !inputs.parameters ||
    !inputs.external
  )
    return null;
  return createHash("sha256")
    .update(
      JSON.stringify([
        job.sha,
        job.base,
        job.platform,
        job.stage,
        job.night ?? nightlySlot(new Date(job.started)),
        scheduleArgs(job),
        inputs,
      ]),
    )
    .digest("hex");
}

function previousFailure(state, job) {
  if (!job.failureKey) return null;
  for (const name of readdirSync(state)) {
    if (
      !/^\d+-[a-f0-9]{40}\.json$/u.test(name) ||
      !name.endsWith("-" + job.sha + ".json")
    )
      continue;
    const prior = load(join(state, name));
    if (
      prior?.status === "failed" &&
      prior.schemaVersion === job.schemaVersion &&
      prior.sha === job.sha &&
      prior.base === job.base &&
      prior.platform === job.platform &&
      prior.stage === job.stage &&
      prior.record === join(state, name) &&
      Number.isSafeInteger(prior.finished) &&
      prior.finished >= prior.started &&
      prior.night?.day === job.night?.day &&
      prior.failureKey === job.failureKey &&
      (job.night ||
        prior.failure?.retryExhausted ||
        (prior.failure?.kind === "transient" && prior.failure.retries === 1))
    )
      return prior;
  }
  return null;
}

export function batch({
  state,
  git,
  head,
  verify,
  inputs,
  prepare = (job, dispatch) => dispatch(inputs, verify),
  night = null,
}) {
  mkdirSync(state, { recursive: true });
  const green = join(state, "green.json");
  const nightly = join(state, "nightly.json");
  for (;;) {
    const sha = head();
    const prior = load(green);
    const last = completed(prior) ? prior.sha : null;
    const poll = { at: Date.now(), sha, last };
    save(join(state, "poll.json"), poll);
    let base = sha;
    let stage = "full";
    if (/^[a-f0-9]{40}$/u.test(last)) {
      try {
        if (git("merge-base", last, sha) === last) {
          base = last;
          stage = "incremental";
        }
      } catch {}
    }
    if (night && coveredNight(load(nightly), night.day)) night = null;
    if (night) stage = "full";
    if (stage === "incremental" && base === sha) {
      console.log("Unchanged", sha);
      return;
    }
    const started = Date.now();
    const record = join(state, started + "-" + sha + ".json");
    const job = {
      sha,
      base,
      stage,
      night,
      lastGreen: last,
      platform: "linux",
      schemaVersion: 2,
      started,
      record,
      candidates: git(
        "log",
        "--format=%h %s",
        ...(base === sha ? ["-1", sha] : [base + ".." + sha]),
      ),
    };
    try {
      let executed = false;
      const previous = prepare(job, (current, execute) => {
        job.failureKey = failureKey(job, current);
        const failed = previousFailure(state, job);
        if (failed) return failed;
        save(record, { ...job, status: "running" });
        console.log(job);
        execute(job);
        executed = true;
        return null;
      });
      if (previous) {
        const summary = {
          ...poll,
          failedRecord: previous.record,
          failure: previous.failure,
          error: previous.error,
        };
        save(join(state, "poll.json"), summary);
        console.error(summary);
        return previous;
      }
      if (!executed) throw new Error("Batch verification did not run");
    } catch (error) {
      save(record, {
        ...job,
        status: "failed",
        error: error.failure ? error.message : "Batch verification failed.",
        failure: error.failure ?? { step: "setup", kind: "setup-failed" },
        finished: Date.now(),
      });
      throw error;
    }
    const success = { ...job, status: "passed", finished: Date.now() };
    save(record, success);
    save(green, success);
    if (night && !night.manual) save(nightly, success);
    night = null;
  }
}

const mandatory = [
  "version-lockstep",
  "plugin-sdk-version",
  "safari",
  "source-nul",
  "provider-ratchet",
  "repo-rules",
  "i18n-guardrails",
  "test-process-identity",
  "maintenance-fixtures",
  "branch-ref-owner",
  "ci-parity",
];
const regression = [
  "format",
  "bb-box-static",
  "bb-box-platform",
  "bb-box-machines",
  "bb-box-package",
  "sdk-build",
  "bundle-budget",
  "query-functions",
  "mcp-gateway",
  "test:server (2 shards)",
  "test:app (8 shards)",
  "test:plugins-1",
  "test:plugins-2",
  "test:packages-host",
  "test:packages-build",
  "test:packages-other",
  "build",
  "static",
  "test:integration",
  "render-invariants",
  "plugin-forks",
  "package-smoke",
];
function nativeChecks(plan) {
  const checks = [];
  for (const { id } of plan.unverified) {
    if (NATIVE_SUPPLEMENT_CHECKS[id]) checks.push(NATIVE_SUPPLEMENT_CHECKS[id]);
    else if (
      ![
        "actions-cache-usage",
        "node-compat-smoke",
        "windows-foundation",
        "windows-app-smoke",
        "windows-desktop-smoke",
        "windows-tests",
        "package-smoke-macos",
      ].includes(id)
    )
      throw new Error("Unverified check " + id);
  }
  return checks;
}

function commandFailure(job, mode, step, path, report, cause) {
  const matches =
    report?.schemaVersion === 2 &&
    report.ok === false &&
    report.outcome === "failed" &&
    report.headSha === job.sha &&
    report.baseSha === job.base &&
    report.stage === job.stage &&
    report.environment?.mode === mode &&
    typeof report.error === "string" &&
    (!report.results || Array.isArray(report.results)) &&
    (!report.coverage || Array.isArray(report.coverage.unverified)) &&
    report.error &&
    typeof report.failure?.phase === "string" &&
    typeof report.failure.kind === "string";
  if (
    matches &&
    step === "execute" &&
    mode === "docker" &&
    report.environment.image?.id !== job.imageId
  )
    job.failureKey = null;
  const status = cause?.signal ?? cause?.status ?? "invalid output";
  const message = matches
    ? report.error
    : `Local CI ${mode} ${step} failed (${status}).`;
  const failure = {
    mode,
    step,
    phase: matches ? report.failure.phase : step,
    kind: matches ? report.failure.kind : "command-failed",
    ...(matches
      ? {
          retries: report.failure.retries,
          interrupted: report.failure.interrupted,
          deterministic: report.results?.some(
            (r) => r.failure?.kind === "deterministic",
          ),
          retryExhausted: report.results?.some(
            (r) =>
              r.status === "failed" &&
              r.firstAttempt?.failure?.kind === "transient",
          ),
          unverified: report.coverage?.unverified?.map((gap) => gap.id),
        }
      : {}),
  };
  const diagnostic = matches ? path : path + ".diagnostic.json";
  if (!matches) save(diagnostic, { ...failure, error: message });
  return Object.assign(new Error(message, { cause }), {
    failure: { ...failure, diagnostic: basename(diagnostic) },
  });
}

function validateExecution(plan, report, job, mode) {
  if (
    plan.executionMode !== mode ||
    report.environment?.mode !== mode ||
    report.schemaVersion !== 2 ||
    !["passed", "incomplete"].includes(report.outcome) ||
    report.ok !== true ||
    plan.treeSha !== report.treeSha ||
    !plan.treeSha ||
    plan.dirty !== false ||
    report.dirty !== false ||
    plan.headSha !== job.sha ||
    report.headSha !== job.sha ||
    plan.baseSha !== job.base ||
    report.baseSha !== job.base ||
    plan.stage !== job.stage ||
    report.stage !== job.stage ||
    report.platform !== "linux" ||
    (job.night?.force &&
      (report.forced !== true || report.results.some((r) => r.reused))) ||
    !plan.steps.length ||
    plan.steps.length !== report.results.length ||
    !plan.steps.every(
      ({ id, status }, i) =>
        report.results[i].id === id &&
        (status === "run"
          ? report.results[i].status === "passed"
          : status === "skip" && report.results[i].status === "skipped"),
    ) ||
    report.coverage.unverified.length !== plan.unverified.length ||
    !report.coverage.unverified.every((gap) =>
      plan.unverified.some((check) => check.id === gap.id),
    )
  )
    throw new Error("Incomplete or mismatched Local CI report");
  return new Set(
    report.results.filter((r) => r.status === "passed").map((r) => r.id),
  );
}

export function validateReport(plan, report, job, native) {
  const passed = validateExecution(plan, report, job, "docker");
  for (const id of [...mandatory, ...(job.stage === "full" ? regression : [])])
    if (!passed.has(id)) throw new Error("Missing required check " + id);
  const required = nativeChecks(plan);
  if (job.stage === "full" && !required.includes("fork-maintenance"))
    throw new Error("Missing fork maintenance");
  if (passed.has("package-smoke") && !required.includes("package-smoke"))
    throw new Error("Missing AppImage lifecycle");
  if (required.length) {
    if (
      !native ||
      native.plan.unverified.length ||
      native.plan.treeSha !== plan.treeSha
    )
      throw new Error("Missing native coverage");
    const verified = validateExecution(
      native.plan,
      native.report,
      job,
      "native",
    );
    for (const id of required)
      if (!verified.has(id)) throw new Error("Missing native check " + id);
  }
}

function prepare(job, dispatch) {
  const cwd = mkdtempSync(join(tmpdir(), "bb-ci-checkout-"));
  const env = {
    ...process.env,
    CI: "true",
    ...(job.night?.force ? { TURBO_FORCE: "true" } : {}),
  };
  const run = (bin, args, options = {}) =>
    execFileSync(bin, args, { cwd, env, stdio: "inherit", ...options });
  try {
    run("git", ["clone", "--shared", "--no-checkout", process.cwd(), "."]);
    run("git", ["checkout", "--detach", job.sha]);
    const args = ["scripts/local-ci.mjs", ...scheduleArgs(job)];
    run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
    function previewMode(mode, options) {
      const prefix = job.record + (mode === "docker" ? "" : ".native");
      const preview = prefix + ".preview.json";
      const execution = prefix + ".report.json";
      let plan;
      try {
        plan = JSON.parse(
          run(
            process.execPath,
            [
              ...args,
              ...options,
              "--dry-run",
              "--json",
              "--report-file",
              preview,
            ],
            {
              stdio: "pipe",
              maxBuffer: 16777216,
            },
          ),
        );
        if (!Array.isArray(plan?.steps) || !Array.isArray(plan.unverified))
          throw new Error("Invalid Local CI plan");
      } catch (error) {
        throw commandFailure(
          job,
          mode,
          "preview",
          preview,
          load(preview),
          error,
        );
      }
      function execute() {
        save(prefix + ".plan.json", plan);
        try {
          run(process.execPath, [
            ...args,
            ...options,
            "--report-file",
            execution,
          ]);
        } catch (error) {
          throw commandFailure(
            job,
            mode,
            "execute",
            execution,
            load(execution),
            error,
          );
        }
        const report = load(execution);
        if (!report || report.ok !== true)
          throw commandFailure(job, mode, "execute", execution, report);
        return { plan, report };
      }
      return { plan, execute };
    }
    const docker = previewMode("docker", ["--docker"]);
    const plan = docker.plan;
    job.imageId = plan.image?.id;
    const inputs =
      plan.dirty === false &&
      plan.headSha === job.sha &&
      plan.baseSha === job.base &&
      plan.stage === job.stage &&
      plan.treeSha &&
      plan.steps.length &&
      typeof plan.forced === "boolean" &&
      typeof plan.depsChanged === "boolean" &&
      plan.executionMode === "docker" &&
      plan.budget
        ? {
            plan: [plan.treeSha, plan.steps, plan.unverified],
            image: job.imageId,
            parameters: [plan.budget, plan.forced, plan.queue?.profile],
            external: [
              process.platform,
              process.arch,
              process.version,
              plan.depsChanged,
            ],
          }
        : null;
    return dispatch(inputs, () => {
      let report;
      let firstError;
      try {
        ({ report } = docker.execute());
      } catch (error) {
        if (
          !job.night ||
          job.night.manual ||
          error.failure?.interrupted !== false
        )
          throw error;
        firstError = error;
        report = load(job.record + ".report.json");
      }
      let native;
      try {
        const ids = nativeChecks(plan).filter(
          (id) =>
            !firstError ||
            id === "fork-maintenance" ||
            report?.coverage?.passed?.includes(id),
        );
        if (ids.length)
          native = previewMode(
            "native",
            firstError
              ? ["--native-diagnostics", "--only", ids.join(",")]
              : ["--native-supplement"],
          ).execute();
      } catch (error) {
        throw firstError ?? error;
      }
      if (firstError) {
        const passed = native?.report?.coverage?.passed ?? [];
        firstError.failure.unverified = firstError.failure.unverified?.filter(
          (id) =>
            !passed.includes(
              id === "appimage-lifecycle" ? "package-smoke" : id,
            ),
        );
        throw firstError;
      }
      try {
        validateReport(plan, report, job, native);
      } catch (error) {
        throw Object.assign(error, {
          failure: { step: "validate", kind: "incomplete-coverage" },
        });
      }
      if (report.shadow)
        job.shadow = judgeCandidate(report, native ? [native.report] : []);
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function scheduleStatus(state, now = new Date()) {
  const green = load(join(state, "green.json"));
  const nightly = load(join(state, "nightly.json"));
  const poll = load(join(state, "poll.json"));
  const missing = !poll?.at || now.getTime() - poll.at > 3600000;
  return {
    green,
    nightly,
    poll,
    missing,
    nightlyMissing: !coveredNight(nightly, nightlySlot(now).day),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const state = resolve(process.argv[2]);
  const mode = process.argv[3];
  if (mode === "status") {
    console.log(scheduleStatus(state));
    process.exit(0);
  }
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  const head = () => {
    git(
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    );
    return git("rev-parse", "refs/remotes/origin/main");
  };
  if (!["tick", "incremental", "full"].includes(mode))
    throw new Error("Expected tick, incremental or full");
  const slot = nightlySlot(new Date());
  const prior = batch({
    state,
    git,
    head,
    prepare,
    night:
      mode === "incremental"
        ? null
        : mode === "full"
          ? { ...slot, manual: true, day: "manual-" + Date.now() }
          : slot,
  });
  if (prior) process.exitCode = 1;
}
