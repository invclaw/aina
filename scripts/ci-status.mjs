#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

import { unverifiedShadow } from "./lib/ci-shadow.mjs";

const CAPACITY_PATTERNS = [
  /not acquired by Runner/iu,
  /capacity constraints/iu,
  /longer queue times/iu,
];

const TIMEOUT_PATTERNS = [
  /TestTimeoutError/iu,
  /HookTimeoutError/iu,
  /timed out/iu,
  /exceeded the maximum execution time/iu,
];

export function classifyCheck(check, annotations = []) {
  const status = check.status ?? "unknown";
  const conclusion = check.conclusion ?? null;
  if (status !== "completed") {
    return {
      category: status === "queued" ? "queued" : "in_progress",
      reason: status,
    };
  }
  if (
    conclusion === "success" ||
    conclusion === "skipped" ||
    conclusion === "neutral"
  ) {
    return { category: "passed", reason: conclusion };
  }
  const messages = annotations
    .map((entry) => entry?.message ?? "")
    .filter(Boolean);
  const combined = messages.join("\n");
  if (
    conclusion === "cancelled" &&
    (CAPACITY_PATTERNS.some((pattern) => pattern.test(combined)) ||
      (Array.isArray(check.steps) && check.steps.length === 0))
  ) {
    return {
      category: "runner-capacity",
      reason:
        messages[0] ||
        "Cancelled with 0 executed steps (runner capacity unavailable)",
    };
  }
  if (
    conclusion === "timed_out" ||
    TIMEOUT_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return {
      category: "timeout",
      reason: messages[0] || `Job ${conclusion}`,
    };
  }
  return {
    category: conclusion === "cancelled" ? "cancelled" : "test-failure",
    reason: messages[0] || `Job ${conclusion ?? "failed"}`,
  };
}

export function evaluateShaChecks({
  sha,
  requiredContexts,
  checkRuns,
  annotationsById = new Map(),
  pr,
}) {
  const latestByName = new Map();
  for (const run of checkRuns) {
    const prev = latestByName.get(run.name);
    if (!prev || Number(run.id) > Number(prev.id)) {
      latestByName.set(run.name, run);
    }
  }
  const items = [];
  for (const run of latestByName.values()) {
    const annotations = annotationsById.get(run.id) ?? [];
    const classification = classifyCheck(run, annotations);
    items.push({
      id: run.id,
      name: run.name,
      required: requiredContexts.includes(run.name),
      status: run.status,
      conclusion: run.conclusion,
      category: classification.category,
      reason: classification.reason,
      url: run.html_url ?? run.details_url ?? null,
    });
  }
  const missingRequired = requiredContexts.filter(
    (name) => !latestByName.has(name),
  );
  const pending = items.filter(
    (item) => item.category === "queued" || item.category === "in_progress",
  );
  const runnerCapacity = items.filter(
    (item) => item.category === "runner-capacity",
  );
  const failures = items.filter(
    (item) =>
      item.category === "test-failure" ||
      item.category === "timeout" ||
      item.category === "cancelled",
  );
  const requiredComplete =
    missingRequired.length === 0 &&
    requiredContexts.every((name) => {
      const item = items.find((entry) => entry.name === name);
      return item && item.status === "completed";
    });
  const requiredPassed =
    requiredComplete &&
    requiredContexts.every((name) => {
      const item = items.find((entry) => entry.name === name);
      return item && item.category === "passed";
    });
  const observations = new Map();
  for (const name of requiredContexts) {
    const run = latestByName.get(name);
    observations.set(
      name,
      !run
        ? "missing check"
        : run.head_sha !== sha || (pr && sha !== pr.headRefOid)
          ? "wrong SHA"
          : run.status !== "completed"
            ? run.status
            : run.conclusion !== "success"
              ? run.conclusion
              : "unverified workflow origin and candidate tree",
    );
  }
  const shadow = unverifiedShadow(
    {
      event: pr ? "pull_request" : null,
      baseSha: pr?.baseRefOid ?? null,
      headSha: pr?.headRefOid ?? sha,
      commitSha: sha,
      treeSha: null,
      policyVersion: null,
      required: requiredContexts,
      targets: null,
    },
    requiredContexts.length
      ? "missing trusted candidate evidence"
      : "empty required checks",
    observations,
  );
  return {
    shadow,
    sha,
    requiredContexts,
    missingRequired,
    passedCount: items.filter((item) => item.category === "passed").length,
    totalCount: items.length,
    pending,
    runnerCapacity,
    failures,
    requiredComplete,
    requiredPassed,
    items,
  };
}

function ghJson(args) {
  const output = execFileSync("gh", args, {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(output);
}

function resolveRepo(explicitRepo) {
  if (explicitRepo) return explicitRepo;
  const parsed = ghJson(["repo", "view", "--json", "nameWithOwner"]);
  return parsed.nameWithOwner;
}

function fetchRequiredContexts(repo, branch = "main") {
  try {
    const rules = ghJson(["api", `repos/${repo}/rules/branches/${branch}`]);
    const contexts = [];
    for (const rule of rules) {
      if (rule?.type === "required_status_checks") {
        for (const check of rule.parameters?.required_status_checks ?? []) {
          if (typeof check?.context === "string") contexts.push(check.context);
        }
      }
    }
    return [...new Set(contexts)];
  } catch {
    return [];
  }
}

function fetchSnapshot(repo, sha, requiredContexts, pr) {
  const checkRuns = [];
  for (let page = 1; page <= 5; page++) {
    const response = ghJson([
      "api",
      `repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`,
    ]);
    const batch = response.check_runs ?? [];
    checkRuns.push(...batch);
    if (batch.length < 100) break;
  }
  const annotationsById = new Map();
  for (const run of checkRuns) {
    if (
      run.status === "completed" &&
      run.conclusion &&
      !["success", "skipped", "neutral"].includes(run.conclusion)
    ) {
      try {
        const annotations = ghJson([
          "api",
          `repos/${repo}/check-runs/${run.id}/annotations`,
        ]);
        annotationsById.set(
          run.id,
          Array.isArray(annotations) ? annotations : [],
        );
      } catch {
        annotationsById.set(run.id, []);
      }
    }
  }
  return evaluateShaChecks({
    sha,
    requiredContexts,
    checkRuns,
    annotationsById,
    pr,
  });
}

function formatSummary(snapshot) {
  const lines = [
    `SHA ${snapshot.sha.slice(0, 10)}: ${snapshot.passedCount}/${snapshot.totalCount} passed | pending=${snapshot.pending.length} | failures=${snapshot.failures.length} | runner-capacity=${snapshot.runnerCapacity.length} | missing-required=${snapshot.missingRequired.length}`,
  ];
  lines.push(`Shadow: ${snapshot.shadow.verdict} (${snapshot.shadow.reason})`);
  for (const item of snapshot.shadow.checks)
    lines.push(`  [${item.state}] ${item.id}: ${item.reason}`);
  for (const name of snapshot.missingRequired) {
    lines.push(`  [missing-required] ${name}`);
  }
  for (const item of snapshot.runnerCapacity) {
    lines.push(
      `  [runner-capacity${item.required ? " REQUIRED" : ""}] ${item.name}: ${item.reason}`,
    );
  }
  for (const item of snapshot.failures) {
    lines.push(
      `  [${item.category}${item.required ? " REQUIRED" : ""}] ${item.name}: ${item.reason}`,
    );
  }
  for (const item of snapshot.pending) {
    lines.push(
      `  [${item.category}${item.required ? " REQUIRED" : ""}] ${item.name}`,
    );
  }
  return lines.join("\n");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const { values } = parseArgs({
    options: {
      pr: { type: "string" },
      sha: { type: "string" },
      repo: { type: "string" },
      branch: { type: "string", default: "main" },
      watch: { type: "boolean", default: false },
      interval: { type: "string", default: "20" },
      json: { type: "boolean", default: false },
    },
  });
  const repo = resolveRepo(values.repo);
  let sha = values.sha;
  let branch = values.branch;
  let pr;
  if (values.pr) {
    pr = ghJson([
      "pr",
      "view",
      values.pr,
      "-R",
      repo,
      "--json",
      "headRefOid,baseRefOid,baseRefName,mergeCommit,state",
    ]);
    sha = sha || pr.headRefOid;
    branch = pr.baseRefName || branch;
  }
  if (!sha) {
    console.error("Pass --pr <number> or --sha <commit>");
    process.exitCode = 2;
    return;
  }
  const requiredContexts = fetchRequiredContexts(repo, branch);
  const intervalMs = Math.max(5, Number(values.interval) || 20) * 1000;
  let lastDigest = "";
  while (true) {
    const snapshot = fetchSnapshot(repo, sha, requiredContexts, pr);
    const digest = JSON.stringify({
      passed: snapshot.passedCount,
      total: snapshot.totalCount,
      missing: snapshot.missingRequired,
      pending: snapshot.pending.map((item) => `${item.name}:${item.category}`),
      failures: snapshot.failures.map(
        (item) => `${item.name}:${item.category}`,
      ),
      capacity: snapshot.runnerCapacity.map((item) => item.name),
    });
    if (!values.watch || digest !== lastDigest) {
      if (values.json) {
        process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
      } else {
        process.stdout.write(`${formatSummary(snapshot)}\n`);
      }
      lastDigest = digest;
    }
    const terminal = snapshot.requiredComplete && snapshot.pending.length === 0;
    const capacityBlocked = snapshot.runnerCapacity.length > 0;
    if (!values.watch || terminal || capacityBlocked) {
      if (capacityBlocked) {
        process.exitCode = 3;
      } else if (!snapshot.requiredPassed || snapshot.failures.length > 0) {
        process.exitCode = 1;
      }
      return;
    }
    await sleep(intervalMs);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
