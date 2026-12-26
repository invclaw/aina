import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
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

await test("queue allocations freeze the same budget for nested native execution", async () => {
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
  const inherited = resourceBudget("verification", env.BB_RESOURCE_BUDGET);
  assert.equal(inherited.selected.memoryMaxBytes, 8 * 1024 ** 3);
  assert.equal(inherited.selected.memoryHighBytes, 7 * 1024 ** 3);
  assert.equal(inherited.selected.cpuQuotaPercent, 800);
  assert.equal(inherited.vitestWorkers, 2);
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
