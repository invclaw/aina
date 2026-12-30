#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { debuglog, parseArgs } from "node:util";
import { detectResources, selectResources } from "./resource-profile.mjs";
import { buildResourceBudget } from "./resource-runtime.mjs";

const trace = debuglog("ci-queue");
function timed(phase, run) {
  if (!trace.enabled) return run();
  const start = performance.now();
  try {
    return run();
  } finally {
    trace("%s %dms", phase, Math.round(performance.now() - start));
  }
}

const GiB = 1024 ** 3;
const STATE_VERSION = 1;
const MAX_BYPASS = 2;
const LOCK_STALE_MS = 30_000;

export class QueueError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "QueueError";
    this.details = details;
  }
}

export function defaultQueueDir(env = process.env) {
  if (env.BB_CI_QUEUE_DIR) return resolve(env.BB_CI_QUEUE_DIR);
  const uid = process.getuid?.() ?? "user";
  const runtime =
    process.platform === "linux" && existsSync(`/run/user/${uid}`)
      ? `/run/user/${uid}`
      : join(tmpdir(), `bb-ci-${uid}`);
  return join(runtime, "bb-ci-queue");
}

function statePath(dir) {
  return join(dir, "state.json");
}

function lockPath(dir) {
  return join(dir, "lock");
}

function processStartTime(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[19] ?? null;
  } catch {
    return null;
  }
}

export function isProcessAlive(
  pid,
  expectedStartTime,
  readStartTime = processStartTime,
) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return false;
  }
  if (expectedStartTime == null) return true;
  return readStartTime(pid) === expectedStartTime;
}

export function emptyState() {
  return {
    version: STATE_VERSION,
    reservations: [],
    waiters: [],
    updatedAt: 0,
  };
}

function readState(dir) {
  const path = statePath(dir);
  if (!existsSync(path)) return emptyState();
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (
      parsed?.version !== STATE_VERSION ||
      !Array.isArray(parsed.reservations) ||
      !Array.isArray(parsed.waiters)
    ) {
      throw new Error("unsupported shape");
    }
    return parsed;
  } catch (error) {
    throw new QueueError(
      `Corrupt CI queue state at ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { kind: "queue-state-corrupt" },
    );
  }
}

function writeState(dir, state) {
  state.updatedAt = Date.now();
  const temp = `${statePath(dir)}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temp, statePath(dir));
  trace("state-write");
}

function acquireLock(
  dir,
  { timeoutMs = 10_000, staleMs = LOCK_STALE_MS } = {},
) {
  mkdirSync(dir, { recursive: true });
  const path = lockPath(dir);
  const deadline = Date.now() + timeoutMs;
  let retries = 0;
  for (;;) {
    try {
      mkdirSync(path);
      writeFileSync(
        join(path, "owner.json"),
        `${JSON.stringify({ pid: process.pid, at: Date.now() })}\n`,
      );
      return () => rmSync(path, { recursive: true, force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const age = Date.now() - statSync(path).mtimeMs;
        const owner = JSON.parse(
          readFileSync(join(path, "owner.json"), "utf8"),
        );
        if (age > staleMs && !isProcessAlive(owner?.pid, null)) {
          rmSync(path, { recursive: true, force: true });
          continue;
        }
      } catch {}
      if (Date.now() > deadline) {
        throw new QueueError(
          `Timed out waiting for the CI queue lock at ${path}. Remove a stale lock only after checking no local verification runs.`,
          { kind: "queue-lock-timeout", retries },
        );
      }
      retries++;
      sleepSync(20);
    }
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function detectQueueCapacity({
  env = process.env,
  detect = detectResources,
  dockerInfo = () => {
    const raw = execFileSync("docker", ["info", "--format", "{{json .}}"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5_000,
    });
    const info = JSON.parse(raw);
    return {
      effectiveCpus: Number(info.NCPU),
      totalBytes: Number(info.MemTotal),
      availableBytes: Number(info.MemTotal),
    };
  },
} = {}) {
  let detected;
  let probeFailure;
  if (process.platform === "linux") {
    detected = detect();
    try {
      const docker = timed("docker-info", dockerInfo);
      if (
        Number.isFinite(docker?.effectiveCpus) &&
        docker.effectiveCpus > 0 &&
        Number.isFinite(docker?.totalBytes) &&
        docker.totalBytes > 0
      ) {
        detected = {
          ...detected,
          effectiveCpus: Math.min(detected.effectiveCpus, docker.effectiveCpus),
          totalBytes: Math.min(detected.totalBytes, docker.totalBytes),
          availableBytes: Math.min(
            detected.availableBytes,
            docker.availableBytes ?? docker.totalBytes,
          ),
        };
      } else probeFailure = "docker-probe-failed";
    } catch {
      probeFailure = "docker-probe-failed";
    }
  } else {
    try {
      detected = timed("docker-info", dockerInfo);
    } catch {
      throw new QueueError("Cannot probe Docker capacity", {
        kind: "docker-probe-failed",
      });
    }
  }
  for (const key of ["effectiveCpus", "totalBytes", "availableBytes"]) {
    if (!Number.isFinite(detected?.[key]) || detected[key] <= 0) {
      throw new QueueError(
        `Cannot determine effective ${key}; refusing to treat unknown capacity as unlimited`,
        {
          kind:
            process.platform === "linux"
              ? "queue-budget-refused"
              : "docker-probe-failed",
        },
      );
    }
  }
  const reserveBytes = Math.min(
    2 * GiB,
    Math.max(512 * 1024 ** 2, Math.floor(detected.totalBytes / 8)),
  );
  const memoryBudgetBytes = Math.max(
    0,
    Math.min(
      detected.availableBytes,
      detected.cgroupHeadroomBytes ?? Infinity,
    ) - reserveBytes,
  );
  const cpuBudgetPercent = Math.floor(detected.effectiveCpus * 100);
  const maxHeavy = readIntegerEnv(env, "BB_CI_MAX_HEAVY_JOBS", null);
  const heavySlots =
    maxHeavy ?? defaultHeavySlots(detected.effectiveCpus, memoryBudgetBytes);
  if (![1, 2].includes(heavySlots)) {
    throw new QueueError("BB_CI_MAX_HEAVY_JOBS must be 1 or 2", {
      kind: "queue-budget-refused",
    });
  }
  return {
    ...(probeFailure ? { probeFailure } : {}),
    effectiveCpus: detected.effectiveCpus,
    cpuBudgetPercent,
    memoryBudgetBytes,
    reserveBytes,
    heavySlots,
    autoSlots: maxHeavy === null,
    detected,
  };
}

function defaultHeavySlots(cpus, budget) {
  return cpus >= 16 && budget >= 22 * GiB ? 2 : 1;
}

function readIntegerEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^[1-9]\d*$/u.test(raw)) {
    throw new QueueError(`${name} must be a positive integer`, {
      kind: "queue-budget-refused",
    });
  }
  return Number(raw);
}

export function planAllocation({
  profile,
  capacity,
  reservations,
  env = process.env,
  exclusive = false,
}) {
  if (!["heavy", "light", "package"].includes(profile)) {
    throw new QueueError(`Unknown queue profile ${profile}`);
  }
  if (capacity.nativeScopeActive)
    return {
      admitted: false,
      reason:
        "waiting for bb-local-verification.scope to finish (including work started outside this queue)",
    };
  const activeHeavy = reservations.filter(
    (entry) => entry.profile === "heavy" || entry.profile === "package",
  );
  const activePackage = reservations.find(
    (entry) => entry.profile === "package",
  );
  if (profile === "package" && activeHeavy.length > 0) {
    return {
      admitted: false,
      reason:
        activePackage !== undefined
          ? "waiting for the active package job to finish (package scopes are serialized)"
          : `waiting for ${activeHeavy.length} heavy reservation(s) to finish (package scopes are serialized)`,
    };
  }
  if (profile === "heavy" && activePackage) {
    return {
      admitted: false,
      reason: "waiting for the active package job to finish",
    };
  }
  if (reservations.some((entry) => entry.exclusive)) {
    return {
      admitted: false,
      reason: "waiting for the exclusive native verification scope to finish",
    };
  }
  if (exclusive && reservations.length > 0) {
    return {
      admitted: false,
      reason: `waiting for ${reservations.length} active reservation(s) to finish (native verification owns the fixed scope)`,
    };
  }
  if (profile === "light") {
    const used = usage(reservations);
    if (
      used.cpuPercent + 100 > capacity.cpuBudgetPercent ||
      used.memoryBytes + GiB > capacity.memoryBudgetBytes
    ) {
      return {
        admitted: false,
        reason: `waiting for 1 CPU and 1 GiB (${used.cpuPercent}% CPU and ${formatGiB(used.memoryBytes)} GiB are reserved)`,
      };
    }
    return {
      admitted: true,
      allocation: {
        cpuQuotaPercent: 100,
        memoryMaxBytes: GiB,
        memoryHighBytes: (7 * GiB) / 8,
        workers: 1,
        tasksMax: 1024,
        memorySwapMaxBytes: 0,
        reserveBytes: capacity.reserveBytes ?? 0,
        exclusive,
      },
    };
  }
  if (activeHeavy.length >= capacity.heavySlots) {
    return {
      admitted: false,
      reason: `waiting for a heavy slot (${activeHeavy.length}/${capacity.heavySlots} active)`,
    };
  }
  let selected;
  try {
    selected = selectResources(
      {
        effectiveCpus: capacity.effectiveCpus,
        totalBytes: capacity.detected.totalBytes,
        availableBytes: capacity.detected.availableBytes,
        cgroupHeadroomBytes: capacity.detected.cgroupHeadroomBytes,
      },
      env,
    );
  } catch (error) {
    return {
      admitted: false,
      permanent: true,
      reason: `this machine cannot fit a verification budget: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const divisor = profile === "package" || exclusive ? 1 : capacity.heavySlots;
  const cpuShare = Math.max(
    100,
    Math.min(
      selected.cpuQuotaPercent,
      Math.floor(capacity.cpuBudgetPercent / divisor),
    ),
  );
  const memoryShare = Math.max(
    GiB,
    Math.min(
      selected.memoryMaxBytes,
      Math.floor(capacity.memoryBudgetBytes / divisor),
    ),
  );
  const used = usage(reservations);
  if (
    used.cpuPercent + cpuShare > capacity.cpuBudgetPercent ||
    used.memoryBytes + memoryShare > capacity.memoryBudgetBytes
  ) {
    return {
      admitted: false,
      permanent:
        cpuShare > capacity.cpuBudgetPercent ||
        memoryShare > capacity.memoryBudgetBytes,
      reason: `waiting for ${Math.round(cpuShare / 100)} CPU and ${formatGiB(memoryShare)} GiB (${used.cpuPercent}% CPU and ${formatGiB(used.memoryBytes)} GiB are reserved)`,
    };
  }
  return {
    admitted: true,
    allocation: {
      cpuQuotaPercent: cpuShare,
      memoryMaxBytes: memoryShare,
      memoryHighBytes:
        Math.floor((memoryShare * 0.9) / (64 * 1024 ** 2)) * 64 * 1024 ** 2,
      workers: selected.workers,
      tasksMax: 1024,
      memorySwapMaxBytes: 0,
      reserveBytes: capacity.reserveBytes ?? 0,
      exclusive,
    },
  };
}

export function adjustCapacityForReservations(capacity, reservations) {
  const allocated = usage(reservations).memoryBytes;
  const totalBudget = Math.max(
    0,
    capacity.detected.totalBytes - capacity.reserveBytes,
  );
  const memoryBudgetBytes = Math.min(
    totalBudget,
    ...reservations.map((entry) => entry.admissionBudgetBytes ?? totalBudget),
    capacity.memoryBudgetBytes + allocated,
  );
  return {
    ...capacity,
    memoryBudgetBytes,
    heavySlots: capacity.autoSlots
      ? defaultHeavySlots(capacity.effectiveCpus, memoryBudgetBytes)
      : capacity.heavySlots,
  };
}

function usage(reservations) {
  return reservations.reduce(
    (total, entry) => ({
      cpuPercent: total.cpuPercent + (entry.cpuQuotaPercent ?? 0),
      memoryBytes: total.memoryBytes + (entry.memoryMaxBytes ?? 0),
    }),
    { cpuPercent: 0, memoryBytes: 0 },
  );
}

function formatGiB(bytes) {
  return (bytes / GiB).toFixed(1);
}

export function reconcileState({
  state,
  now = Date.now(),
  isAlive = isProcessAlive,
  containerRunning = () => null,
}) {
  let probeFailure;
  const recovered = [];
  const reservations = [];
  for (const entry of state.reservations) {
    const alive = isAlive(entry.pid, entry.startTime);
    if (alive) {
      reservations.push(entry);
      continue;
    }
    const running = entry.containerName
      ? timed("docker-inspect", () => containerRunning(entry.containerName))
      : false;
    if (running === true) {
      reservations.push({
        ...entry,
        orphaned: true,
        orphanedReason: "owner process exited; container still running",
      });
      continue;
    }
    if (running === null) {
      probeFailure = "docker-probe-failed";
      reservations.push({
        ...entry,
        orphaned: true,
        orphanedReason:
          "owner process exited; Docker container state is unknown",
      });
      continue;
    }
    recovered.push({
      ...entry,
      recoveredReason:
        running === false ? "container exited" : "owner process exited",
      recoveredAt: now,
    });
  }
  const waiters = state.waiters.filter((entry) =>
    isAlive(entry.pid, entry.startTime),
  );
  return {
    probeFailure,
    state: { ...state, reservations, waiters, recovered },
    recovered,
  };
}

export function evaluateWaiters({
  state,
  capacity,
  profile,
  token,
  now = Date.now(),
  env = process.env,
}) {
  const waiters = [...state.waiters].sort(
    (left, right) => left.createdAt - right.createdAt,
  );
  const increments = new Map();
  let position = 0;
  for (const waiter of waiters) {
    position += 1;
    if (waiter.token === token) {
      const allocation = planAllocation({
        profile,
        capacity,
        reservations: state.reservations,
        env,
        exclusive: state.waiters.find((entry) => entry.token === token)
          ?.exclusive,
      });
      if (allocation.permanent) {
        return {
          admitted: false,
          permanent: true,
          position,
          reason: allocation.reason,
        };
      }
      if (!allocation.admitted) {
        return {
          admitted: false,
          position,
          reason: allocation.reason,
          waiterIncrements: increments,
        };
      }
      return {
        admitted: true,
        allocation: allocation.allocation,
        position,
        waiterIncrements: increments,
      };
    }
    const allocation = planAllocation({
      profile: waiter.profile,
      capacity,
      reservations: state.reservations,
      env,
      exclusive: waiter.exclusive,
    });
    if (allocation.admitted) {
      return {
        admitted: false,
        position: position + 1,
        reason: "waiting for an older request that fits the next slot",
        waiterIncrements: increments,
      };
    }
    if (allocation.permanent) continue;
    if (waiter.exclusive) {
      return {
        admitted: false,
        position: position + 1,
        reason:
          "reserving the fixed native verification scope for an older request",
        waiterIncrements: increments,
      };
    }
    if ((waiter.bypasses ?? 0) >= MAX_BYPASS) {
      return {
        admitted: false,
        position: position + 1,
        reason: `reserving the next slot for an older ${waiter.profile} request (${waiter.bypasses} bypasses used)`,
        waiterIncrements: increments,
      };
    }
    increments.set(waiter.token, (waiter.bypasses ?? 0) + 1);
  }
  return { admitted: false, position: position + 1, reason: "queued" };
}

function nativeScopeBusy() {
  if (process.platform !== "linux") return false;
  const uid = process.getuid();
  const events = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/app.slice/bb-local-verification.scope/cgroup.events`;
  try {
    return /^populated 1$/mu.test(readFileSync(events, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export class QueueStore {
  constructor({
    dir = defaultQueueDir(),
    env = process.env,
    capacity,
    now = Date.now,
    isAlive = isProcessAlive,
    containerRunning = probeContainerRunning,
    scopeBusy = dir === defaultQueueDir({}) ? nativeScopeBusy : () => false,
  } = {}) {
    this.dir = dir;
    this.env = env;
    this.capacity = capacity;
    this.now = now;
    this.isAlive = isAlive;
    this.containerRunning = containerRunning;
    this.scopeBusy = scopeBusy;
  }

  capacityValue() {
    return {
      ...(this.capacity ?? detectQueueCapacity({ env: this.env })),
      nativeScopeActive: this.scopeBusy(),
    };
  }

  withLock(callback) {
    const release = timed("lock-wait", () => acquireLock(this.dir));
    try {
      return timed("lock-held", callback);
    } finally {
      release();
    }
  }

  read() {
    return readState(this.dir);
  }

  status({ writeRecovered = true } = {}) {
    return this.withLock(() => {
      const rawCapacity = this.capacityValue();
      const raw = readState(this.dir);
      const { state, recovered, probeFailure } = reconcileState({
        state: raw,
        now: this.now(),
        isAlive: this.isAlive,
        containerRunning: this.containerRunning,
      });
      const capacity = adjustCapacityForReservations(
        rawCapacity,
        state.reservations,
      );
      if (recovered.length > 0 && writeRecovered) {
        writeState(this.dir, state);
      }
      return {
        probeFailure: probeFailure ?? capacity.probeFailure,
        dir: this.dir,
        capacity,
        active: state.reservations,
        waiters: state.waiters,
        usage: usage(state.reservations),
        recovered,
      };
    });
  }

  acquire(options) {
    const attempts = this.#attempts(options);
    for (;;) {
      const step = attempts.next();
      if (step.done) return step.value;
      timed("capacity-wait", () => sleepSync(step.value));
    }
  }

  async acquireAsync(options) {
    const attempts = this.#attempts(options);
    for (;;) {
      const step = attempts.next();
      if (step.done) return step.value;
      const start = performance.now();
      await delay(step.value);
      trace("capacity-wait %dms", Math.round(performance.now() - start));
    }
  }

  *#attempts({
    profile,
    label = "",
    cwd = process.cwd(),
    timeoutMs = 15 * 60_000,
    pollMs = 250,
    containerName = null,
    exclusive = false,
    pid = process.pid,
    startTime = processStartTime(process.pid),
    onWait = () => {},
  } = {}) {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new QueueError("Queue timeout must be a positive integer");
    }
    if (!Number.isSafeInteger(pollMs) || pollMs <= 0) {
      throw new QueueError("Queue poll interval must be a positive integer");
    }
    const token = randomUUID();
    const createdAt = this.now();
    const deadline = Date.now() + timeoutMs;
    let lastPosition = 1;
    for (;;) {
      const outcome = this.withLock(() => {
        const raw = readState(this.dir);
        const { state, probeFailure } = reconcileState({
          state: raw,
          now: this.now(),
          isAlive: this.isAlive,
          containerRunning: this.containerRunning,
        });
        const capacity = adjustCapacityForReservations(
          this.capacityValue(),
          state.reservations,
        );
        let waiter = state.waiters.find((entry) => entry.token === token);
        if (!waiter) {
          waiter = {
            token,
            pid,
            startTime,
            profile,
            label,
            cwd,
            createdAt,
            bypasses: 0,
            exclusive,
          };
          state.waiters.push(waiter);
        }
        const decision = evaluateWaiters({
          state,
          capacity,
          profile,
          token,
          now: this.now(),
          env: this.env,
        });
        if (decision.permanent) {
          state.waiters = state.waiters.filter(
            (entry) => entry.token !== token,
          );
          writeState(this.dir, state);
          throw new QueueError(decision.reason, {
            permanent: true,
            position: decision.position,
            kind: "queue-budget-refused",
          });
        }
        if (decision.admitted) {
          for (const [id, bypasses] of decision.waiterIncrements ?? []) {
            const waiterEntry = state.waiters.find(
              (entry) => entry.token === id,
            );
            if (waiterEntry) waiterEntry.bypasses = bypasses;
          }
          state.waiters = state.waiters.filter(
            (entry) => entry.token !== token,
          );
          const reservation = {
            token,
            pid,
            startTime,
            profile,
            label,
            cwd,
            createdAt,
            admittedAt: this.now(),
            admissionBudgetBytes: capacity.memoryBudgetBytes,
            containerName,
            exclusive: Boolean(exclusive),
            ...decision.allocation,
          };
          state.reservations.push(reservation);
          writeState(this.dir, state);
          return {
            admitted: true,
            position: lastPosition,
            reservation,
            capacity,
            active: state.reservations.length,
          };
        }
        writeState(this.dir, state);
        const ahead = state.waiters
          .filter(
            (entry) =>
              entry.token !== token && entry.createdAt <= waiter.createdAt,
          )
          .map((entry) => ({
            profile: entry.profile,
            label: entry.label,
            createdAt: entry.createdAt,
          }));
        lastPosition = decision.position;
        return {
          admitted: false,
          position: decision.position,
          reason: decision.reason,
          blockReason: probeFailure ?? "capacity",
          ahead,
          capacity,
        };
      });
      if (outcome.admitted) return outcome;
      onWait(outcome);
      if (Date.now() > deadline) {
        this.withLock(() => {
          const state = readState(this.dir);
          state.waiters = state.waiters.filter(
            (entry) => entry.token !== token,
          );
          writeState(this.dir, state);
        });
        throw new QueueError(
          `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for a verification slot: ${outcome.reason}. Queue position ${outcome.position} at ${this.dir}. Re-run when the active job finishes; do not delete another worktree's reservation.`,
          {
            kind: "queue-capacity-timeout",
            position: outcome.position,
            blockReason: outcome.blockReason,
          },
        );
      }
      yield pollMs;
    }
  }

  attachContainer(token, containerName) {
    if (!token || !containerName) return false;
    return this.withLock(() => {
      const state = readState(this.dir);
      const entry = state.reservations.find((item) => item.token === token);
      if (!entry) return false;
      entry.containerName = containerName;
      writeState(this.dir, state);
      return true;
    });
  }

  release(token) {
    if (!token) return false;
    return this.withLock(() => {
      const state = readState(this.dir);
      const before = state.reservations.length;
      state.reservations = state.reservations.filter(
        (entry) => entry.token !== token,
      );
      const removed = state.reservations.length !== before;
      if (removed) writeState(this.dir, state);
      return removed;
    });
  }
}

function probeContainerRunning(name) {
  try {
    const output = execFileSync(
      "docker",
      ["inspect", "--format", "{{.State.Running}}", name],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000 },
    ).trim();
    return output === "true";
  } catch (error) {
    const detail = `${error?.stderr ?? ""} ${error?.message ?? ""}`;
    if (/No such (?:object|container)/iu.test(detail)) return false;
    return null;
  }
}

function printStatus(status) {
  process.stdout.write(
    `CI queue ${status.dir}: ${status.active.length} active, ${status.waiters.length} waiting (${status.capacity.heavySlots} heavy slots, ${formatGiB(status.usage.memoryBytes)} GiB reserved)\n`,
  );
  if (status.capacity.nativeScopeActive)
    process.stdout.write(
      "  busy: bb-local-verification.scope owns the native verification slot\n",
    );
  for (const entry of status.active) {
    process.stdout.write(
      `  active ${entry.profile}${entry.exclusive ? " exclusive" : ""} ${entry.label || entry.token.slice(0, 8)} pid=${entry.pid} cpu=${entry.cpuQuotaPercent}% mem=${formatGiB(entry.memoryMaxBytes)}GiB${entry.orphaned ? " (orphaned container; capacity held)" : ""}\n`,
    );
  }
  for (const entry of status.waiters) {
    process.stdout.write(
      `  waiting ${entry.profile} ${entry.label || entry.token.slice(0, 8)} pid=${entry.pid} since=${new Date(entry.createdAt).toISOString()}\n`,
    );
  }
  for (const entry of status.recovered) {
    process.stdout.write(
      `  recovered ${entry.profile} ${entry.label || entry.token.slice(0, 8)} (${entry.recoveredReason})\n`,
    );
  }
}

function positiveInteger(value, name, fallback) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/u.test(value)) {
    throw new QueueError(`${name} must be a positive integer`);
  }
  return Number(value);
}

export async function runQueueCli({ capacity } = {}) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      profile: { type: "string" },
      label: { type: "string", default: "" },
      timeout: { type: "string" },
      poll: { type: "string" },
      token: { type: "string" },
      json: { type: "boolean", default: false },
      dir: { type: "string" },
      "container-name": { type: "string" },
      exclusive: { type: "boolean", default: false },
      "owner-pid": { type: "string" },
    },
  });
  const store = new QueueStore({
    dir: values.dir ?? defaultQueueDir(),
    capacity,
  });
  const command = positionals[0];
  if (command === "status") {
    const status = store.status();
    if (values.json)
      process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
    else printStatus(status);
    return;
  }
  if (command === "release") {
    const token = values.token ?? process.env.BB_CI_RESERVATION;
    if (!token)
      throw new QueueError("release requires --token or BB_CI_RESERVATION");
    store.release(token);
    return;
  }
  if (command === "acquire") {
    if (!values.profile) throw new QueueError("acquire requires --profile");
    const owner = positiveInteger(
      values["owner-pid"],
      "--owner-pid",
      process.ppid,
    );
    const result = store.acquire({
      pid: owner,
      startTime: processStartTime(owner),
      profile: values.profile,
      label: values.label,
      timeoutMs: positiveInteger(values.timeout, "--timeout", undefined),
      pollMs: positiveInteger(values.poll, "--poll", undefined),
      containerName: values["container-name"] ?? null,
      exclusive: values.exclusive,
    });
    if (values.json) {
      const reservation = result.reservation;
      let budget;
      try {
        budget = buildResourceBudget(
          reservation.profile === "package" ? "package" : "verification",
          reservation,
          reservation.workers,
        );
      } catch (error) {
        store.release(reservation.token);
        throw error;
      }
      process.stdout.write(
        `${JSON.stringify({ ...result, budget }, null, 2)}\n`,
      );
    } else {
      process.stdout.write(`${result.reservation.token}\n`);
    }
    return;
  }
  if (command === "run") {
    if (!values.profile) throw new QueueError("run requires --profile");
    if (positionals.length < 2) {
      throw new QueueError("run requires a command after --");
    }
    const result = store.acquire({
      profile: values.profile,
      label: values.label,
      timeoutMs: positiveInteger(values.timeout, "--timeout", undefined),
      exclusive: values.exclusive,
    });
    const token = result.reservation.token;
    const cleanup = () => store.release(token);
    process.once("SIGINT", () => {
      cleanup();
      process.exit(130);
    });
    process.once("SIGTERM", () => {
      cleanup();
      process.exit(143);
    });
    try {
      const child = spawnSync(positionals[1], positionals.slice(2), {
        stdio: "inherit",
        env: { ...process.env, BB_CI_RESERVATION: token },
      });
      process.exitCode = child.status ?? 1;
    } finally {
      cleanup();
    }
    return;
  }
  throw new QueueError(
    "Usage: ci-queue.mjs status|acquire --profile heavy|light|package|release --token <token>|run --profile <profile> -- <command>",
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    await runQueueCli();
  } catch (error) {
    process.stderr.write(
      `ci-queue error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
