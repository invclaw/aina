import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  QueueError,
  QueueStore,
  adjustCapacityForReservations,
  defaultQueueDir,
  detectQueueCapacity,
  evaluateWaiters,
  planAllocation,
  reconcileState,
} from "./ci-queue.mjs";

const GiB = 1024 ** 3;

await test("agent and login shells share reservations unless an explicit queue is selected", () => {
  assert.equal(
    defaultQueueDir({}),
    defaultQueueDir({ XDG_RUNTIME_DIR: "/run/user/1001" }),
  );
  assert.equal(
    defaultQueueDir({ BB_CI_QUEUE_DIR: "/tmp/example-ci" }),
    "/tmp/example-ci",
  );
});

function capacity({
  cpus = 32,
  total = 64 * GiB,
  available = 42 * GiB,
  heavySlots = 2,
} = {}) {
  const reserveBytes = Math.min(2 * GiB, total / 8);
  return {
    effectiveCpus: cpus,
    cpuBudgetPercent: Math.floor(cpus * 100),
    memoryBudgetBytes: Math.min(available, 128 * GiB) - reserveBytes,
    reserveBytes,
    heavySlots,
    detected: {
      effectiveCpus: cpus,
      totalBytes: total,
      availableBytes: available,
    },
  };
}

function reservation(overrides = {}) {
  return {
    token: "active",
    pid: 1,
    startTime: "1",
    profile: "heavy",
    cpuQuotaPercent: 800,
    memoryMaxBytes: 8 * GiB,
    ...overrides,
  };
}

await test("a small host allocates one heavy slot within effective capacity", () => {
  const small = capacity({
    cpus: 2,
    total: 4 * GiB,
    available: 2 * GiB,
    heavySlots: 1,
  });
  const allocation = planAllocation({
    profile: "heavy",
    capacity: small,
    reservations: [],
  });
  assert.equal(allocation.admitted, true);
  assert.ok(allocation.allocation.cpuQuotaPercent <= 200);
  assert.ok(allocation.allocation.memoryMaxBytes <= 1.6 * GiB);
  assert.ok(
    allocation.allocation.memoryHighBytes <
      allocation.allocation.memoryMaxBytes,
  );
});

await test("a capable host admits a second heavy job only when both shares fit the aggregate budget", () => {
  const large = capacity();
  const first = planAllocation({
    profile: "heavy",
    capacity: large,
    reservations: [],
  });
  assert.equal(first.admitted, true);
  const second = planAllocation({
    profile: "heavy",
    capacity: large,
    reservations: [reservation(first.allocation)],
  });
  assert.equal(second.admitted, true);
  assert.ok(
    first.allocation.memoryMaxBytes + second.allocation.memoryMaxBytes <=
      large.memoryBudgetBytes,
  );
  const third = planAllocation({
    profile: "heavy",
    capacity: large,
    reservations: [
      reservation(first.allocation),
      reservation({ ...second.allocation, token: "second" }),
    ],
  });
  assert.equal(third.admitted, false);
  assert.match(third.reason, /heavy slot/u);
});

await test("two near-simultaneous jobs cannot count idle reserved RAM as extra capacity", () => {
  const host = capacity({ cpus: 32, total: 64 * GiB, available: 26 * GiB });
  const first = planAllocation({
    profile: "heavy",
    capacity: host,
    reservations: [],
  });
  const active = reservation({
    ...first.allocation,
    admissionBudgetBytes: host.memoryBudgetBytes,
  });
  for (const consumed of [0, 4 * GiB, active.memoryMaxBytes]) {
    const adjusted = adjustCapacityForReservations(
      {
        ...host,
        autoSlots: true,
        memoryBudgetBytes: host.memoryBudgetBytes - consumed,
      },
      [active],
    );
    assert.equal(adjusted.memoryBudgetBytes, host.memoryBudgetBytes);
    const next = planAllocation({
      profile: "heavy",
      capacity: adjusted,
      reservations: [active],
    });
    assert.ok(next.admitted);
    assert.ok(
      next.allocation.memoryMaxBytes + active.memoryMaxBytes <=
        host.memoryBudgetBytes,
    );
  }
});

await test("the fixed native scope is exclusive and blocks both heavy and light work", () => {
  const large = capacity();
  const exclusive = planAllocation({
    profile: "heavy",
    capacity: large,
    reservations: [],
    exclusive: true,
  });
  assert.equal(exclusive.admitted, true);
  assert.equal(exclusive.allocation.exclusive, true);
  assert.ok(exclusive.allocation.memoryMaxBytes > 4 * GiB);
  const activeExclusive = reservation({
    ...exclusive.allocation,
    token: "native",
  });
  for (const profile of ["heavy", "light"]) {
    const blocked = planAllocation({
      profile,
      capacity: large,
      reservations: [activeExclusive],
    });
    assert.equal(blocked.admitted, false);
    assert.match(blocked.reason, /exclusive native/u);
  }
  const normal = reservation();
  const native = planAllocation({
    profile: "heavy",
    capacity: large,
    reservations: [normal],
    exclusive: true,
  });
  assert.equal(native.admitted, false);
  assert.match(native.reason, /fixed scope/u);
});

await test("package scopes are serialized and block other heavy work", () => {
  const large = capacity();
  const active = reservation({ profile: "heavy" });
  const packagePlan = planAllocation({
    profile: "package",
    capacity: large,
    reservations: [active],
  });
  assert.equal(packagePlan.admitted, false);
  assert.match(packagePlan.reason, /package/u);
  const light = planAllocation({
    profile: "light",
    capacity: large,
    reservations: [reservation({ profile: "package" })],
  });
  assert.equal(light.admitted, true);
  assert.equal(light.allocation.cpuQuotaPercent, 100);
  assert.equal(light.allocation.memoryMaxBytes, GiB);
  const withLight = planAllocation({
    profile: "package",
    capacity: large,
    reservations: [reservation({ ...light.allocation, profile: "light" })],
  });
  assert.equal(withLight.admitted, true);
  for (const profile of ["heavy", "package"]) {
    assert.equal(
      planAllocation({
        profile,
        capacity: large,
        reservations: [reservation({ profile: "package" })],
      }).admitted,
      false,
    );
  }
  const alone = planAllocation({
    profile: "package",
    capacity: large,
    reservations: [],
  });
  assert.equal(alone.admitted, true);
});

await test("an older waiter that fits is not bypassed; a waiter that cannot fit is bypassed at most twice", () => {
  const large = capacity({ cpus: 8, heavySlots: 1 });
  const now = Date.now();
  const older = {
    token: "older",
    pid: 1,
    startTime: "1",
    profile: "light",
    createdAt: now - 1000,
    bypasses: 0,
  };
  const callerLight = {
    token: "caller",
    pid: 2,
    startTime: "2",
    profile: "light",
    createdAt: now,
    bypasses: 0,
  };
  const waiting = evaluateWaiters({
    state: { reservations: [], waiters: [older, callerLight] },
    capacity: large,
    profile: "light",
    token: "caller",
  });
  assert.equal(waiting.admitted, false);
  assert.match(waiting.reason, /older request/u);

  const bigOlder = {
    ...older,
    profile: "heavy",
    bypasses: 0,
  };
  const tinyCapacity = capacity({ cpus: 8, heavySlots: 1 });
  tinyCapacity.memoryBudgetBytes = 3 * GiB;
  tinyCapacity.detected.availableBytes = 4 * GiB;
  tinyCapacity.detected.totalBytes = 8 * GiB;
  const bypass = evaluateWaiters({
    state: {
      reservations: [
        reservation({ memoryMaxBytes: 1.5 * GiB, cpuQuotaPercent: 100 }),
      ],
      waiters: [bigOlder, callerLight],
    },
    capacity: tinyCapacity,
    profile: "light",
    token: "caller",
  });
  assert.equal(bypass.admitted, true);
  assert.equal(bypass.waiterIncrements.get("older"), 1);

  const reserved = evaluateWaiters({
    state: {
      reservations: [
        reservation({ memoryMaxBytes: 1.5 * GiB, cpuQuotaPercent: 100 }),
      ],
      waiters: [{ ...bigOlder, bypasses: 2 }, callerLight],
    },
    capacity: tinyCapacity,
    profile: "light",
    token: "caller",
  });
  assert.equal(reserved.admitted, false);
  assert.match(reserved.reason, /reserving the next slot|older/u);
});

await test("active allocations are added back before admission instead of subtracting resident usage twice", () => {
  const base = capacity({
    cpus: 8,
    total: 16 * GiB,
    available: 6 * GiB,
    heavySlots: 1,
  });
  const active = reservation({ memoryMaxBytes: 4 * GiB, cpuQuotaPercent: 400 });
  const adjusted = adjustCapacityForReservations(base, [active]);
  assert.equal(adjusted.memoryBudgetBytes, base.memoryBudgetBytes + 4 * GiB);
  assert.ok(adjusted.memoryBudgetBytes <= 16 * GiB - base.reserveBytes);
  const allocation = planAllocation({
    profile: "light",
    capacity: adjusted,
    reservations: [active],
  });
  assert.equal(allocation.admitted, true);
});

await test("stale owners are recovered but surviving containers keep their capacity", () => {
  const state = {
    version: 1,
    waiters: [],
    reservations: [
      reservation({ token: "dead", pid: 11, startTime: "a" }),
      reservation({
        token: "orphan",
        pid: 12,
        startTime: "b",
        containerName: "running",
      }),
    ],
  };
  const result = reconcileState({
    state,
    now: 100,
    isAlive: (pid) => pid === 13,
    containerRunning: (name) => name === "running",
  });
  assert.deepEqual(
    result.state.reservations.map((entry) => [
      entry.token,
      entry.orphaned ?? false,
    ]),
    [["orphan", true]],
  );
  assert.deepEqual(
    result.recovered.map((entry) => entry.token),
    ["dead"],
  );
});

await test("an unknown Docker state keeps the capacity held instead of overselling", () => {
  const state = {
    version: 1,
    waiters: [],
    reservations: [
      reservation({
        token: "unknown",
        pid: 21,
        startTime: "x",
        containerName: "unknown",
      }),
    ],
  };
  const result = reconcileState({
    state,
    now: 100,
    isAlive: () => false,
    containerRunning: () => null,
  });
  assert.equal(result.recovered.length, 0);
  assert.equal(result.state.reservations.length, 1);
  assert.equal(result.state.reservations[0].orphaned, true);
  assert.match(result.state.reservations[0].orphanedReason, /unknown/u);
});

await test("a read-only status preview does not persist crash recovery", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-queue-preview-"));
  try {
    const state = {
      version: 1,
      waiters: [],
      reservations: [
        reservation({ token: "dead", pid: 31, startTime: "dead" }),
      ],
    };
    writeFileSync(join(dir, "state.json"), JSON.stringify(state));
    const store = new QueueStore({
      dir,
      capacity: capacity({ heavySlots: 1 }),
      isAlive: () => false,
      containerRunning: () => false,
    });
    const preview = store.status({ writeRecovered: false });
    assert.equal(preview.recovered.length, 1);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "state.json"), "utf8")),
      state,
    );
    const persisted = store.status();
    assert.equal(persisted.recovered.length, 1);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).reservations,
      [],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("Docker admission observes an older native job even without a queue entry", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-legacy-"));
  let busy = true;
  try {
    const store = new QueueStore({
      dir,
      capacity: capacity(),
      scopeBusy: () => busy,
    });
    const reasons = [];
    const { reservation } = store.acquire({
      profile: "heavy",
      pollMs: 1,
      timeoutMs: 1000,
      onWait: ({ reason }) => {
        reasons.push(reason);
        busy = false;
      },
    });
    assert.match(reasons[0], /bb-local-verification\.scope/u);
    store.release(reservation.token);
    assert.equal(store.status().active.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("QueueStore admits, waits, recovers and releases without leaving waiters", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-queue-"));
  let now = 1000;
  const store = new QueueStore({
    dir,
    capacity: capacity({
      cpus: 2,
      total: 4 * GiB,
      available: 2 * GiB,
      heavySlots: 1,
    }),
    now: () => now,
    isAlive: (pid) => pid === 100 || pid === 200,
    containerRunning: () => false,
  });
  try {
    const first = store.acquire({
      profile: "heavy",
      label: "first",
      timeoutMs: 100,
      pollMs: 5,
      pid: 100,
      startTime: "100",
    });
    assert.equal(first.reservation.profile, "heavy");
    const reasons = [];
    assert.throws(
      () =>
        store.acquire({
          profile: "heavy",
          label: "second",
          timeoutMs: 30,
          pollMs: 5,
          pid: 200,
          startTime: "200",
          onWait: (decision) => reasons.push(decision.reason),
        }),
      (error) =>
        error instanceof QueueError && /Timed out/u.test(error.message),
    );
    assert.ok(reasons.some((reason) => /heavy slot|waiting/u.test(reason)));
    assert.equal(store.status().waiters.length, 0);
    assert.equal(store.release(first.reservation.token), true);
    const second = store.acquire({
      profile: "heavy",
      label: "second",
      timeoutMs: 100,
      pollMs: 5,
      pid: 200,
      startTime: "200",
    });
    assert.equal(second.reservation.label, "second");
    store.release(second.reservation.token);
    assert.equal(store.status().active.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("concurrent CLI processes are admitted atomically and a busy host returns an actionable timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-queue-cli-"));
  const env = {
    ...process.env,
    BB_CI_QUEUE_DIR: dir,
  };
  const host = capacity({ heavySlots: 1 });
  const entry = `import {runQueueCli} from "./scripts/ci-queue.mjs"; await runQueueCli({ capacity: ${JSON.stringify(host)} });`;
  const run = (args) =>
    new Promise((resolvePromise) => {
      const child = spawn(
        process.execPath,
        ["--input-type=module", "-e", entry, ...args],
        {
          cwd: process.cwd(),
          env,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (status) => resolvePromise({ status, stdout, stderr }));
    });
  try {
    const holder = run([
      "run",
      "--profile",
      "heavy",
      "--label",
      "holder",
      "--",
      process.execPath,
      "-e",
      "setTimeout(() => {}, 2000)",
    ]);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 400));
    const blocked = await run([
      "acquire",
      "--profile",
      "heavy",
      "--timeout",
      "300",
      "--poll",
      "20",
    ]);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Timed out|waiting|heavy slot/u);
    const holderResult = await holder;
    assert.equal(holderResult.status, 0, holderResult.stderr);
    const after = await run([
      "acquire",
      "--profile",
      "heavy",
      "--timeout",
      "500",
    ]);
    assert.equal(after.status, 0, after.stderr);
    const token = after.stdout.trim();
    assert.match(token, /^[0-9a-f-]{36}$/u);
    const released = await run(["release", "--token", token]);
    assert.equal(released.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test("a smaller Docker VM clamps host queue capacity", () => {
  const detected = detectQueueCapacity({
    detect: () => ({
      effectiveCpus: 16,
      totalBytes: 64 * GiB,
      availableBytes: 40 * GiB,
    }),
    dockerInfo: () => ({
      effectiveCpus: 4,
      totalBytes: 8 * GiB,
      availableBytes: 8 * GiB,
    }),
  });
  assert.equal(detected.effectiveCpus, 4);
  assert.equal(detected.detected.totalBytes, 8 * GiB);
  assert.ok(detected.memoryBudgetBytes < 8 * GiB);
});

await test("unknown or unsafe capacity is refused instead of treated as unlimited", () => {
  assert.throws(
    () => detectQueueCapacity({ detect: () => ({ effectiveCpus: 2 }) }),
    /Cannot determine effective totalBytes|refusing/u,
  );
  assert.throws(
    () =>
      detectQueueCapacity({
        env: { BB_CI_MAX_HEAVY_JOBS: "3" },
        detect: () => ({
          effectiveCpus: 8,
          totalBytes: 32 * GiB,
          availableBytes: 16 * GiB,
        }),
      }),
    /1 or 2/u,
  );
});

await test("a light request can pass a blocked heavy waiter during Docker packaging within both limits", () => {
  const active = reservation({ profile: "package" });
  const waiters = [
    { token: "build", profile: "heavy", createdAt: 1 },
    { token: "docs", profile: "light", createdAt: 2 },
  ];
  const decide = (overrides = {}) =>
    evaluateWaiters({
      state: { reservations: [{ ...active, ...overrides }], waiters },
      capacity: capacity({ cpus: 9, available: 11 * GiB }),
      profile: "light",
      token: "docs",
    });
  const fit = decide();
  assert.equal(fit.admitted, true);
  assert.equal(fit.waiterIncrements.get("build"), 1);
  assert.equal(decide({ cpuQuotaPercent: 801 }).admitted, false);
  assert.equal(decide({ memoryMaxBytes: 8 * GiB + 1 }).admitted, false);
  assert.equal(decide({ exclusive: true }).admitted, false);
  waiters[0].bypasses = 2;
  assert.equal(decide().admitted, false);
});

await test("permanent refusal and unknown container probes stay distinct from lock contention", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bb-refused-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const small = new QueueStore({ dir, capacity: capacity({ available: GiB }) });
  assert.throws(() => small.acquire({ profile: "heavy", timeoutMs: 20 }), {
    details: { kind: "queue-budget-refused", permanent: true, position: 1 },
  });
  const store = new QueueStore({
    dir,
    capacity: capacity({ heavySlots: 1 }),
    containerRunning: () => null,
  });
  store.acquire({ profile: "heavy", pid: 0, containerName: "secret" });
  assert.equal(store.status().probeFailure, "docker-probe-failed");
  assert.throws(
    () => store.acquire({ profile: "heavy", timeoutMs: 10, pollMs: 2 }),
    (error) =>
      error.details.kind === "queue-capacity-timeout" &&
      error.details.blockReason === "docker-probe-failed",
  );
  assert.equal(store.read().reservations.length, 1);
});
