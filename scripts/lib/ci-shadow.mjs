import { isDeepStrictEqual } from "node:util";
import { executionEvidence } from "./ci-execute.mjs";

const healthCheck = "actions-cache-usage";
const ids = (entries) => entries.map(({ id }) => id);
const SHA_RE = /^[a-f0-9]{40}$/u;

export const NATIVE_SUPPLEMENT_CHECKS = Object.freeze({
  "fork-maintenance": "fork-maintenance",
  "appimage-lifecycle": "package-smoke",
});

export function localCandidate(ctx, opts, selected, platformGaps) {
  const supplement = Boolean(opts.nativeSupplement);
  const diagnostics = [
    ...(opts.only ? ["--only"] : []),
    ...(!opts.queueEnabled ? ["--no-queue"] : []),
    ...(opts.skipDirtyCheck || ctx.dirty ? ["dirty check"] : []),
    ...(ctx.executionMode !== "docker" && !supplement
      ? ["native diagnostics"]
      : []),
  ];
  return {
    event: "local",
    stage: opts.stage,
    purpose: opts.purpose,
    baseSha: ctx.baseSha,
    headSha: ctx.headSha,
    commitSha: ctx.headSha,
    treeSha: ctx.treeSha,
    policyVersion: "local-v1",
    required: [...ids(selected.checks), ...ids(selected.unverified)],
    gaps: selected.unverified.map(({ id, reason }) => ({ id, reason })),
    exclusions: selected.skipped.map(({ id, reason }) => ({ id, reason })),
    targets: [
      "linux",
      ...(platformGaps.some((reason) => reason.includes("Windows")) ||
      selected.unverified.some(({ id }) => id.startsWith("windows-"))
        ? ["win32"]
        : []),
      ...(platformGaps.some((reason) => reason.includes("macOS"))
        ? ["macos"]
        : []),
    ],
    platformGaps,
    diagnostics,
    ...(supplement ? { supplement: true } : {}),
    forced: process.env.TURBO_FORCE === "true",
  };
}

function summarize(candidate, checks, platformGaps) {
  const tests = checks.filter(
    ({ id, state }) => id !== healthCheck && state !== "not-required-by-policy",
  );
  const warnings = checks.filter(
    ({ id, state }) => id === healthCheck && state !== "executed-pass",
  );
  const failed = tests.some(({ state }) => state === "failed");
  const missing = tests.some(({ state }) => state === "unverified");
  const blocker =
    (!tests.length && "empty required checks") ||
    (failed && "failed checks") ||
    (missing && "missing check evidence") ||
    (platformGaps?.length && "missing platform coverage");
  return {
    candidate,
    verdict: failed ? "failed" : blocker ? "unverified" : "passed",
    reason: blocker || "all required code checks covered",
    checks,
    platformGaps,
    warnings,
  };
}

export function unverifiedShadow(candidate, reason, observations = new Map()) {
  const checks =
    candidate.required == null
      ? null
      : [...new Set(candidate.required)].map((id) => ({
          id,
          state: "unverified",
          reason: observations.get(id) ?? reason,
        }));
  return {
    candidate,
    verdict: "unverified",
    reason,
    checks,
    platformGaps: candidate.platformGaps ?? null,
    warnings: checks?.filter(({ id }) => id === healthCheck) ?? null,
  };
}

export function judgeLocal(candidate, execution) {
  const evidence = executionEvidence(execution);
  if (!evidence || !isDeepStrictEqual(candidate, evidence.candidate))
    return unverifiedShadow(
      candidate,
      "missing live execution or different candidate",
    );
  if (candidate.diagnostics.length)
    return unverifiedShadow(
      candidate,
      "diagnostic: " + candidate.diagnostics.join(", "),
    );
  if (
    ![
      candidate.headSha,
      candidate.commitSha,
      candidate.treeSha,
      candidate.baseSha,
    ].every((sha) => SHA_RE.test(sha))
  )
    return unverifiedShadow(candidate, "missing revision");
  const { results, receipts } = evidence;
  const checks = [...new Set(candidate.required)].map((id) => {
    const matches = results.filter((entry) => entry.id === id);
    const gap = candidate.gaps.find((entry) => entry.id === id);
    const missing = (reason) => ({ id, state: "unverified", reason });
    if (gap) return missing(gap.reason);
    if (matches.length !== 1)
      return missing(matches.length ? "conflicting results" : "missing task");
    const [entry] = matches;
    if (id === healthCheck && entry.status !== "passed")
      return missing("cache usage query unavailable");
    if (entry.status === "failed")
      return {
        id,
        state: "failed",
        reason: entry.failure?.kind ?? "command failed",
      };
    if (entry.status !== "passed")
      return missing(entry.reason || entry.status || "unknown result");
    if (!entry.reused)
      return { id, state: "executed-pass", reason: "local command passed" };
    const receipt = receipts.get(id);
    if (
      candidate.forced ||
      !receipt ||
      receipt.shadowPolicy !== candidate.policyVersion ||
      !Number.isSafeInteger(receipt.createdAt) ||
      receipt.createdAt > Date.now() ||
      (receipt.ttlMs != null && Date.now() - receipt.createdAt > receipt.ttlMs)
    )
      return missing("missing, expired or ineligible receipt");
    return {
      id,
      state: "trusted-reuse",
      reason: entry.reuseReason,
      createdAt: receipt.createdAt,
    };
  });
  for (const { id, reason } of candidate.exclusions) {
    if (!candidate.required.includes(id))
      checks.push({
        id,
        state: reason ? "not-required-by-policy" : "unverified",
        reason: reason || "unexplained skip",
      });
  }
  const platformGaps = [
    ...candidate.platformGaps,
    ...candidate.gaps
      .filter(({ id }) => id !== healthCheck)
      .map(({ reason }) => reason),
  ];
  if (candidate.supplement) {
    const failed = checks.some(({ state }) => state === "failed");
    return {
      candidate,
      verdict: failed ? "failed" : "unverified",
      reason: failed
        ? "failed checks"
        : "native supplement requires matching Docker report",
      checks,
      platformGaps,
      warnings: [],
    };
  }
  return summarize(candidate, checks, platformGaps);
}

function candidateMismatches(dockerReport, candidate, report) {
  const nativeCandidate = report?.shadow?.candidate;
  if (!nativeCandidate || typeof nativeCandidate !== "object")
    return ["missing shadow candidate"];
  const diffs = [];
  if (
    report.baseSha !== candidate.baseSha ||
    nativeCandidate.baseSha !== candidate.baseSha
  )
    diffs.push("baseSha");
  if (
    report.headSha !== candidate.headSha ||
    nativeCandidate.headSha !== candidate.headSha
  )
    diffs.push("headSha");
  if (
    report.treeSha !== candidate.treeSha ||
    nativeCandidate.treeSha !== candidate.treeSha
  )
    diffs.push("treeSha");
  if (nativeCandidate.commitSha !== candidate.commitSha)
    diffs.push("commitSha");
  if (nativeCandidate.policyVersion !== candidate.policyVersion)
    diffs.push("policyVersion");
  if (report.platform !== dockerReport.platform) diffs.push("platform");
  if (
    report.stage !== candidate.stage ||
    nativeCandidate.stage !== candidate.stage
  )
    diffs.push("stage");
  if (nativeCandidate.purpose !== candidate.purpose) diffs.push("purpose");
  return diffs;
}

function evaluateNativeEntry({
  checkId,
  nativeId,
  dockerReport,
  candidate,
  report,
  now,
}) {
  if (!report || typeof report !== "object" || report.schemaVersion !== 2)
    return { valid: false, reason: `invalid native report for ${checkId}` };
  if (report.environment?.mode !== "native")
    return {
      valid: false,
      reason: `report for ${checkId} is not a native run`,
    };
  const nativeCandidate = report.shadow?.candidate;
  const diagReasons = [
    ...(report.environment?.diagnostics === true ? ["native diagnostics"] : []),
    ...(report.dirty ? ["dirty checkout"] : []),
    ...(nativeCandidate?.diagnostics ?? []),
  ];
  if (diagReasons.length) {
    return {
      valid: false,
      reason: `native report for ${checkId} is diagnostic-only (${[...new Set(diagReasons)].join(", ")})`,
    };
  }
  const mismatches = candidateMismatches(dockerReport, candidate, report);
  if (mismatches.length) {
    return {
      valid: false,
      reason: `native report for ${checkId} does not match candidate (${mismatches.join(", ")})`,
    };
  }
  const results = Array.isArray(report.results) ? report.results : [];
  const matches = results.filter((entry) => entry.id === nativeId);
  if (matches.length !== 1) {
    const gap = report.coverage?.unverified?.find(
      (entry) => entry.id === nativeId,
    );
    return {
      valid: false,
      reason:
        matches.length > 1
          ? `conflicting native results for ${checkId}`
          : gap?.reason || `missing native result for ${checkId}`,
    };
  }
  const [entry] = matches;
  const nativeShadowCheck = report.shadow?.checks?.find(
    (item) => item.id === nativeId,
  );
  if (entry.status === "failed") {
    return {
      valid: true,
      check: {
        id: checkId,
        state: "failed",
        reason: entry.failure?.kind ?? entry.reason ?? "native command failed",
        source: "native",
      },
    };
  }
  if (entry.status !== "passed") {
    return {
      valid: true,
      check: {
        id: checkId,
        state: "unverified",
        reason: entry.reason || `native result ${entry.status || "unknown"}`,
        source: "native",
      },
    };
  }
  if (!entry.reused) {
    if (nativeShadowCheck?.state !== "executed-pass") {
      return {
        valid: false,
        reason: `native report for ${checkId} lacks executed-pass shadow evidence`,
      };
    }
    return {
      valid: true,
      check: {
        id: checkId,
        state: "executed-pass",
        reason: "native supplement passed",
        source: "native",
      },
    };
  }
  if (
    candidate.forced ||
    dockerReport.forced ||
    report.forced ||
    nativeCandidate?.forced
  ) {
    return {
      valid: false,
      reason: `cold-forced run cannot reuse native receipt for ${checkId}`,
    };
  }
  if (nativeShadowCheck?.state !== "trusted-reuse") {
    return {
      valid: false,
      reason: `native receipt for ${checkId} is not trusted-reuse`,
    };
  }
  const provenance = entry.provenance;
  if (
    !provenance ||
    provenance.mode !== "native" ||
    provenance.shadowPolicy !== candidate.policyVersion ||
    !Number.isSafeInteger(provenance.createdAt) ||
    provenance.createdAt > now ||
    !(
      provenance.ttlMs === null ||
      (Number.isSafeInteger(provenance.ttlMs) && provenance.ttlMs > 0)
    )
  ) {
    return {
      valid: false,
      reason: `native receipt for ${checkId} is missing or ineligible`,
    };
  }
  if (
    provenance.ttlMs !== null &&
    now - provenance.createdAt > provenance.ttlMs
  ) {
    return {
      valid: false,
      reason: `native receipt for ${checkId} expired`,
    };
  }
  return {
    valid: true,
    check: {
      id: checkId,
      state: "trusted-reuse",
      reason: entry.reuseReason || "all bound inputs and outputs match",
      createdAt: provenance.createdAt,
      source: "native",
    },
  };
}

function resolveNativeCheck(
  checkId,
  nativeId,
  dockerReport,
  candidate,
  reports,
  now,
) {
  const relevant = reports.filter(
    (report) =>
      report &&
      typeof report === "object" &&
      ((Array.isArray(report.results) &&
        report.results.some((entry) => entry.id === nativeId)) ||
        (Array.isArray(report.coverage?.unverified) &&
          report.coverage.unverified.some((entry) => entry.id === nativeId))),
  );
  if (!relevant.length) {
    return {
      id: checkId,
      state: "unverified",
      reason: `missing native supplement report for ${checkId}`,
    };
  }
  const validChecks = [];
  const reasons = [];
  for (const report of relevant) {
    const outcome = evaluateNativeEntry({
      checkId,
      nativeId,
      dockerReport,
      candidate,
      report,
      now,
    });
    if (outcome.valid) validChecks.push(outcome.check);
    else reasons.push(outcome.reason);
  }
  const failed = validChecks.find((item) => item.state === "failed");
  if (failed) return failed;
  const executed = validChecks.find((item) => item.state === "executed-pass");
  if (executed) return executed;
  const reused = validChecks.find((item) => item.state === "trusted-reuse");
  if (reused) return reused;
  if (validChecks.length) return validChecks[0];
  return {
    id: checkId,
    state: "unverified",
    reason:
      reasons.join("; ") || `missing native supplement report for ${checkId}`,
  };
}

export function judgeCandidate(
  dockerReport,
  nativeReports = [],
  { now = Date.now() } = {},
) {
  const candidate = dockerReport?.shadow?.candidate;
  if (
    !dockerReport ||
    dockerReport.schemaVersion !== 2 ||
    !candidate ||
    !Array.isArray(dockerReport.shadow?.checks) ||
    dockerReport.environment?.mode !== "docker" ||
    dockerReport.environment?.diagnostics === true ||
    dockerReport.dirty
  ) {
    return unverifiedShadow(
      candidate ?? { required: null },
      "missing or invalid Docker report",
    );
  }
  if (candidate.diagnostics?.length) {
    return unverifiedShadow(
      candidate,
      "diagnostic: " + candidate.diagnostics.join(", "),
    );
  }
  if (
    ![
      candidate.headSha,
      candidate.commitSha,
      candidate.treeSha,
      candidate.baseSha,
    ].every((sha) => SHA_RE.test(sha)) ||
    !candidate.policyVersion ||
    dockerReport.baseSha !== candidate.baseSha ||
    dockerReport.headSha !== candidate.headSha ||
    dockerReport.treeSha !== candidate.treeSha ||
    dockerReport.stage !== candidate.stage ||
    !dockerReport.platform ||
    !candidate.targets?.includes(dockerReport.platform)
  ) {
    return unverifiedShadow(candidate, "missing or mismatched Docker revision");
  }
  const reports = Array.isArray(nativeReports)
    ? nativeReports.filter(Boolean)
    : nativeReports
      ? [nativeReports]
      : [];
  const gapIds = new Set((candidate.gaps ?? []).map(({ id }) => id));
  const combinedChecks = dockerReport.shadow.checks.map((check) => {
    if (check.id === healthCheck || check.state !== "unverified") return check;
    const nativeId = NATIVE_SUPPLEMENT_CHECKS[check.id];
    if (!nativeId || !gapIds.has(check.id)) return check;
    return resolveNativeCheck(
      check.id,
      nativeId,
      dockerReport,
      candidate,
      reports,
      now,
    );
  });
  const resolvedIds = new Set(
    combinedChecks
      .filter(
        ({ state }) => state === "executed-pass" || state === "trusted-reuse",
      )
      .map(({ id }) => id),
  );
  const platformGaps = [
    ...(candidate.platformGaps ?? []),
    ...(candidate.gaps ?? [])
      .filter(({ id }) => id !== healthCheck && !resolvedIds.has(id))
      .map(({ reason }) => reason),
  ];
  return summarize(candidate, combinedChecks, platformGaps);
}
