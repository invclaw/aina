#!/usr/bin/env node
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const SCHEMA_VERSION = 1;
const DEFAULT_MUTABLE_RECEIPT_TTL_MS = 24 * 60 * 60_000;

export function defaultReceiptDir(env = process.env) {
  return resolve(
    env.BB_CI_RECEIPT_DIR ?? join(homedir(), ".cache", "bb-ci", "receipts"),
  );
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function hashFile(path) {
  return `sha256:${sha256(readFileSync(path))}`;
}

export function hashDirectory(root) {
  const entries = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) {
        walk(path);
      } else if (name.isFile()) {
        entries.push(path);
      } else if (name.isSymbolicLink()) {
        entries.push(path);
      }
    }
  };
  walk(root);
  entries.sort();
  const hash = createHash("sha256");
  for (const path of entries) {
    hash.update(relative(root, path).replaceAll("\\", "/"));
    hash.update("\0");
    const stat = statSync(path);
    if (stat.isSymbolicLink()) {
      hash.update(readFileSync(path, { encoding: "utf8" }));
    } else {
      hash.update(readFileSync(path));
    }
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

export function snapshotOutputs(paths, { cwd = process.cwd() } = {}) {
  return paths.map((entry) => {
    const path = resolve(cwd, entry);
    if (!existsSync(path))
      throw new Error(`Required output is missing: ${entry}`);
    const stat = statSync(path);
    return {
      path: entry,
      kind: stat.isDirectory() ? "directory" : "file",
      sha256: stat.isDirectory() ? hashDirectory(path) : hashFile(path),
    };
  });
}

function stable(value) {
  return JSON.stringify(value);
}

export function definitionDigest(check) {
  return `sha256:${sha256(
    stable({
      id: check.id,
      gate: check.gate,
      commands: check.commands.map((command) => ({
        command: command.command,
        args: (command.args ?? []).filter(
          (arg) => !String(arg).startsWith("--concurrency="),
        ),
        cwd: command.cwd ?? null,
        env: command.env ?? null,
      })),
      outputs: check.outputs ?? [],
      profile: check.profile,
      dependencyScope: check.dependencyScope,
    }),
  )}`;
}

function receiptConfiguration(check, budget) {
  const commands = check.commands ?? [];
  const turbo = commands.some((command) =>
    [command.command, ...(command.args ?? [])].some((part) =>
      String(part).includes("turbo"),
    ),
  );
  const vitest =
    check.group === "tests" ||
    commands.some(
      (command) =>
        command.env?.VITEST_MAX_WORKERS !== undefined ||
        command.env?.BB_CI_TEST_SHARD !== undefined,
    );
  return {
    turboConcurrency: turbo ? (budget?.turboConcurrency ?? null) : null,
    vitestWorkers: vitest ? (budget?.vitestWorkers ?? null) : null,
  };
}

export function computeReceiptInputs({
  check,
  ctx,
  imageId = null,
  lockfile = null,
  now = Date.now(),
}) {
  const lockfileSha =
    lockfile ??
    (existsSync(join(ctx.repoRoot, "pnpm-lock.yaml"))
      ? hashFile(join(ctx.repoRoot, "pnpm-lock.yaml"))
      : null);
  return {
    schemaVersion: SCHEMA_VERSION,
    checkId: check.id,
    gate: check.gate,
    definitionHash: definitionDigest(check),
    headSha: ctx.headSha,
    treeSha: ctx.treeSha ?? null,
    baseSha: ctx.baseSha,
    lockfileSha,
    imageId,
    mode: ctx.executionMode,
    profile: check.profile,
    effective: receiptConfiguration(check, ctx.budget),
    dirty: Boolean(ctx.dirty),
    ttlMs:
      check.receiptTtlMs ??
      ((check.outputs ?? []).length === 0
        ? DEFAULT_MUTABLE_RECEIPT_TTL_MS
        : null),
    declaredOutputs: [...(check.outputs ?? [])],
    externalInputs: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      ...(typeof check.receiptExternalInputs === "function"
        ? check.receiptExternalInputs(ctx)
        : {}),
    },
    createdAt: now,
    status: "passed",
    durationMs: 0,
    reusedCount: 0,
    outputs: [],
  };
}

function inputsMatch(receipt, expected) {
  const fields = [
    "schemaVersion",
    "checkId",
    "gate",
    "definitionHash",
    "headSha",
    "treeSha",
    "baseSha",
    "lockfileSha",
    "imageId",
    "mode",
    "profile",
    "ttlMs",
  ];
  for (const field of fields) {
    if (receipt[field] !== expected[field]) {
      return `changed ${field}`;
    }
  }
  for (const field of ["turboConcurrency", "vitestWorkers"]) {
    if (receipt.effective?.[field] !== expected.effective?.[field]) {
      return `changed effective ${field}`;
    }
  }
  if (
    stable(receipt.externalInputs ?? null) !==
    stable(expected.externalInputs ?? null)
  ) {
    return "changed external inputs";
  }
  return null;
}

export function evaluateReceipt(
  receipt,
  expected,
  { cwd = process.cwd(), now = Date.now() } = {},
) {
  if (!receipt || typeof receipt !== "object")
    return { valid: false, reason: "missing receipt" };
  if (receipt.status !== "passed")
    return { valid: false, reason: "receipt is not a pass" };
  if (expected.dirty || receipt.dirty)
    return {
      valid: false,
      reason: "dirty checkout cannot be reused as clean evidence",
    };
  if (expected.mode === "docker" && !expected.imageId) {
    return {
      valid: false,
      reason: "Docker image identity is not available for receipt reuse",
    };
  }
  const mismatch = inputsMatch(receipt, expected);
  if (mismatch) return { valid: false, reason: mismatch };
  if (
    Number.isFinite(receipt.ttlMs) &&
    receipt.ttlMs > 0 &&
    now - receipt.createdAt > receipt.ttlMs
  ) {
    return {
      valid: false,
      reason: "receipt expired; mutable external inputs must be revalidated",
    };
  }
  const recorded = new Map(
    (receipt.outputs ?? []).map((output) => [output.path, output]),
  );
  for (const declared of expected.declaredOutputs ?? []) {
    if (!recorded.has(declared)) {
      return {
        valid: false,
        reason: `receipt does not record declared output ${declared}`,
      };
    }
  }
  for (const output of receipt.outputs ?? []) {
    const path = resolve(cwd, output.path);
    if (!existsSync(path))
      return { valid: false, reason: `missing output ${output.path}` };
    try {
      const stat = statSync(path);
      const actual = stat.isDirectory() ? hashDirectory(path) : hashFile(path);
      if (actual !== output.sha256) {
        return { valid: false, reason: `changed output ${output.path}` };
      }
    } catch (error) {
      return {
        valid: false,
        reason: `unreadable output ${output.path}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  return {
    valid: true,
    reason: "all bound inputs and outputs match",
    outputs: receipt.outputs?.length ?? 0,
  };
}

export class ReceiptStore {
  constructor({ dir = defaultReceiptDir(), cwd = process.cwd() } = {}) {
    this.dir = dir;
    this.cwd = cwd;
  }

  pathFor(checkId) {
    return join(this.dir, `${checkId.replace(/[^a-zA-Z0-9._-]+/gu, "_")}.json`);
  }

  read(checkId) {
    const path = this.pathFor(checkId);
    if (!existsSync(path)) return null;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8"));
      return parsed?.schemaVersion === SCHEMA_VERSION ? parsed : null;
    } catch {
      return null;
    }
  }

  evaluate(check, expected, onValid) {
    const receipt = this.read(check.id);
    if (!receipt) return { valid: false, reason: "no receipt" };
    const result = evaluateReceipt(receipt, expected, { cwd: this.cwd });
    if (result.valid) onValid?.(receipt);
    return result;
  }

  write(receipt) {
    mkdirSync(this.dir, { recursive: true });
    const path = this.pathFor(receipt.checkId);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(receipt, null, 2)}\n`);
    renameSync(temp, path);
    return path;
  }

  markReused(checkId, now = Date.now()) {
    const receipt = this.read(checkId);
    if (!receipt) return null;
    receipt.reusedCount = (receipt.reusedCount ?? 0) + 1;
    receipt.lastReusedAt = now;
    return this.write(receipt);
  }

  remove(checkId) {
    rmSync(this.pathFor(checkId), { force: true });
  }

  prune({ maxAgeMs = 30 * 24 * 60 * 60_000, now = Date.now() } = {}) {
    if (!existsSync(this.dir)) return [];
    const removed = [];
    for (const name of readdirSync(this.dir)) {
      if (!name.endsWith(".json")) continue;
      const path = join(this.dir, name);
      if (now - statSync(path).mtimeMs > maxAgeMs) {
        rmSync(path, { force: true });
        removed.push(name);
      }
    }
    return removed;
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      status: { type: "boolean", default: false },
      prune: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });
  const store = new ReceiptStore();
  if (values.prune) {
    const removed = store.prune();
    process.stdout.write(`Removed ${removed.length} expired receipt(s).\n`);
    return;
  }
  const status = existsSync(store.dir)
    ? readdirSync(store.dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => {
          try {
            const receipt = JSON.parse(
              readFileSync(join(store.dir, name), "utf8"),
            );
            return {
              checkId: receipt.checkId,
              headSha: receipt.headSha,
              createdAt: receipt.createdAt,
              durationMs: receipt.durationMs,
              reusedCount: receipt.reusedCount ?? 0,
              status: receipt.status,
            };
          } catch {
            return { path: name, status: "corrupt" };
          }
        })
    : [];
  if (values.json) {
    process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
  } else {
    for (const entry of status) {
      process.stdout.write(
        `${entry.checkId ?? entry.path}: ${entry.status} head=${entry.headSha ?? "unknown"} reused=${entry.reusedCount ?? 0}\n`,
      );
    }
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `ci-receipts error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
