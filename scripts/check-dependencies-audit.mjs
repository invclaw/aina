#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const SEVERITY_ORDER = {
  info: 0,
  low: 1,
  moderate: 2,
  high: 3,
  critical: 4,
};

export function extractAdvisories(auditJson, auditLevel = "moderate") {
  if (
    !auditJson ||
    typeof auditJson !== "object" ||
    auditJson.error ||
    typeof auditJson.advisories !== "object" ||
    auditJson.advisories === null
  ) {
    const message =
      auditJson?.error?.summary ||
      auditJson?.error?.detail ||
      "Invalid pnpm audit JSON output";
    throw new Error(message);
  }
  const threshold = SEVERITY_ORDER[auditLevel] ?? SEVERITY_ORDER.moderate;
  const entries = new Map();
  for (const advisory of Object.values(auditJson.advisories)) {
    if (!advisory || typeof advisory !== "object") continue;
    const rank = SEVERITY_ORDER[advisory.severity] ?? SEVERITY_ORDER.moderate;
    if (rank < threshold) continue;
    const id = String(advisory.id ?? advisory.github_advisory_id ?? "unknown");
    const moduleName = String(advisory.module_name ?? "unknown");
    const paths = (advisory.findings ?? []).flatMap((f) => f?.paths ?? []);
    const targets = paths.length > 0 ? paths : [""];
    for (const path of targets) {
      const key = `${id}::${moduleName}::${path}`;
      if (!entries.has(key)) {
        entries.set(key, {
          key,
          id,
          severity: advisory.severity,
          moduleName,
          path,
          title: advisory.title ?? "",
          url: advisory.url ?? "",
        });
      }
    }
  }
  return entries;
}

export function diffAdvisories(
  baseAuditJson,
  headAuditJson,
  auditLevel = "moderate",
) {
  const head = extractAdvisories(headAuditJson, auditLevel);
  const base = baseAuditJson
    ? extractAdvisories(baseAuditJson, auditLevel)
    : new Map();
  const added = [...head.values()].filter((entry) => !base.has(entry.key));
  return {
    added,
    preExistingCount: head.size - added.length,
    headCount: head.size,
  };
}

function runPnpmAudit(cwd, auditLevel) {
  const result = spawnSync(
    "pnpm",
    ["audit", "--audit-level", auditLevel, "--json"],
    { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  const raw = (result.stdout || "").trim();
  if (!raw) {
    throw new Error(
      `pnpm audit produced no JSON output (exit ${result.status}): ${(result.stderr || "").trim()}`,
    );
  }
  return JSON.parse(raw);
}

function runBaseAudit(repoRoot, baseSha, auditLevel) {
  const tempDir = mkdtempSync(join(tmpdir(), "bb-audit-base-"));
  try {
    for (const file of ["pnpm-lock.yaml", "package.json"]) {
      const content = execFileSync("git", ["show", `${baseSha}:${file}`], {
        cwd: repoRoot,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
      writeFileSync(join(tempDir, file), content);
    }
    return runPnpmAudit(tempDir, auditLevel);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      base: { type: "string" },
      "audit-level": { type: "string", default: "moderate" },
    },
    strict: true,
    allowPositionals: false,
  });
  const level = values["audit-level"];
  const cwd = process.cwd();
  const headJson = runPnpmAudit(cwd, level);
  const headEntries = extractAdvisories(headJson, level);
  if (headEntries.size === 0) {
    process.stdout.write(`Dependency audit clean (0 ${level}+ advisories).\n`);
    return;
  }
  const baseSha = values.base?.trim() || "";
  const baseLabel = /^[a-f0-9]{11,}$/u.test(baseSha)
    ? baseSha.slice(0, 10)
    : baseSha;
  const baseJson = baseSha ? runBaseAudit(cwd, baseSha, level) : null;
  const { added, preExistingCount } = diffAdvisories(baseJson, headJson, level);
  if (added.length === 0) {
    process.stdout.write(
      `Dependency audit passed: 0 new ${level}+ advisories (${preExistingCount} pre-existing on ${baseLabel}).\n`,
    );
    return;
  }
  process.stderr.write(
    `Dependency audit failed: ${added.length} new ${level}+ advisory path(s)` +
      (preExistingCount > 0
        ? ` (${preExistingCount} pre-existing on ${baseLabel})`
        : "") +
      ":\n",
  );
  for (const entry of added) {
    process.stderr.write(
      `  - [${entry.severity}] ${entry.moduleName} (${entry.id})${entry.path ? ` via ${entry.path}` : ""}: ${entry.title}${entry.url ? ` (${entry.url})` : ""}\n`,
    );
  }
  process.exitCode = 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `check-dependencies-audit error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
