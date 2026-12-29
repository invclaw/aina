#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const LIST_TIMEOUT_MS = 180_000;
const INTERRUPT_SIGNALS = new Set(["SIGINT", "SIGTERM", "SIGHUP"]);

export function parseResolverArgs(argv) {
  const dashIndex = argv.indexOf("--");
  if (dashIndex === -1 || dashIndex === argv.length - 1) {
    throw new Error(
      "Usage: resolve-vitest-tests.mjs --dir <pkg> --owner <name> --base <sha> [--direct <file>...] -- <command> [args...]",
    );
  }
  const { values } = parseArgs({
    args: argv.slice(0, dashIndex),
    options: {
      dir: { type: "string" },
      owner: { type: "string" },
      base: { type: "string" },
      direct: { type: "string", multiple: true, default: [] },
    },
    strict: true,
    allowPositionals: false,
  });
  if (!values.dir || !values.owner || !values.base) {
    throw new Error("--dir, --owner, and --base are required");
  }
  return {
    dir: values.dir,
    owner: values.owner,
    base: values.base,
    direct: values.direct,
    command: argv[dashIndex + 1],
    commandArgs: argv.slice(dashIndex + 2),
  };
}

function normalizeOwnedFile(pkgDir, filePath, { label, owner }) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    return { ok: false, reason: `invalid ${label} entry` };
  }
  const abs = resolve(pkgDir, filePath);
  const rel = relative(pkgDir, abs).split(sep).join("/");
  if (
    !rel ||
    rel === ".." ||
    rel.startsWith("../") ||
    isAbsolute(rel) ||
    rel.startsWith("-") ||
    rel.split("/").includes("node_modules")
  ) {
    return {
      ok: false,
      reason: `${label} outside package ${owner}: ${filePath}`,
    };
  }
  if (!existsSync(abs)) {
    return { ok: false, reason: `${label} does not exist: ${rel}` };
  }
  return { ok: true, file: rel };
}

function findVitestInvocation(repoRoot, pkgDir) {
  for (const dir of [pkgDir, repoRoot]) {
    const entry = join(dir, "node_modules", "vitest", "vitest.mjs");
    if (existsSync(entry))
      return { cmd: process.execPath, prefixArgs: [entry] };
    const bin = join(dir, "node_modules", ".bin", "vitest");
    if (process.platform !== "win32" && existsSync(bin))
      return { cmd: bin, prefixArgs: [] };
  }
  return {
    cmd: process.platform === "win32" ? "pnpm.exe" : "pnpm",
    prefixArgs: ["exec", "vitest"],
  };
}

export function validateVitestList(
  rawJson,
  { pkgDir, owner, directTests = [] },
) {
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    return {
      ok: false,
      reason: `invalid vitest list JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, reason: "vitest list JSON is not an array" };
  }
  if (parsed.length === 0) {
    return { ok: false, reason: "vitest list returned no related test files" };
  }
  const listed = [];
  for (const entry of parsed) {
    const file =
      entry && typeof entry === "object" && typeof entry.file === "string"
        ? entry.file
        : null;
    if (file === null) {
      return { ok: false, reason: "malformed vitest list entry" };
    }
    const normalized = normalizeOwnedFile(pkgDir, file, {
      label: "listed test",
      owner,
    });
    if (!normalized.ok) return normalized;
    listed.push(normalized.file);
  }
  const direct = [];
  for (const file of directTests) {
    const normalized = normalizeOwnedFile(pkgDir, file, {
      label: "direct test",
      owner,
    });
    if (!normalized.ok) return normalized;
    direct.push(normalized.file);
  }
  const files = [...new Set([...listed, ...direct])].sort();
  if (files.length === 0) {
    return { ok: false, reason: "resolved test file list is empty" };
  }
  return {
    ok: true,
    files,
    listedCount: new Set(listed).size,
    directCount: new Set(direct).size,
  };
}

export function resolveVitestFiles({
  repoRoot = process.cwd(),
  dir,
  owner,
  base,
  direct = [],
  env = process.env,
  spawn = spawnSync,
  timeoutMs = LIST_TIMEOUT_MS,
}) {
  const startedAt = Date.now();
  const pkgDir = resolve(repoRoot, dir);
  const pkgRel = relative(repoRoot, pkgDir).split(sep).join("/");
  if (
    !pkgRel ||
    pkgRel === ".." ||
    pkgRel.startsWith("../") ||
    isAbsolute(pkgRel)
  ) {
    return {
      ok: false,
      interrupted: false,
      signal: null,
      reason: `package directory escapes repository: ${dir}`,
      analysisMs: Date.now() - startedAt,
    };
  }
  const tempDir = mkdtempSync(join(tmpdir(), "bb-vitest-list-"));
  const outFile = join(tempDir, "list.json");
  try {
    const { cmd, prefixArgs } = findVitestInvocation(repoRoot, pkgDir);
    const result = spawn(
      cmd,
      [
        ...prefixArgs,
        "list",
        "--filesOnly",
        "--changed",
        base,
        `--json=${outFile}`,
      ],
      {
        cwd: pkgDir,
        env: { ...env, BB_CI_TEST_SHARD: "" },
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024,
        timeout: timeoutMs,
      },
    );
    const analysisMs = Date.now() - startedAt;
    if (result.signal && INTERRUPT_SIGNALS.has(result.signal)) {
      return {
        ok: false,
        interrupted: true,
        signal: result.signal,
        reason: `vitest list interrupted by ${result.signal}`,
        analysisMs,
      };
    }
    if (result.error) {
      return {
        ok: false,
        interrupted: false,
        signal: null,
        reason: `vitest list failed to run: ${result.error.message}`,
        analysisMs,
      };
    }
    if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || "")
        .trim()
        .slice(0, 300);
      return {
        ok: false,
        interrupted: false,
        signal: null,
        reason: `vitest list exited ${result.status}${detail ? `: ${detail}` : ""}`,
        analysisMs,
      };
    }
    if (!existsSync(outFile)) {
      return {
        ok: false,
        interrupted: false,
        signal: null,
        reason: "vitest list produced no JSON output",
        analysisMs,
      };
    }
    const validated = validateVitestList(readFileSync(outFile, "utf8"), {
      pkgDir,
      owner,
      directTests: direct,
    });
    return { ...validated, interrupted: false, signal: null, analysisMs };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main() {
  const opts = parseResolverArgs(process.argv.slice(2));
  const repoRoot = process.cwd();
  const resolution = resolveVitestFiles({
    repoRoot,
    dir: opts.dir,
    owner: opts.owner,
    base: opts.base,
    direct: opts.direct,
  });
  if (resolution.interrupted) {
    process.stderr.write(
      `[vitest-selection] ${opts.owner}: ${resolution.reason} (analysisMs=${resolution.analysisMs})\n`,
    );
    process.exitCode =
      resolution.signal === "SIGINT"
        ? 130
        : resolution.signal === "SIGTERM"
          ? 143
          : 129;
    return;
  }
  const args = resolution.ok
    ? [...opts.commandArgs, "--", ...resolution.files]
    : opts.commandArgs;
  if (resolution.ok) {
    process.stderr.write(
      `[vitest-selection] ${opts.owner}: resolved ${resolution.files.length} file(s) (listed=${resolution.listedCount}, direct=${resolution.directCount}, analysisMs=${resolution.analysisMs}): ${resolution.files.join(", ")}\n`,
    );
  } else {
    process.stderr.write(
      `[vitest-selection] ${opts.owner}: falling back to whole package (${resolution.reason}, analysisMs=${resolution.analysisMs})\n`,
    );
  }
  const child = spawnSync(opts.command, args, {
    cwd: repoRoot,
    env: { ...process.env, BB_CI_TEST_SHARD: "" },
    stdio: "inherit",
  });
  if (child.error) {
    process.stderr.write(
      `[vitest-selection] ${opts.owner}: failed to launch test command: ${child.error.message}\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (child.signal) {
    process.exitCode =
      child.signal === "SIGINT" ? 130 : child.signal === "SIGTERM" ? 143 : 1;
    return;
  }
  process.exitCode = child.status ?? 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `resolve-vitest-tests error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
