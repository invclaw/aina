import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PROTOCOL = 1;
const ENTRY = "ci-batch.mjs";

const [stateArgument, requested] = process.argv.slice(2);
if (!["tick", "incremental", "full"].includes(requested))
  throw new Error("Expected tick, incremental or full");
const state = resolve(stateArgument);
const root = process.cwd();
mkdirSync(state, { recursive: true });

function head() {
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  git(
    "fetch",
    "--no-tags",
    "origin",
    "+refs/heads/main:refs/remotes/origin/main",
  );
  return git("rev-parse", "refs/remotes/origin/main");
}

function read(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}
function save(path, value) {
  writeFileSync(path + ".tmp", JSON.stringify(value, null, 2) + "\n");
  renameSync(path + ".tmp", path);
}

function recordFailure(sha, started, failure, error) {
  const latest = readdirSync(state)
    .filter((name) => name.endsWith("-" + sha + ".json"))
    .sort()
    .at(-1);
  let record = latest && read(join(state, latest));
  if (
    record?.status !== "failed" ||
    record.error !== error ||
    record.failure?.phase !== failure.phase ||
    record.failure.kind !== failure.kind
  ) {
    record = {
      sha,
      platform: "linux",
      schemaVersion: 2,
      status: "failed",
      started,
      finished: Date.now(),
      record: join(state, started + "-" + sha + ".json"),
      failure,
      error,
    };
    save(record.record, record);
  }
  const summary = {
    at: Date.now(),
    sha,
    failedRecord: record.record,
    failure,
    error,
  };
  save(join(state, "poll.json"), summary);
  console.error(summary);
}

function runCandidate(sha, mode) {
  const started = Date.now();
  const checkout = mkdtempSync(join(tmpdir(), "bb-ci-checkout-"));
  const result = join(state, "entry-result.json");
  try {
    try {
      for (const args of [
        ["clone", "--shared", "--no-checkout", root, "."],
        ["checkout", "--detach", sha],
      ])
        execFileSync("git", args, { cwd: checkout, stdio: "inherit" });
    } catch (error) {
      recordFailure(
        sha,
        started,
        { phase: "clone", kind: "setup-failed" },
        error.message,
      );
      return false;
    }
    let entry = join(checkout, "scripts", ENTRY);
    if (!existsSync(entry)) {
      console.warn(
        `${sha} has no scripts/${ENTRY}; using the root checkout's batch logic`,
      );
      entry = join(import.meta.dirname, ENTRY);
    }
    rmSync(result, { force: true });
    const child = spawnSync(
      process.execPath,
      [entry, JSON.stringify({ protocol: PROTOCOL, state, mode, sha, result })],
      { cwd: checkout, stdio: "inherit" },
    );
    const outcome = read(result);
    if (outcome?.protocol !== PROTOCOL || typeof outcome.ok !== "boolean") {
      recordFailure(
        sha,
        started,
        { phase: "scheduler-entry", kind: "entry-failed" },
        `Batch entry ended without a result (${child.signal ?? child.status}).`,
      );
      return false;
    }
    if (outcome.failure)
      recordFailure(sha, started, outcome.failure, outcome.error);
    return outcome.ok && child.status === 0;
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
}

let mode = requested;
let done = null;
for (let sha = head(); sha !== done; sha = head()) {
  if (!runCandidate(sha, mode)) {
    process.exitCode = 1;
    break;
  }
  done = sha;
  if (mode === "full") mode = "incremental";
}
