import { computeReceiptInputs, snapshotOutputs } from "../ci-receipts.mjs";

const executions = new WeakMap();
export function executionEvidence(execution) {
  return executions.get(execution);
}

function unsafe(result) {
  return (
    result.signal ||
    result.scopeRefused ||
    [125, 126, 127, 130, 137, 143].includes(result.exitCode) ||
    [
      "cancelled",
      "interrupted",
      "oom",
      "isolation-failed",
      "untrusted",
      "bootstrap-failed",
    ].includes(result.failure?.kind)
  );
}

export async function executeChecks({
  checks,
  candidate,
  ctx,
  imageId = null,
  receipts = null,
  reuse = true,
  purpose = "daily",
  execute,
  onProgress = () => {},
  snapshot = snapshotOutputs,
}) {
  const bound = candidate && structuredClone(candidate);
  const validated = new Map();
  const results = [];
  let failed = false;
  let interrupted = false;
  const blocked = new Set();
  for (const check of checks) {
    const prerequisite = check.prereqs?.find((id) => blocked.has(id));
    if (interrupted || (failed && purpose !== "nightly") || prerequisite) {
      blocked.add(check.id);
      if (check.group) blocked.add(check.group);
      results.push({
        id: check.id,
        title: check.title,
        gate: check.gate,
        status: "unverified",
        reason: prerequisite
          ? `unverified prerequisite: ${prerequisite}`
          : "not run because an earlier check failed",
        durationMs: 0,
        reused: false,
      });
      continue;
    }
    const expected = receipts
      ? computeReceiptInputs({ check, ctx, imageId })
      : null;
    let evaluation = { valid: false, reason: "receipts disabled" };
    if (receipts && reuse && check.resumable) {
      evaluation = receipts.evaluate(check, expected, (receipt) => {
        validated.set(check.id, receipt);
      });
    } else if (check.resumable && ctx.dirty) {
      evaluation = {
        valid: false,
        reason: "dirty checkout cannot be reused as clean evidence",
      };
    } else if (!check.resumable) {
      evaluation = {
        valid: false,
        reason: "not a resumable stage (Turbo-backed or cheap)",
      };
    }
    if (evaluation.valid) {
      if (receipts) receipts.markReused(check.id);
      const receipt = receipts?.read(check.id);
      const result = {
        id: check.id,
        title: check.title,
        gate: check.gate,
        status: "passed",
        durationMs: 0,
        reused: true,
        reuseReason: evaluation.reason,
        provenance: {
          receipt: receipts?.pathFor(check.id),
          createdAt: receipt?.createdAt ?? null,
          originalDurationMs: receipt?.durationMs ?? null,
          imageId: receipt?.imageId ?? null,
          mode: receipt?.mode ?? null,
          ttlMs: receipt?.ttlMs ?? null,
          shadowPolicy: receipt?.shadowPolicy ?? null,
        },
      };
      results.push(result);
      onProgress(result);
      continue;
    }
    onProgress({
      id: check.id,
      title: check.title,
      gate: check.gate,
      status: "running",
      reused: false,
      reuseReason: evaluation.reason,
    });
    let outcome;
    let firstAttempt;
    try {
      outcome = await execute(check, false);
      if (
        outcome.status === "failed" &&
        outcome.failure?.kind === "transient" &&
        outcome.retrySafe !== false &&
        (check.commands?.length ?? 1) === 1 &&
        !unsafe(outcome)
      ) {
        firstAttempt = outcome;
        onProgress({
          id: check.id,
          status: "running",
          reuseReason: "retrying failed check",
        });
        outcome = await execute(check, true);
      }
    } catch (error) {
      outcome = {
        status: "failed",
        failure: { kind: "untrusted" },
        exitCode: 1,
        durationMs: 0,
        tail: error instanceof Error ? error.message : String(error),
      };
    }
    const result = {
      id: check.id,
      title: check.title,
      gate: check.gate,
      status: outcome.status,
      ...(check.serverTestScope
        ? { serverTestScope: check.serverTestScope }
        : {}),
      exitCode: outcome.exitCode ?? null,
      durationMs: (outcome.durationMs ?? 0) + (firstAttempt?.durationMs ?? 0),
      cacheSummary: outcome.cacheSummary ?? [],
      scopeRefused: outcome.scopeRefused ?? false,
      failure: outcome.failure,
      ...(firstAttempt
        ? {
            firstFailure: firstAttempt.tail,
            firstAttempt,
            attemptDurationMs: outcome.durationMs ?? 0,
          }
        : {}),
      reused: false,
      reuseReason: evaluation.reason,
      logPath: outcome.logPath ?? null,
      tail: outcome.tail ?? null,
      outputs: outcome.outputs ?? null,
      peaks: outcome.peaks ?? null,
    };
    if (
      outcome.status === "passed" &&
      receipts &&
      check.resumable &&
      !ctx.dirty
    ) {
      try {
        expected.outputs = check.outputs.length
          ? snapshot(check.outputs, { cwd: ctx.repoRoot })
          : [];
        expected.durationMs = outcome.durationMs ?? 0;
        if (bound && !bound.diagnostics.length)
          expected.shadowPolicy = bound.policyVersion;
        receipts.write(expected);
        result.receiptPath = receipts.pathFor(check.id);
      } catch (error) {
        result.status = "failed";
        result.tail = `Declared output could not be recorded: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    results.push(result);
    onProgress(result);
    if (result.status === "failed") {
      failed = true;
      blocked.add(check.id);
      if (check.group) blocked.add(check.group);
      interrupted = Boolean(unsafe(outcome));
    }
  }
  const execution = { results, failed, interrupted };
  if (
    bound &&
    bound.headSha === ctx.headSha &&
    bound.treeSha === ctx.treeSha &&
    bound.baseSha === ctx.baseSha &&
    bound.commitSha === ctx.headSha &&
    bound.event === "local" &&
    !ctx.dirty &&
    (ctx.executionMode === "docker" ||
      (bound.supplement === true && !bound.diagnostics.length))
  ) {
    executions.set(execution, {
      candidate: bound,
      results: results.map((entry) => ({ ...entry })),
      receipts: validated,
    });
  }
  return execution;
}
