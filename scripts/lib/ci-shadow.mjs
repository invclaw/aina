import { isDeepStrictEqual } from "node:util";
import { executionEvidence } from "./ci-execute.mjs";

const healthCheck = "actions-cache-usage";
const ids = (entries) => entries.map(({ id }) => id);

export function localCandidate(ctx, opts, selected, platformGaps) {
  const diagnostics = [
    ...(opts.only ? ["--only"] : []),
    ...(!opts.queueEnabled ? ["--no-queue"] : []),
    ...(opts.skipDirtyCheck || ctx.dirty ? ["dirty check"] : []),
    ...(ctx.executionMode !== "docker" ? ["native diagnostics"] : []),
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
    ].every((sha) => /^[a-f0-9]{40}$/u.test(sha))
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
  return summarize(candidate, checks, platformGaps);
}
