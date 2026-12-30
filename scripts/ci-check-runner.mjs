#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readImageLock, resolveImage } from "./ci-image.mjs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { selectCiChecks } from "./lib/ci-checks.mjs";

function readSelection(value) {
  if (!value) {
    const env = process.env.CI_SELECTION;
    return env ? JSON.parse(env) : null;
  }
  if (value.startsWith("@")) return JSON.parse(readFileSync(value.slice(1)));
  if (value.startsWith("{")) return JSON.parse(value);
  return JSON.parse(readFileSync(value, "utf8"));
}

function emptySelection() {
  return {
    tests: { include: [] },
    "windows-tests": { include: [] },
    queryFunctions: false,
    foundation: false,
    packaging: false,
    windowsPackaging: false,
    packagingMacos: false,
    providers: false,
    mcpGateway: false,
    forks: false,
    buildNeeded: false,
    staticNeeded: false,
    appBuild: false,
    sdkBuild: false,
    renderInvariants: false,
    buildFilters: "",
    staticFilters: "",
    lightweight: false,
    reason: "Runner default selection",
  };
}

function parseChangedFiles(value) {
  if (!value) return [];
  return value
    .split(/[\n,]/u)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function runChecks(checks, { env = process.env } = {}) {
  for (const check of checks) {
    for (const command of check.commands) {
      const mergedEnv = { ...env, ...(command.env ?? {}) };
      const label = [command.command, ...command.args].join(" ");
      process.stderr.write(`[ci-check] ${check.id}: ${label}\n`);
      const result = spawnSync(command.command, command.args, {
        cwd: command.cwd ?? process.cwd(),
        env: mergedEnv,
        stdio: "inherit",
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        process.stderr.write(
          `[ci-check] ${check.id} failed with exit ${result.status ?? "signal"}\n`,
        );
        return result.status ?? 1;
      }
    }
  }
  return 0;
}

function runInImage(root, argv) {
  const image = resolveImage({ repoRoot: root });
  const args = [
    "run",
    "--rm",
    "--init",
    "--user",
    `${process.getuid()}:${process.getgid()}`,
    "--workdir",
    root,
    "--volume",
    `${root}:${root}`,
    "--env",
    "HOME=/tmp",
    "--env",
    "NODE_OPTIONS=--dns-result-order=ipv4first",
  ];
  const git = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: root, encoding: "utf8" },
  ).trim();
  if (git !== join(root, ".git")) args.push("--volume", `${git}:${git}:ro`);
  if (
    argv.includes("render-invariants") ||
    argv.some((arg) => arg.startsWith("bb-box-"))
  ) {
    const cache = join(process.env.HOME, ".cache", "ms-playwright");
    mkdirSync(cache, { recursive: true });
    args.push("--volume", `${cache}:/tmp/.cache/ms-playwright`);
  }
  for (const key of [
    "CI",
    "GITHUB_ACTIONS",
    "GITHUB_WORKSPACE",
    "GITHUB_BASE_REF",
    "GITHUB_SHA",
    "CI_SELECTION",
    "BB_CI_TEST_SHARD",
    "BB_QUERY_PLAN_EXECUTED",
    "BB_TEST_DURATIONS_DIR",
    "TURBO_CACHE_DIR",
    "TURBO_TELEMETRY_DISABLED",
    "VITEST_MAX_WORKERS",
  ]) {
    if (process.env[key] !== undefined) args.push("--env", key);
  }
  if (process.env.RUNNER_TEMP) {
    args.push("--env", "RUNNER_TEMP=/tmp");
    for (const name of ["query-functions", "plugin-fork-evidence"]) {
      const path = join(process.env.RUNNER_TEMP, name);
      mkdirSync(path, { recursive: true });
      args.push("--volume", `${path}:/tmp/${name}`);
    }
  }
  process.stderr.write(`[ci-check] Linux image ${image.id}\n`);
  const result = spawnSync(
    "docker",
    [...args, image.id, "node", "scripts/ci-check-runner.mjs", ...argv],
    { stdio: "inherit" },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function checkRokaRuntime(root) {
  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.RUNNER_ENVIRONMENT !== "self-hosted" ||
    process.platform !== "linux" ||
    process.getuid() === 0
  ) {
    throw new Error(
      "--roka requires a non-root self-hosted Linux Actions runner",
    );
  }
  const { nodeVersion, pnpmVersion } = readImageLock(root);
  const pnpm = execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim();
  if (process.versions.node !== nodeVersion || pnpm !== pnpmVersion) {
    throw new Error(
      `Roka requires Node ${nodeVersion} and pnpm ${pnpmVersion}, got ${process.versions.node} and ${pnpm}`,
    );
  }
  process.stderr.write(
    `[ci-check] Roka Linux, Node ${nodeVersion}, pnpm ${pnpm}\n`,
  );
}

function main() {
  const { values } = parseArgs({
    options: {
      check: { type: "string" },
      container: { type: "boolean", default: false },
      roka: { type: "boolean", default: false },
      job: { type: "string" },
      selection: { type: "string" },
      "changed-files": { type: "string" },
      base: { type: "string" },
      "base-sha": { type: "string" },
      shard: { type: "string" },
      "deps-changed": { type: "boolean", default: false },
      force: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
    },
  });
  const selection = readSelection(values.selection) ?? emptySelection();
  const baseName = values.base ?? process.env.GITHUB_BASE_REF;
  const baseRef = baseName
    ? baseName.startsWith("origin/")
      ? baseName
      : `origin/${baseName}`
    : "origin/main";
  const baseSha = values["base-sha"] ?? process.env.CI_BASE_SHA ?? "";
  const repoRoot = process.env.GITHUB_WORKSPACE
    ? resolve(process.env.GITHUB_WORKSPACE)
    : process.cwd();
  if (values.roka && values.container) {
    throw new Error("Choose either --roka or --container");
  }
  if (values.roka && !values.list) checkRokaRuntime(repoRoot);
  if (values.container && !values.list) {
    process.exitCode = runInImage(
      repoRoot,
      process.argv.slice(2).filter((arg) => arg !== "--container"),
    );
    return;
  }
  const result = selectCiChecks({
    repoRoot,
    selection,
    changedFiles: parseChangedFiles(values["changed-files"]),
    baseRef,
    baseSha,
    depsChanged: values["deps-changed"],
    hasXvfb: true,
    budget: values.roka ? { turboConcurrency: 2, vitestWorkers: 2 } : undefined,
    mode: "actions",
    actionJob: values.job,
    shard: values.shard,
    force: values.force,
  });
  let checks = result.checks;
  if (values.check) {
    const wanted = new Set(values.check.split(",").map((id) => id.trim()));
    checks = checks.filter((check) => wanted.has(check.id));
    if (checks.length !== wanted.size)
      throw new Error(
        `No CI check matched ${[...wanted].filter((id) => !checks.some((check) => check.id === id)).join(", ")}`,
      );
  }
  if (values.list) {
    for (const check of checks) process.stdout.write(`${check.id}\n`);
    return;
  }
  if (checks.length === 0) {
    throw new Error(
      `No CI check matched ${values.check ?? values.job ?? "the requested scope"}`,
    );
  }
  process.exitCode = runChecks(checks);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `ci-check-runner error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
