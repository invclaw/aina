import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  symlinkSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test from "node:test";
import {
  budgetFromAllocation,
  buildStepEnv,
  formatDuration,
  frozenEnv,
  formatMarkdownReport,
  parseCliArgs,
  planningTurboLock,
  queueProfile,
} from "./local-ci.mjs";
import { dedupeTestShards, selectCiChecks } from "./lib/ci-checks.mjs";
import { QueueStore, detectQueueCapacity } from "./ci-queue.mjs";

const clock =
  "data:text/javascript," +
  encodeURIComponent(`
  import {existsSync} from "node:fs";
  const now = Date.now;
  let offset = 0;
  Date.now = () => {
    if (existsSync(process.env.BB_CI_QUEUE_DIR + "/held")) offset += 11000;
    return now() + offset;
  };
`);

const fixtureHost =
  "data:text/javascript," +
  encodeURIComponent(`
  import { registerHooks } from "node:module";
  registerHooks({
    load(url, context, nextLoad) {
      if (!url.endsWith("/scripts/resource-profile.mjs"))
        return nextLoad(url, context);
      return {
        format: "module",
        shortCircuit: true,
        source: \`export { selectResources } from "\${url}?real";
export const detectResources = () => ({
  effectiveCpus: 8,
  totalBytes: 34359738368,
  availableBytes: 34359738368,
});\`,
      };
    },
  });
`);

function holdLock(dir) {
  mkdirSync(join(dir, "lock"));
  writeFileSync(
    join(dir, "lock/owner.json"),
    JSON.stringify({ pid: process.pid, at: Date.now() }),
  );
  writeFileSync(join(dir, "held"), "");
}

function cli(args, env = {}, onQueue) {
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      ["--import", clock, "scripts/local-ci.mjs", ...args],
      {
        cwd: process.cwd(),
        env: { ...process.env, TMPDIR: env.BB_CI_QUEUE_DIR, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (chunk.toString().includes("[queue]")) onQueue?.(child);
    });
    child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
  });
}

await test("dedupeTestShards merges multi-shard server and app entries into one local run", () => {
  const deduped = dedupeTestShards([
    { shard: "server-1", filter: "--filter=@bb/server", mobile: false },
    { shard: "server-2", filter: "--filter=@bb/server", mobile: false },
    { shard: "app-1", filter: "--filter=@bb/app", mobile: false },
    { shard: "app-2", filter: "--filter=@bb/app", mobile: false },
    { shard: "packages-build", filter: "--filter=@bb/desktop", mobile: false },
  ]);
  assert.deepEqual(
    deduped.map((entry) => ({
      label: entry.label,
      filterArgs: entry.filterArgs,
      includesDesktop: entry.includesDesktop,
    })),
    [
      {
        label: "server (2 shards)",
        filterArgs: ["--filter=@bb/server"],
        includesDesktop: false,
      },
      {
        label: "app (2 shards)",
        filterArgs: ["--filter=@bb/app"],
        includesDesktop: false,
      },
      {
        label: "packages-build",
        filterArgs: ["--filter=@bb/desktop"],
        includesDesktop: true,
      },
    ],
  );
});

await test("parseCliArgs keeps the existing contract and validates new isolation options", () => {
  const parsed = parseCliArgs([
    "--base",
    "origin/main",
    "--post-pr",
    "103",
    "--dry-run",
    "--only",
    "version-lockstep,repo-rules",
    "--queue-timeout",
    "60000",
  ]);
  assert.equal(parsed.postPr, 103);
  assert.equal(parsed.repo, "invclaw/aina");
  assert.equal(parseCliArgs(["--repo", "example/fork"]).repo, "example/fork");
  assert.equal(parsed.stage, "fast");
  assert.equal(parseCliArgs(["--full"]).stage, "full");
  assert.throws(
    () => parseCliArgs(["--stage", "unknown"]),
    /Unknown CI stage/u,
  );
  for (const stage of ["fast", "incremental", "full"]) {
    const run = parseCliArgs(["--stage", stage, "--post-pr", "103"]);
    assert.equal(run.stage, stage);
    assert.equal(run.full, stage === "full");
  }
  assert.equal(parsed.dryRun, true);
  assert.deepEqual(parsed.only, ["version-lockstep", "repo-rules"]);
  assert.equal(parsed.queueTimeoutMs, 60_000);
  assert.equal(parsed.executionMode, "auto");
  assert.equal(parsed.resume, true);
  assert.throws(() => parseCliArgs(["--post-pr", "abc"]), /positive PR number/);
  assert.throws(
    () => parseCliArgs(["--docker", "--native"]),
    /mutually exclusive/u,
  );
  assert.throws(
    () => parseCliArgs(["--docker", "--native-diagnostics"]),
    /mutually exclusive/u,
  );
  assert.throws(
    () => parseCliArgs(["--queue-timeout", "0"]),
    /positive integer/u,
  );
  assert.equal(parseCliArgs(["--native-diagnostics"]).executionMode, "native");
});

await test("queue allocations freeze the same budget for nested native execution", async (t) => {
  const allocation = {
    cpuQuotaPercent: 800,
    memoryMaxBytes: 8 * 1024 ** 3,
    memoryHighBytes: 7 * 1024 ** 3,
    workers: 2,
    tasksMax: 1024,
    memorySwapMaxBytes: 0,
    reserveBytes: 2 * 1024 ** 3,
  };
  const budget = budgetFromAllocation(allocation, "verification");
  const env = frozenEnv(budget);
  assert.equal(env.BB_RESOURCE_CPU_QUOTA_PERCENT, "800");
  const { resourceBudget } = await import("./resource-runtime.mjs");
  const previous = process.env.VITEST_MAX_WORKERS;
  t.after(() => {
    if (previous === undefined) delete process.env.VITEST_MAX_WORKERS;
    else process.env.VITEST_MAX_WORKERS = previous;
  });
  process.env.VITEST_MAX_WORKERS = env.VITEST_MAX_WORKERS;
  const inherited = resourceBudget("verification", env.BB_RESOURCE_BUDGET);
  assert.equal(inherited.selected.memoryMaxBytes, 8 * 1024 ** 3);
  assert.equal(inherited.selected.memoryHighBytes, 7 * 1024 ** 3);
  assert.equal(inherited.selected.cpuQuotaPercent, 800);
  assert.equal(inherited.vitestWorkers, 2);
  process.env.VITEST_MAX_WORKERS = "1";
  assert.equal(
    resourceBudget("verification", env.BB_RESOURCE_BUDGET).vitestWorkers,
    1,
  );
});

await test("buildStepEnv keeps the pinned node ahead of host-local bins", () => {
  const env = buildStepEnv(
    { HOME: "/home/test", PATH: "/usr/bin" },
    { EXTRA: "1" },
  );
  assert.equal(env.EXTRA, "1");
  assert.equal(env.PATH.split(delimiter)[0], dirname(process.execPath));
});

await test("formatMarkdownReport distinguishes passed, skipped, reused and unverified work", () => {
  const md = formatMarkdownReport({
    ok: false,
    outcome: "failed",
    headSha: "abcdef0123456789abcdef0123456789abcdef01",
    baseRef: "origin/main",
    baseSha: "1234567890abcdef1234567890abcdef12345678",
    dirty: false,
    stage: "fast",
    planReason: "Affected checks for 2 changed paths",
    durationMs: 12_500,
    nodeVersion: "v24.22.1",
    platform: "linux",
    arch: "x64",
    environment: {
      mode: "docker",
      image: {
        id: "sha256:image",
        source: "cache",
        baseDigest: "sha256:base",
      },
    },
    budget: {
      cpuQuotaPercent: 200,
      memoryMaxBytes: 4 * 1024 ** 3,
      turboConcurrency: 2,
      vitestWorkers: 2,
    },
    queue: { profile: "heavy", waitedMs: 500, allocationReason: "admitted" },
    results: [
      { id: "safari", gate: "safari", status: "passed", durationMs: 2200 },
      {
        id: "fork-maintenance",
        gate: "Check fork maintenance",
        status: "passed",
        durationMs: 0,
        reused: true,
        reuseReason: "all bound inputs and outputs match",
        provenance: {
          receipt: "/tmp/receipt.json",
          createdAt: 1,
          originalDurationMs: 60_000,
        },
      },
      {
        id: "bb-box",
        gate: "bb box",
        status: "skipped",
        reason: "no bb-box inputs changed",
        durationMs: 0,
      },
      {
        id: "windows-tests",
        gate: "Windows tests",
        status: "unverified",
        reason: "Windows native tests cannot run on a Linux host",
        durationMs: 0,
      },
    ],
    coverage: {
      passed: ["safari", "fork-maintenance"],
      skipped: ["bb-box"],
      unverified: [
        {
          id: "windows-tests",
          reason: "Windows native tests cannot run on a Linux host",
        },
      ],
    },
    unverifiedPlatforms: [
      "Windows native tests / desktop packaging cannot run on a Linux host",
    ],
  });
  assert.match(md, /Local Equivalent CI \(FAIL\)/);
  assert.match(md, /Execution mode.*docker/u);
  assert.match(md, /Image.*sha256:image/u);
  assert.match(md, /Selection\*\*: fast \/ Affected checks/u);
  assert.match(md, /Reused stages/u);
  assert.match(md, /Unverified Platform Coverage/u);
  assert.match(md, /skipped \(no bb-box inputs changed\)/u);
  assert.match(md, /unverified \(Windows native tests/u);
  assert.match(md, /> AGENT GENERATED\s*$/u);

  const incomplete = formatMarkdownReport({
    ok: true,
    outcome: "passed",
    headSha: "abcdef0123456789abcdef0123456789abcdef01",
    coverage: {
      passed: [],
      skipped: [],
      unverified: [{ id: "test:server", reason: "no xvfb" }],
    },
  });
  assert.match(incomplete, /Local Equivalent CI \(INCOMPLETE\)/u);
});

await test(
  "the CLI previews selected checks, reasons and queue state without acquiring a slot",
  {
    skip: existsSync("node_modules")
      ? false
      : "workspace dependencies are not installed",
  },
  async () => {
    const queueDir = mkdtempSync(join(tmpdir(), "bb-ci-preview-"));
    try {
      const result = await cli(
        [
          "--base",
          "HEAD",
          "--dry-run",
          "--json",
          "--skip-dirty-check",
          "--native-diagnostics",
          "--only",
          "version-lockstep",
        ],
        { BB_CI_QUEUE_DIR: queueDir },
      );
      assert.equal(result.status, 0, result.stderr);
      const payload = JSON.parse(result.stdout);
      assert.equal(payload.dryRun, true);
      assert.equal(payload.stage, "fast");
      assert.doesNotMatch(payload.planReason, /preview/iu);
      assert.equal(payload.executionMode, "native");
      assert.equal(payload.diagnostics, true);
      assert.equal(payload.steps[0].id, "version-lockstep");
      assert.match(payload.steps[0].reason, /required on every change/u);
      assert.equal(payload.queue.enabled, true);
      assert.equal(payload.queue.profile, "light");
      assert.match(payload.queue.reason, /capacity|slot|waiting/u);
      assert.equal(existsSync(join(queueDir, "state.json")), false);
    } finally {
      rmSync(queueDir, { recursive: true, force: true });
    }
  },
);

await test(
  "dry-run surfaces queue state errors instead of embedding an error result",
  {
    skip: existsSync("node_modules")
      ? false
      : "workspace dependencies are not installed",
  },
  async () => {
    const queueDir = mkdtempSync(join(tmpdir(), "bb-ci-preview-error-"));
    try {
      writeFileSync(join(queueDir, "state.json"), "{not-json\n");
      const result = await cli(
        [
          "--base",
          "HEAD",
          "--dry-run",
          "--json",
          "--skip-dirty-check",
          "--native-diagnostics",
          "--only",
          "version-lockstep",
        ],
        { BB_CI_QUEUE_DIR: queueDir },
      );
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Corrupt CI queue state/u);
      assert.equal(
        readFileSync(join(queueDir, "state.json"), "utf8"),
        "{not-json\n",
      );
      assert.equal(result.stdout, "");
    } finally {
      rmSync(queueDir, { recursive: true, force: true });
    }
  },
);

await test(
  "preview lock timeout writes redacted reports and preserves the original error on write failure",
  { skip: !existsSync("node_modules") },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bb-lock-secret-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    holdLock(dir);
    for (const path of [
      join(dir, "failure.json"),
      join(dir, "failure.md"),
      dir,
    ]) {
      const result = await cli(
        [
          "--base",
          "HEAD",
          "--full",
          "--only",
          "version-lockstep",
          "--native-diagnostics",
          "--dry-run",
          "--skip-dirty-check",
          "--json",
          "--report-file",
          path,
        ],
        { BB_CI_QUEUE_DIR: dir },
      );
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /Timed out waiting for the CI queue lock/u);
      if (path === dir) assert.match(result.stderr, /write.*report/iu);
      else {
        const text = readFileSync(path, "utf8");
        assert.ok(!text.includes(dir));
        assert.match(text, /queue-preview/u);
        assert.match(text, /queue-lock-timeout/u);
        if (path.endsWith(".json")) {
          const report = JSON.parse(text);
          assert.equal(report.headSha, report.baseSha);
          assert.match(report.treeSha, /^[a-f0-9]{40}$/u);
          assert.equal(report.environment.mode, "native");
          assert.deepEqual(report.results, []);
        }
      }
      assert.equal(
        JSON.parse(readFileSync(join(dir, "lock/owner.json"))).pid,
        process.pid,
      );
      assert.ok(!existsSync(join(dir, "state.json")));
    }
  },
);

await test(
  "unavailable Docker is a probe failure",
  { skip: !existsSync("node_modules") || process.platform !== "linux" },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "bb-probe-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(
      join(dir, "docker"),
      "#!/bin/sh\necho TOKEN=private >&2\nexit 1\n",
      { mode: 0o755 },
    );
    const path = join(dir, "failure.json");
    const result = await cli(
      [
        "--docker",
        "--skip-dirty-check",
        "--base",
        "HEAD",
        "--report-file",
        path,
      ],
      { PATH: dir + delimiter + process.env.PATH, BB_CI_QUEUE_DIR: dir },
    );
    assert.equal(result.status, 1);
    const text = readFileSync(path, "utf8");
    assert.equal(JSON.parse(text).failure.kind, "docker-probe-failed");
    assert.doesNotMatch(text, /TOKEN|private/u);
  },
);

await test(
  "--no-resume still acquires the queue instead of bypassing it",
  {
    skip: existsSync("node_modules")
      ? false
      : "workspace dependencies are not installed",
  },
  async () => {
    const queueDir = mkdtempSync(join(tmpdir(), "bb-ci-no-resume-"));
    const host = {
      effectiveCpus: 4,
      totalBytes: 8 * 1024 ** 3,
      availableBytes: 6 * 1024 ** 3,
    };
    const store = new QueueStore({
      dir: queueDir,
      capacity: detectQueueCapacity({
        detect: () => host,
        dockerInfo: () => host,
      }),
    });
    const held = store.acquire({
      profile: "heavy",
      exclusive: true,
      label: "held-by-test",
      timeoutMs: 10_000,
      pollMs: 10,
    });
    try {
      const result = await cli(
        [
          "--base",
          "HEAD",
          "--full",
          "--dry-run",
          "--json",
          "--skip-dirty-check",
          "--native-diagnostics",
          "--no-resume",
          "--only",
          "test:packages-other",
          "--queue-timeout",
          "100",
        ],
        { BB_CI_QUEUE_DIR: queueDir },
      );
      assert.equal(result.status, 0, result.stderr);
      for (const kind of [
        "queue-capacity-timeout",
        "interrupted",
        "queue-lock-timeout",
      ]) {
        const path = join(queueDir, kind + ".json");
        const run = await cli(
          [
            "--base",
            "HEAD",
            "--full",
            "--skip-dirty-check",
            "--native-diagnostics",
            "--no-resume",
            "--only",
            "test:packages-other",
            "--queue-timeout",
            kind === "queue-capacity-timeout" ? "100" : "3000",
            "--report-file",
            path,
          ],
          { BB_CI_QUEUE_DIR: queueDir, BB_CI_QUEUE: "1" },
          (child) => {
            if (kind === "queue-lock-timeout") holdLock(queueDir);
            if (kind === "interrupted") child.kill("SIGTERM");
          },
        );
        assert.equal(run.status, kind === "interrupted" ? 143 : 1, run.stderr);
        const text = readFileSync(path, "utf8");
        const report = JSON.parse(text);
        assert.equal(report.failure.kind, kind);
        assert.equal(report.failure.phase, "queue-acquire");
        assert.equal(report.failure.position, 1);
        assert.ok(!text.includes(queueDir));
        assert.doesNotMatch(text, /held-by-test/u);
        assert.deepEqual(report.results, []);
        if (kind === "queue-lock-timeout") {
          assert.equal(
            JSON.parse(readFileSync(join(queueDir, "lock/owner.json"))).pid,
            process.pid,
          );
          rmSync(join(queueDir, "lock"), { recursive: true });
        }
      }
      store.release(held.reservation.token);
      const next = store.acquire({ profile: "heavy", timeoutMs: 100 });
      store.release(next.reservation.token);
    } finally {
      rmSync(queueDir, { recursive: true, force: true });
    }
  },
);

await test("formatDuration rounds long stages without losing seconds", () => {
  assert.equal(formatDuration(500), "500ms");
  assert.equal(formatDuration(1500), "1.5s");
  assert.equal(formatDuration(65_000), "1m05s");
  assert.equal(formatDuration(3_599_600), "1h00m00s");
  assert.equal(formatDuration(3_600_000), "1h00m00s");
});

await test("Docker documentation checks fit the light profile without dropping Safari or lint", () => {
  const selection = { lightweight: true, tests: { include: [] } };
  const checks = (executionMode) =>
    selectCiChecks({
      repoRoot: process.cwd(),
      selection,
      executionMode,
      mode: "local",
      changedFiles: ["docs/ROADMAP.md"],
      baseSha: "base",
      baseRef: "origin/main",
    }).checks;
  const docker = checks("docker");
  for (const id of [
    "safari",
    "lightweight-lint",
    "maintenance-fixtures",
    "repo-rules",
  ])
    assert.ok(
      docker.some((check) => check.id === id),
      id,
    );
  assert.equal(queueProfile(docker, "docker", selection), "light");
  assert.equal(queueProfile(checks("native"), "native", selection), "heavy");
  assert.equal(queueProfile(docker, "docker", {}), "heavy");
  assert.equal(
    queueProfile(
      [...docker, { id: "build", nativeIsolation: true }],
      "docker",
      selection,
    ),
    "heavy",
  );
  assert.equal(
    queueProfile([...docker, { profile: "package" }], "docker", selection),
    "package",
  );
});

for (const stage of ["fast", "incremental", "full", "nightly"]) {
  await test(`${stage} handles failures by cause and prerequisite`, async () => {
    const { executeChecks } = await import("./lib/ci-execute.mjs");
    const { scheduleArgs } = await import("./ci-schedule.mjs");
    const nightly = stage === "nightly";
    const args =
      nightly || stage === "incremental"
        ? scheduleArgs({
            stage: nightly ? "full" : stage,
            base: "base",
            night: nightly ? {} : null,
          })
        : ["--stage", stage];
    const { purpose } = parseCliArgs(["--docker", ...args]);
    const checks = [
      { id: "first", group: "tests" },
      { id: "independent" },
      { id: "consumer", prereqs: ["first"] },
      { id: "downstream", prereqs: ["consumer"] },
      { id: "all-tests", prereqs: ["tests"] },
    ];
    for (const kind of [
      "deterministic",
      "unknown",
      "transient",
      "cancelled",
      "oom",
      "isolation-failed",
      "untrusted",
      "recover",
      "unsafe",
    ]) {
      const calls = [];
      const retryable = ["recover", "transient"].includes(kind);
      const result = await executeChecks({
        checks,
        ctx: {},
        purpose,
        execute: async ({ id }, retry) => {
          calls.push(id);
          if (id !== "first" || (retry && kind === "recover"))
            return { status: "passed", durationMs: 5 };
          return {
            status: "failed",
            exitCode: 1,
            durationMs: retry ? 7 : 3,
            retrySafe: kind !== "unsafe",
            failure: {
              kind: retryable || kind === "unsafe" ? "transient" : kind,
            },
          };
        },
      });
      const expected = ["first"];
      if (retryable) expected.push("first");
      if (kind === "recover")
        expected.push(...checks.slice(1).map((c) => c.id));
      else if (
        nightly &&
        ["deterministic", "unknown", "transient", "unsafe"].includes(kind)
      )
        expected.push("independent");
      assert.deepEqual(calls, expected, kind);
      assert.equal(result.failed, kind !== "recover");
      for (const entry of result.results)
        if (!calls.includes(entry.id)) assert.equal(entry.status, "unverified");
      if (retryable) {
        const entry = result.results[0];
        assert.equal(entry.firstAttempt.failure.kind, "transient");
        assert.equal(entry.firstAttempt.durationMs, 3);
        assert.equal(entry.attemptDurationMs, kind === "recover" ? 5 : 7);
        assert.equal(entry.durationMs, 3 + entry.attemptDurationMs);
      }
    }
  });
}

const fakeDocker = `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
const [verb, ...args] = process.argv.slice(2);
const state = __dirname + "/docker.json";
const load = () => JSON.parse(readFileSync(state, "utf8"));
const after = (list, flag) => list[list.indexOf(flag) + 1];
if (verb === "info") console.log(JSON.stringify({ NCPU: 8, MemTotal: 34359738368 }));
if (verb === "build") writeFileSync(__dirname + "/key", args.find((a) => a.startsWith("bb.ci.build-key=")).split("=")[1]);
if (verb === "image" && !require("node:fs").existsSync(__dirname + "/key")) process.exit(1);
if (verb === "image") console.log(JSON.stringify({ Id: "sha256:" + (process.env.BAD_ID ? "b" : "a").repeat(64), Os: process.env.BAD_PLATFORM || "linux", Architecture: process.arch === "arm64" ? "arm64" : "amd64", Config: { Labels: { "bb.ci.build-key": readFileSync(__dirname + "/key", "utf8") } } }));
if (verb === "create") writeFileSync(state, JSON.stringify(args));
if (verb === "inspect" && args[1] === "{{json .State}}") console.log(JSON.stringify({ Status: "exited", OOMKilled: false, ExitCode: process.env.FAIL_CHECK && !load().at(-1).includes("install") ? 1 : 0 }));
else if (verb === "inspect") {
  const created = load();
  console.log(JSON.stringify({ Config: { User: after(created, "--user"), Env: [] }, HostConfig: { NanoCpus: Number(after(created, "--cpus")) * 1e9, Memory: Number(after(created, "--memory")), MemorySwap: Number(after(created, "--memory-swap")), PidsLimit: Number(after(created, "--pids-limit")), CapDrop: ["ALL"] } }));
}
if (verb === "start") console.log("TOKEN=private-log-line\\nCached:    2 cached, 3 total");
`;

function historyFixture(t, plan = { mcpGateway: true }) {
  const home = mkdtempSync(join(tmpdir(), "bb-history-secret-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, "repo");
  const bin = join(home, ".local/bin");
  const put = (path, contents, mode) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, { mode });
  };
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  put(join(bin, "claude"), "");
  put(join(bin, "docker"), fakeDocker, 0o755);
  put(join(repo, "pnpm-lock.yaml"), readFileSync("pnpm-lock.yaml"));
  put(
    join(repo, "node_modules/.bin/turbo"),
    `#!/bin/sh
if [ "$1" = --version ]; then echo "${planningTurboLock(repo).version}"; else echo '{}'; fi
`,
    0o755,
  );
  put(join(bin, "gh"), "#!/bin/sh\n", 0o755);
  put(join(repo, ".gitignore"), "/.local/\n");
  put(
    join(repo, "scripts/plan-ci.mjs"),
    `console.log(JSON.stringify(${JSON.stringify(plan)}));`,
  );
  put(
    join(repo, "scripts/ci-dependencies-changed.mjs"),
    'console.log("false");',
  );
  for (const file of [
    "scripts/ci-test-shards.json",
    "docker/local-ci/Dockerfile",
    "docker/local-ci/image.json",
  ])
    put(join(repo, file), readFileSync(file));
  git(home, "init", "-q", "-b", "main", repo);
  git(repo, "config", "user.name", "CI");
  git(repo, "config", "user.email", "ci@example.test");
  git(repo, "config", "commit.gpgsign", "false");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "base");
  const worktree = (name) => {
    const path = join(home, name);
    git(repo, "worktree", "add", "-q", "--detach", path);
    return path;
  };
  const script = join(process.cwd(), "scripts/local-ci.mjs");
  const run = (cwd, args = [], { env = {}, onQueue } = {}) =>
    new Promise((done) => {
      const childEnv = {
        ...process.env,
        HOME: home,
        TMPDIR: home,
        PATH: bin + delimiter + process.env.PATH,
        BB_CI_QUEUE: "1",
        BB_CI_QUEUE_DIR: join(home, "queue"),
        BB_CI_CACHE_DIR: join(home, "cache"),
        BB_CI_RECEIPT_DIR: join(home, "receipts"),
        BB_CI_MIN_FREE_BYTES: "1",
        SECRET_TOKEN: "private-env-value",
        ...env,
      };
      if (!("CI" in env)) delete childEnv.CI;
      const child = spawn(
        process.execPath,
        [
          "--import",
          fixtureHost,
          script,
          "--docker",
          "--base",
          "HEAD",
          ...args,
        ],
        { cwd, env: childEnv, stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      child.stdout.resume();
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
        if (chunk.toString().includes("[queue]")) onQueue?.(child);
      });
      child.on("close", (status, signal) => done({ status, signal, stderr }));
    });
  const historyDir = join(repo, ".local/ci-history");
  const records = () =>
    (existsSync(historyDir) ? readdirSync(historyDir) : [])
      .sort()
      .map((name) => {
        const text = readFileSync(join(historyDir, name), "utf8");
        assert.doesNotMatch(text, /private|TOKEN|bb-history-secret/u);
        const record = JSON.parse(text);
        assert.equal(name, record.runId + ".json");
        return record;
      });
  const reportAt = (name) => join(home, name);
  const readReport = (name) => JSON.parse(readFileSync(reportAt(name), "utf8"));
  return {
    home,
    repo,
    git,
    worktree,
    run,
    records,
    historyDir,
    reportAt,
    readReport,
  };
}

const historyTest = { skip: process.platform !== "linux" };

await test(
  "formal runs from two worktrees each keep one summary in the main checkout",
  historyTest,
  async (t) => {
    const f = historyFixture(t, {
      mcpGateway: true,
      skipServerHarness: true,
      tests: {
        include: [
          {
            shard: "server-1",
            filter: "--filter=@bb/server",
            vitestShard: "1/2",
          },
          {
            shard: "server-2",
            filter: "--filter=@bb/server",
            vitestShard: "2/2",
          },
        ],
      },
    });
    const trees = [f.worktree("one"), f.worktree("two")];
    const first = await Promise.all(
      trees.map((tree, index) =>
        f.run(tree, ["--report-file", f.reportAt(index + ".json")]),
      ),
    );
    for (const result of first) assert.equal(result.status, 0, result.stderr);
    assert.equal(f.records().length, 2);
    for (const index of [0, 1]) {
      const report = f.readReport(index + ".json");
      const record = f.records().find((entry) => entry.runId === report.runId);
      assert.equal(report.shadow.candidate.commitSha, report.headSha);
      assert.equal(report.shadow.candidate.treeSha, report.treeSha);
      assert.deepEqual(
        report.shadow.checks
          .filter((item) => item.state === "executed-pass")
          .map((item) => item.id),
        report.results
          .filter((item) => item.status === "passed" && !item.reused)
          .map((item) => item.id),
      );
      assert.equal(record.status, "finished");
      assert.equal(record.result, report.outcome);
      assert.equal(record.headSha, report.headSha);
      assert.equal(record.baseSha, report.baseSha);
      assert.equal(record.mode, "docker");
      assert.equal(record.stage, "fast");
      const server = record.checks.find((check) =>
        check.id.startsWith("test:server"),
      );
      assert.equal(server.status, "passed");
      assert.equal(server.serverTestScope, "regular");
      assert.deepEqual(server.cacheSummary, ["Cached:    2 cached, 3 total"]);
      assert.equal(
        report.results.find((check) => check.id === server.id).serverTestScope,
        server.serverTestScope,
      );
      assert.equal(record.image, "sha256:" + "a".repeat(64));
      assert.equal(record.budget.memoryMaxBytes, report.budget.memoryMaxBytes);
      assert.equal(record.waitedMs, report.queue.waitedMs);
      assert.equal(record.durationMs, report.durationMs);
      assert.deepEqual(
        record.checks.map((entry) => entry.id),
        report.results.map((entry) => entry.id),
      );
    }

    const retry = await f.run(trees[0], [
      "--post-pr",
      "1",
      "--report-file",
      f.reportAt("retry.json"),
    ]);
    assert.equal(retry.status, 1, retry.stderr);
    assert.equal(f.records().length, 3);
    const published = f
      .records()
      .find((entry) => entry.runId === f.readReport("retry.json").runId);
    assert.equal(published.failure.phase, "publish");
    assert.ok(published.checks.some((entry) => entry.reused));

    for (const [args, env] of [
      [["--dry-run"]],
      [["--list-checks"]],
      [["--only", "safari"]],
      [["--no-queue"]],
      [["--skip-dirty-check"]],
      [[], { CI: "true" }],
    ]) {
      const result = await f.run(trees[0], args, { env });
      assert.equal(result.status, 0, result.stderr);
    }
    assert.equal(f.records().length, 3);

    for (const tree of trees)
      f.git(f.repo, "worktree", "remove", "--force", tree);
    assert.equal(f.records().length, 3);
  },
);

await test(
  "failed and interrupted runs never read as passed",
  historyTest,
  async (t) => {
    const f = historyFixture(t);
    const failed = await f.run(f.repo, [], { env: { FAIL_CHECK: "1" } });
    assert.equal(failed.status, 1, failed.stderr);
    const [failure] = f.records();
    assert.equal(failure.result, "failed");
    assert.deepEqual(failure.failure, {
      phase: "execution",
      kind: "unknown",
    });
    assert.ok(failure.checks.some((entry) => entry.status === "failed"));
    rmSync(f.historyDir, { recursive: true });

    const host = {
      effectiveCpus: 8,
      totalBytes: 32 * 1024 ** 3,
      availableBytes: 32 * 1024 ** 3,
    };
    const store = new QueueStore({
      dir: join(f.home, "queue"),
      capacity: detectQueueCapacity({
        detect: () => host,
        dockerInfo: () => host,
      }),
    });
    const held = store.acquire({
      profile: "heavy",
      exclusive: true,
      label: "held-by-test",
      timeoutMs: 10_000,
      pollMs: 10,
    });
    t.after(() => store.release(held.reservation.token));

    await f.run(f.repo, ["--no-resume"], {
      onQueue: (child) => child.kill("SIGKILL"),
    });
    const [killed] = f.records();
    assert.equal(killed.status, "running");
    assert.match(killed.baseSha, /^[a-f0-9]{40}$/u);
    assert.equal(killed.result, undefined);
    assert.equal(killed.finishedAt, undefined);
    rmSync(f.historyDir, { recursive: true });

    const stopped = await f.run(f.repo, ["--no-resume"], {
      onQueue: (child) => child.kill("SIGTERM"),
    });
    assert.equal(stopped.status, 143, stopped.stderr);
    const [interrupted] = f.records();
    assert.equal(interrupted.result, "failed");
    assert.deepEqual(interrupted.failure, {
      phase: "queue-acquire",
      kind: "interrupted",
    });
  },
);

await test(
  "an unwritable history directory warns once and changes nothing else",
  historyTest,
  async (t) => {
    const f = historyFixture(t);
    const observe = async (name, env) => {
      const result = await f.run(
        f.repo,
        ["--no-resume", "--report-file", f.reportAt(name)],
        { env },
      );
      const report = f.readReport(name);
      return {
        warnings: result.stderr.match(/run summary/gu)?.length ?? 0,
        status: result.status,
        outcome: report.outcome,
        keys: Object.keys(report),
        results: report.results.map(({ id, status, reused }) => ({
          id,
          status,
          reused,
        })),
        admitted: report.queue?.allocationReason,
        receipts: readdirSync(join(f.home, "receipts"), {
          recursive: true,
        }).sort(),
        reservations: JSON.parse(
          readFileSync(join(f.home, "queue/state.json"), "utf8"),
        ).reservations,
      };
    };
    for (const env of [{}, { FAIL_CHECK: "1" }]) {
      const writable = await observe("writable.json", env);
      rmSync(f.historyDir, { recursive: true });
      writeFileSync(f.historyDir, "");
      const blocked = await observe("blocked.json", env);
      rmSync(f.historyDir);
      assert.equal(writable.warnings, 0);
      assert.equal(blocked.warnings, 1);
      assert.equal(blocked.status, env.FAIL_CHECK ? 1 : 0);
      assert.deepEqual({ ...blocked, warnings: 0 }, writable);
    }
  },
);

await test(
  "planning rejects a different Turbo binary or lock before Docker preparation",
  historyTest,
  async (t) => {
    const f = historyFixture(t);
    const file = join(f.repo, "node_modules/.bin/turbo");
    const original = readFileSync(file, "utf8");
    writeFileSync(file, "#!/bin/sh\necho 0.0.0\n");
    f.git(f.repo, "commit", "-qam", "wrong binary");
    const wrong = await f.run(f.repo);
    assert.match(wrong.stderr, /Turbo version mismatch/u);
    writeFileSync(file, original);
    const lock = join(f.repo, "pnpm-lock.yaml");
    writeFileSync(lock, "importers:\n  .: {}\n");
    f.git(f.repo, "commit", "-qam", "wrong lock");
    const drift = await f.run(f.repo);
    assert.match(drift.stderr, /Expected one root turbo/u);
    assert.equal(existsSync(join(f.home, ".local/bin/docker.json")), false);
  },
);

await test(
  "clean planning follows an upgraded lock and rejects invalid platform pins before execution",
  historyTest,
  async (t) => {
    const f = historyFixture(t);
    const name = process.arch === "arm64" ? "linux-arm64" : "linux-64";
    const version = "9.8.7";
    const archive = join(f.home, "turbo.tgz");
    const bin = join(f.home, "package/bin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, "turbo"),
      `#!/bin/sh
if [ "$1" = --version ]; then echo ${version}; else echo '{}'; fi
`,
      { mode: 0o755 },
    );
    execFileSync("tar", ["-czf", archive, "-C", f.home, "package"]);
    const digest = createHash("sha512")
      .update(readFileSync(archive))
      .digest("base64");
    const url = `https://registry.npmjs.org/@turbo/${name}/-/${name}-${version}.tgz`;
    writeFileSync(
      join(f.home, ".local/bin/curl"),
      `#!/bin/sh
for arg do
  if [ "$arg" = "${url}" ]; then cat "$HOME/turbo.tgz"; exit; fi
done
exit 1
`,
      { mode: 0o755 },
    );
    rmSync(join(f.repo, "node_modules"), { recursive: true });
    const root = `importers:
  .:
    devDependencies:
      turbo:
        specifier: ^${version}
        version: ${version}
`;
    const entry = `  '@turbo/${name}@${version}':
    resolution: {integrity: sha512-${digest}}
`;
    const preview = async (packages, importers = root) => {
      writeFileSync(
        join(f.repo, "pnpm-lock.yaml"),
        importers + "packages:\n" + packages + "snapshots:\n" + entry,
      );
      return f.run(f.repo, ["--skip-dirty-check", "--dry-run", "--no-queue"]);
    };
    const upgraded = await preview(entry);
    assert.equal(upgraded.status, 0, upgraded.stderr);
    assert.equal(existsSync(join(f.repo, "node_modules")), false);
    for (const invalid of [
      "",
      entry + entry,
      entry.replace(version, "9.8.6"),
      entry.replace(digest, ""),
    ]) {
      const result = await preview(invalid);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, /Expected one SHA-512 integrity/u);
    }
    assert.match(
      (await preview(entry, root + root)).stderr,
      /Expected one root turbo/u,
    );
    writeFileSync(archive, "corrupt");
    assert.match((await preview(entry)).stderr, /archive integrity mismatch/u);
  },
);

await test(
  "Docker blocks wrong platform, cached image digest and locked base before execution",
  historyTest,
  async (t) => {
    const f = historyFixture(t);
    const platform = await f.run(f.repo, [], {
      env: { BAD_PLATFORM: "other" },
    });
    assert.match(platform.stderr, /platform mismatch/u);
    const state = join(f.home, ".local/bin/docker.json");
    assert.equal(existsSync(state), false);
    rmSync(join(f.home, ".local/bin/key"));
    assert.equal((await f.run(f.repo)).status, 0);
    rmSync(state);
    const digest = await f.run(f.repo, ["--no-resume"], {
      env: { BAD_ID: "yes" },
    });
    assert.match(digest.stderr, /digest mismatch/u);
    const lock = join(f.repo, "docker/local-ci/image.json");
    const image = JSON.parse(readFileSync(lock));
    image.baseDigest = "sha256:" + "0".repeat(64);
    writeFileSync(lock, JSON.stringify(image));
    f.git(f.repo, "commit", "-qam", "wrong base");
    const base = await f.run(f.repo, ["--no-resume"]);
    assert.match(base.stderr, /base digest does not match/u);
    assert.equal(existsSync(state), false);
  },
);

await test(
  "clean Linux planning matches the installed workspace across a shallow merge and ordinary changes",
  { skip: process.env.BB_CI_TEST_CLEAN_RUNNER !== "1" },
  async (t) => {
    const home = mkdtempSync(join(tmpdir(), "bb-clean-plan-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const installed = join(home, "installed");
    const clean = join(home, "clean");
    const git = (cwd, ...args) =>
      execFileSync("git", args, {
        cwd,
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    git(home, "clone", "--shared", "--quiet", process.cwd(), installed);
    git(installed, "config", "user.name", "CI");
    git(installed, "config", "user.email", "ci@example.test");
    git(installed, "config", "commit.gpgsign", "false");
    symlinkSync(
      join(process.cwd(), "node_modules"),
      join(installed, "node_modules"),
      "dir",
    );
    const cases = [];
    for (const [label, path] of [
      ["docs", "docs/ROADMAP.md"],
      ["unit", "apps/app/src/bundle-budget.test.ts"],
      ["app", "apps/app/src/components/promptbox/NewThreadPromptBox.tsx"],
      ["CI", "scripts/plan-ci.mjs"],
      ["merge", "README.md"],
    ]) {
      const base = git(installed, "rev-parse", "HEAD");
      appendFileSync(join(installed, path), "\n");
      git(installed, "commit", "-qam", label);
      if (label === "merge") {
        const side = git(installed, "rev-parse", "HEAD");
        git(installed, "reset", "--hard", base);
        git(installed, "merge", "--no-autostash", "--no-ff", "-m", label, side);
      }
      cases.push({ label, base, head: git(installed, "rev-parse", "HEAD") });
    }
    git(home, "clone", "--quiet", "--depth=1", "file://" + installed, clean);
    assert.equal(git(clean, "rev-parse", "--is-shallow-repository"), "true");
    const preview = (cwd, base) => {
      const env = {
        ...process.env,
        HOME: home,
        XDG_STATE_HOME: home,
        BB_CI_CACHE_DIR: join(home, "cache"),
        BB_CI_RECEIPT_DIR: join(home, "receipts"),
      };
      const raw = execFileSync(
        process.execPath,
        [
          join(import.meta.dirname, "local-ci.mjs"),
          "--base",
          base,
          "--stage",
          "fast",
          "--docker",
          "--dry-run",
          "--json",
          "--no-queue",
        ],
        { cwd, env, encoding: "utf8" },
      );
      const {
        headSha,
        baseSha,
        steps,
        planReason,
        selectionNotes,
        unverified,
        unverifiedPlatforms,
      } = JSON.parse(raw);
      assert.equal(baseSha, base);
      return {
        headSha,
        baseSha,
        steps,
        planReason,
        selectionNotes,
        unverified,
        unverifiedPlatforms,
      };
    };
    for (const { label, head, base } of cases.reverse())
      await t.test(label, () => {
        for (const cwd of [installed, clean])
          git(cwd, "checkout", "--detach", "-q", head);
        assert.deepEqual(preview(clean, base), preview(installed, base));
        assert.equal(existsSync(join(clean, "node_modules")), false);
      });
  },
);

await test(
  "--native-supplement keeps native-only selection after queue admission",
  historyTest,
  (t) => {
    const f = historyFixture(t);
    const put = (path, contents) => {
      const target = join(f.repo, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    };
    for (const file of [
      "scripts/resource-profile.test.mjs",
      "scripts/fork-maintenance.test.mjs",
      "scripts/fork-flow.test.mjs",
      "scripts/daily-security.test.mjs",
      "scripts/fork-release/enhanced/launch.test.mjs",
      "scripts/fork-release/windows-desktop.test.mjs",
    ])
      put(file, 'import test from "node:test"; test("ok", () => {});\n');
    put(
      "scripts/ci-path-mappings.json",
      JSON.stringify({
        maintenance: [],
        docs: [],
        repository: [
          "scripts/fork-flow.test.mjs",
          "scripts/fork-maintenance.test.mjs",
          "scripts/resource-profile.test.mjs",
        ],
      }),
    );
    f.git(f.repo, "add", ".");
    f.git(f.repo, "commit", "-qm", "fork maintenance change");
    const env = {
      ...process.env,
      HOME: f.home,
      TMPDIR: f.home,
      BB_CI_QUEUE: "1",
      BB_CI_QUEUE_DIR: join(f.home, "queue"),
      BB_CI_CACHE_DIR: join(f.home, "cache"),
      BB_CI_RECEIPT_DIR: join(f.home, "receipts"),
      BB_CI_MIN_FREE_BYTES: "1",
    };
    delete env.CI;
    const reportPath = f.reportAt("native-supplement.json");
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        fixtureHost,
        join(process.cwd(), "scripts/local-ci.mjs"),
        "--native-supplement",
        "--base",
        "HEAD~1",
        "--stage",
        "fast",
        "--report-file",
        reportPath,
      ],
      { cwd: f.repo, env, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(report.environment.mode, "native");
    assert.equal(report.environment.diagnostics, false);
    assert.equal(report.environment.supplement, true);
    assert.deepEqual(
      report.results.map((entry) => entry.id),
      ["fork-maintenance"],
    );
    assert.equal(report.shadow.verdict, "unverified");
    assert.deepEqual(
      report.shadow.checks.map((entry) => [entry.id, entry.state]),
      [["fork-maintenance", "executed-pass"]],
    );
  },
);
