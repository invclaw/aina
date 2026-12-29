import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

function historyDir(repoRoot) {
  const commonDir = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
  if (basename(commonDir) !== ".git") throw new Error("No main checkout");
  return join(dirname(commonDir), ".local", "ci-history");
}

function reportFields(report) {
  if (!report) return {};
  const { budget } = report;
  return {
    image: report.environment.image?.id ?? null,
    budget: {
      cpuQuotaPercent: budget.cpuQuotaPercent,
      memoryMaxBytes: budget.memoryMaxBytes,
      turboConcurrency: budget.turboConcurrency,
      vitestWorkers: budget.vitestWorkers,
    },
    waitedMs: report.queue?.waitedMs ?? 0,
    durationMs: report.durationMs,
    checks: report.results.map((entry) => ({
      id: entry.id,
      status: entry.status,
      reused: Boolean(entry.reused),
      durationMs: entry.durationMs ?? 0,
      retries: entry.firstAttempt ? 1 : 0,
      ...(entry.serverTestScope
        ? { serverTestScope: entry.serverTestScope }
        : {}),
      ...(entry.cacheSummary?.length
        ? { cacheSummary: entry.cacheSummary }
        : {}),
    })),
    unverified: report.coverage.unverified.map((entry) => entry.id),
    unverifiedPlatforms: report.unverifiedPlatforms,
  };
}

export function openRunHistory(repoRoot, fields) {
  const startedAt = new Date().toISOString();
  const runId = `${startedAt.replace(/[-:.]/gu, "")}-${randomUUID().slice(0, 8)}`;
  const record = {
    schemaVersion: 1,
    runId,
    status: "running",
    startedAt,
    ...fields,
  };
  let warned = false;
  const save = () => {
    try {
      const dir = historyDir(repoRoot);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `${runId}.json`);
      writeFileSync(`${path}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
      renameSync(`${path}.tmp`, path);
    } catch (error) {
      if (!warned)
        process.stderr.write(
          `Could not write the local CI run summary (${error.code ?? "unavailable"}); CI continues.\n`,
        );
      warned = true;
    }
  };
  save();
  return {
    runId,
    update(changes) {
      Object.assign(record, changes);
      save();
    },
    finish(report, failure = report?.failure) {
      this.update({
        status: "finished",
        finishedAt: new Date().toISOString(),
        result: report?.outcome ?? "failed",
        ...reportFields(report),
        ...(failure
          ? { failure: { phase: failure.phase, kind: failure.kind } }
          : {}),
      });
    },
  };
}
