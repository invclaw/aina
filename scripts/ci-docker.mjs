#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs, {
  chmodSync,
  chownSync,
  closeSync,
  lchownSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  statfsSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const GiB = 1024 ** 3;
const CONTAINER_UID = 1000;
const CONTAINER_GID = 1000;

export function containerIdentity() {
  const uid = process.getuid?.() ?? CONTAINER_UID;
  const gid = process.getgid?.() ?? CONTAINER_GID;
  return uid === 0
    ? { uid: CONTAINER_UID, gid: CONTAINER_GID, rootHost: true }
    : { uid, gid, rootHost: false };
}
const ALLOWED_ENV = [
  /^BB_CI_/u,
  /^BB_RESOURCE_/u,
  /^BASE_SHA$/u,
  /^GITHUB_BASE_REF$/u,
  /^VITEST_MAX_WORKERS$/u,
];

export function cacheRoot(env = process.env) {
  return resolve(env.BB_CI_CACHE_DIR ?? join(homedir(), ".cache", "bb-ci"));
}

function sanitizeCacheSegment(value) {
  const cleaned = String(value ?? "unknown")
    .replace(/[^a-zA-Z0-9._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return cleaned || "unknown";
}

export function vitestCacheDir(
  cacheDir,
  { imageId, nodeVersion = "unknown" } = {},
) {
  const key = `${sanitizeCacheSegment(imageId)}-node-${sanitizeCacheSegment(nodeVersion)}`;
  return join(cacheDir, "vitest-cache", key);
}

export function shellJoin(argv) {
  return argv
    .map((arg) =>
      /^[A-Za-z0-9_./:=@%+-]+$/u.test(arg)
        ? arg
        : `'${String(arg).replaceAll("'", "'\\''")}'`,
    )
    .join(" ");
}

export function dockerLimits(selected) {
  const cpuQuotaPercent = selected?.cpuQuotaPercent;
  const memoryMaxBytes = selected?.memoryMaxBytes;
  if (!Number.isFinite(cpuQuotaPercent) || cpuQuotaPercent <= 0) {
    throw new Error("Docker execution requires a positive CPU quota");
  }
  if (!Number.isFinite(memoryMaxBytes) || memoryMaxBytes <= 0) {
    throw new Error("Docker execution requires a positive memory limit");
  }
  const identity = containerIdentity();
  return {
    user: `${identity.uid}:${identity.gid}`,
    cpus: (cpuQuotaPercent / 100).toFixed(2).replace(/\.00$/u, ""),
    memoryBytes: memoryMaxBytes,
    memorySwapBytes: memoryMaxBytes,
    pidsLimit: selected.tasksMax ?? 4096,
  };
}

export function cleanEnvironment(hostEnv = process.env) {
  const env = {};
  for (const [name, value] of Object.entries(hostEnv)) {
    if (!ALLOWED_ENV.some((pattern) => pattern.test(name))) continue;
    env[name] = value;
  }
  env.HOME = "/home/node";
  env.PATH =
    "/opt/bun/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
  env.LANG = "C.UTF-8";
  env.LC_ALL = "C.UTF-8";
  env.TMPDIR = "/tmp";
  env.CI = "true";
  env.BB_CI_DOCKER = "1";
  env.NODE_OPTIONS = "--dns-result-order=ipv4first";
  env.GIT_CONFIG_COUNT = "1";
  env.GIT_CONFIG_KEY_0 = "safe.directory";
  env.GIT_CONFIG_VALUE_0 = "/workspace";
  env.GIT_OPTIONAL_LOCKS = "0";
  return env;
}

function envArgs(env) {
  return Object.entries(env).flatMap(([name, value]) => [
    "--env",
    `${name}=${value}`,
  ]);
}

export function planDockerInvocation({
  imageId,
  nodeVersion,
  vitestCache,
  workspace,
  outputsDir,
  homeDir,
  cacheDir,
  limits,
  env = cleanEnvironment(),
  command,
  cwd = ".",
  name = `bb-ci-${randomUUID().slice(0, 12)}`,
  labels = {},
  readOnlyRoot = false,
  paths,
}) {
  if (!workspace || !outputsDir || !homeDir || !cacheDir) {
    throw new Error(
      "Docker invocation requires workspace, outputs, home and cache paths",
    );
  }
  const vitestCachePath =
    vitestCache ?? vitestCacheDir(cacheDir, { imageId, nodeVersion });
  const containerCwd = resolve("/workspace", cwd).replace(
    /^\/workspace$/u,
    "/workspace",
  );
  const args = [
    "create",
    "--name",
    name,
    "--pull",
    "never",
    "--user",
    limits.user,
    "--workdir",
    containerCwd,
    "--cpus",
    limits.cpus,
    "--memory",
    String(limits.memoryBytes),
    "--memory-swap",
    String(limits.memorySwapBytes),
    "--pids-limit",
    String(limits.pidsLimit),
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--init",
    "--ulimit",
    "nofile=65536:65536",
    "--shm-size",
    "512m",
    ...(readOnlyRoot ? ["--read-only"] : []),
    ...(paths?.gitMounts ?? []).flatMap((gitPath) => [
      "--mount",
      `type=bind,source=${gitPath},target=${gitPath},readonly`,
    ]),
    "--mount",
    `type=bind,source=${workspace},target=/workspace`,
    "--mount",
    `type=bind,source=${outputsDir},target=/outputs`,
    "--mount",
    `type=bind,source=${homeDir},target=/home/node`,
    "--mount",
    `type=bind,source=${cacheDir}/pnpm-store,target=/pnpm-store`,
    "--mount",
    `type=bind,source=${cacheDir}/turbo,target=/turbo-cache`,
    "--mount",
    `type=bind,source=${vitestCachePath},target=/vitest-cache`,
    ...(readOnlyRoot ? ["--tmpfs", "/tmp:rw,exec,size=2048m"] : []),
    "--env",
    "pnpm_config_store_dir=/pnpm-store",
    "--env",
    "TURBO_CACHE_DIR=/turbo-cache",
    "--env",
    "VITEST_FS_MODULE_CACHE_PATH=/vitest-cache/workspace",
    ...envArgs(env),
    "--entrypoint",
    "bash",
  ];
  for (const [key, value] of Object.entries(labels)) {
    args.push("--label", `${key}=${value}`);
  }
  const tracked = [
    command,
    "status=$?",
    "peak=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || true)",
    'if [ -n "$peak" ]; then echo "$peak" > /outputs/.bb-ci-peak; fi',
    "cpu=$(sed -n 's/^usage_usec //p' /sys/fs/cgroup/cpu.stat 2>/dev/null || true)",
    'if [ -n "$cpu" ]; then echo "$cpu" > /outputs/.bb-ci-cpu; fi',
    "exit $status",
  ].join("; ");
  args.push(imageId, "-lc", tracked);
  return { args, name, cwd: containerCwd };
}

export function verifyContainerConfig(inspect, limits) {
  const errors = [];
  if (inspect?.Config?.User !== limits.user) {
    errors.push(`user ${inspect?.Config?.User} != ${limits.user}`);
  }
  if (
    Number(inspect?.HostConfig?.NanoCpus) !==
    Math.round(Number(limits.cpus) * 1e9)
  ) {
    errors.push("CPU quota was not enforced");
  }
  if (Number(inspect?.HostConfig?.Memory) !== limits.memoryBytes) {
    errors.push("memory limit was not enforced");
  }
  if (Number(inspect?.HostConfig?.MemorySwap) !== limits.memorySwapBytes) {
    errors.push("swap limit was not enforced");
  }
  if (Number(inspect?.HostConfig?.PidsLimit) !== limits.pidsLimit) {
    errors.push("process limit was not enforced");
  }
  if (!(inspect?.HostConfig?.CapDrop ?? []).includes("ALL")) {
    errors.push("capabilities were not dropped");
  }
  const env = inspect?.Config?.Env ?? [];
  if (
    env.some((entry) =>
      /^(?:CODEX_HOME|ANTHROPIC_|OPENAI_|CLAUDE_|SSH_AUTH_SOCK)/u.test(entry),
    )
  ) {
    errors.push(
      "host provider credentials or CODEX_HOME leaked into the container",
    );
  }
  return { ok: errors.length === 0, errors };
}

export function checkDiskHeadroom({
  paths,
  env = process.env,
  minimumBytes = Number(env.BB_CI_MIN_FREE_BYTES ?? 5 * GiB),
} = {}) {
  if (!Number.isSafeInteger(minimumBytes) || minimumBytes <= 0) {
    throw new Error("BB_CI_MIN_FREE_BYTES must be a positive integer");
  }
  for (const path of paths) {
    mkdirSync(path, { recursive: true });
    const stat = statfsSync(path);
    const free = Number(stat.bavail) * Number(stat.bsize);
    if (free < minimumBytes) {
      throw new Error(
        `Insufficient disk headroom in ${path}: ${(free / GiB).toFixed(1)} GiB free, ${(minimumBytes / GiB).toFixed(1)} GiB required. Remove old Docker images or set BB_CI_MIN_FREE_BYTES deliberately.`,
      );
    }
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw result.error;
  return result;
}

function ownershipTree(path, uid, gid) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) {
    lchownSync(path, uid, gid);
    return;
  }
  chownSync(path, uid, gid);
  if (!stat.isDirectory()) return;
  for (const name of readdirSync(path, { withFileTypes: true })) {
    ownershipTree(join(path, name.name), uid, gid);
  }
}

function permissionTree(path) {
  const mode = statSync(path).mode;
  chmodSync(path, mode | (statSync(path).isDirectory() ? 0o777 : 0o666));
  for (const name of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, name.name);
    if (name.isDirectory()) permissionTree(child);
    else chmodSync(child, statSync(child).mode | 0o666);
  }
}

export function prepareWorkspace({
  repoRoot,
  headSha,
  root = join(cacheRoot(), "workspaces"),
  name = `${headSha.slice(0, 10)}-${process.pid}-${randomUUID().slice(0, 8)}`,
  uid = containerIdentity().uid,
  gid = containerIdentity().gid,
} = {}) {
  mkdirSync(root, { recursive: true });
  const workspace = join(root, name);
  rmSync(workspace, { recursive: true, force: true });
  run("git", ["worktree", "prune"], { cwd: repoRoot });
  const add = run("git", ["worktree", "add", "--detach", workspace, headSha], {
    cwd: repoRoot,
  });
  if (add.status !== 0) {
    throw new Error(
      `Cannot create a worktree for ${headSha}: ${add.stderr.trim()}`,
    );
  }
  permissionTree(workspace);
  if (process.getuid?.() === 0) ownershipTree(workspace, uid, gid);
  const gitDir = run(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-dir"],
    {
      cwd: repoRoot,
    },
  ).stdout.trim();
  const commonDir = run(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: repoRoot },
  ).stdout.trim();
  const alternates = run("git", ["count-objects", "-v"], { cwd: repoRoot })
    .stdout.split("\n")
    .filter((line) => line.startsWith("alternate: "))
    .map((line) => line.slice("alternate: ".length));
  const gitMounts = [
    ...new Set([gitDir, commonDir, ...alternates].filter(Boolean)),
  ];
  const outputsDir = join(workspace, "..", `${name}-outputs`);
  const homeDir = join(workspace, "..", `${name}-home`);
  rmSync(outputsDir, { recursive: true, force: true });
  rmSync(homeDir, { recursive: true, force: true });
  mkdirSync(outputsDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(
    join(homeDir, ".gitconfig"),
    "[safe]\n\tdirectory = /workspace\n",
  );
  chmodSync(outputsDir, 0o777);
  chmodSync(homeDir, 0o777);
  chmodSync(join(homeDir, ".gitconfig"), 0o666);
  return { workspace, outputsDir, homeDir, gitMounts, repoRoot };
}

export function cleanupWorkspace(paths, { repoRoot } = {}) {
  const [workspace, outputsDir, homeDir] = paths;
  if (workspace && existsSync(workspace)) {
    if (repoRoot) {
      run("git", ["worktree", "remove", "--force", workspace], {
        cwd: repoRoot,
      });
    }
    rmSync(workspace, { recursive: true, force: true });
    if (repoRoot) run("git", ["worktree", "prune"], { cwd: repoRoot });
  }
  for (const path of [outputsDir, homeDir]) {
    if (path) rmSync(path, { recursive: true, force: true });
  }
}

export function pruneStaleWorkspaces({
  root = join(cacheRoot(), "workspaces"),
  maxAgeMs = 24 * 60 * 60_000,
  now = Date.now(),
} = {}) {
  if (!existsSync(root)) return [];
  const removed = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    try {
      if (now - statSync(path).mtimeMs > maxAgeMs) {
        rmSync(path, { recursive: true, force: true });
        removed.push(name);
      }
    } catch {}
  }
  return removed;
}

export function createDockerRun({
  imageId,
  nodeVersion,
  paths,
  limits,
  cacheDir = cacheRoot(),
  name = `bb-ci-${randomUUID().slice(0, 12)}`,
  labels = {},
  logPath,
  append = false,
}) {
  const vitestCacheRoot = join(cacheDir, "vitest-cache");
  const vitestCache = vitestCacheDir(cacheDir, { imageId, nodeVersion });
  mkdirSync(join(cacheDir, "pnpm-store"), { recursive: true });
  mkdirSync(join(cacheDir, "turbo"), { recursive: true });
  mkdirSync(vitestCache, { recursive: true });
  chmodSync(join(cacheDir, "pnpm-store"), 0o777);
  chmodSync(join(cacheDir, "turbo"), 0o777);
  chmodSync(vitestCacheRoot, 0o777);
  chmodSync(vitestCache, 0o777);
  return {
    imageId,
    nodeVersion,
    vitestCache,
    paths,
    limits,
    cacheDir,
    name,
    labels,
    logPath,
    append,
  };
}

export function runDockerCommand({
  run: context,
  command,
  args = [],
  cwd = ".",
  env = {},
  timeoutMs = 0,
  logPath = null,
  append = context.append,
  onCreate = () => {},
}) {
  const invocation = planDockerInvocation({
    imageId: context.imageId,
    nodeVersion: context.nodeVersion,
    vitestCache: context.vitestCache,
    workspace: context.paths.workspace,
    outputsDir: context.paths.outputsDir,
    homeDir: context.paths.homeDir,
    cacheDir: context.cacheDir,
    limits: context.limits,
    env: { ...cleanEnvironment(), ...env },
    command: shellJoin([command, ...args]),
    cwd,
    name: context.name,
    labels: context.labels,
    paths: context.paths,
  });
  rmSync(join(context.paths.outputsDir, ".bb-ci-peak"), { force: true });
  rmSync(join(context.paths.outputsDir, ".bb-ci-cpu"), { force: true });
  const created = run("docker", invocation.args);
  if (created.status !== 0) {
    throw new Error(`docker create failed: ${created.stderr.trim()}`);
  }
  try {
    onCreate(context.name);
    const inspected = run("docker", [
      "inspect",
      "--format",
      "{{json .}}",
      context.name,
    ]);
    if (inspected.status !== 0) {
      throw new Error(`docker inspect failed: ${inspected.stderr.trim()}`);
    }
    const config = verifyContainerConfig(
      JSON.parse(inspected.stdout),
      context.limits,
    );
    if (!config.ok) {
      throw new Error(
        `Container limits were not enforced: ${config.errors.join("; ")}`,
      );
    }
    const effectiveLogPath = logPath ?? context.logPath;
    const fd = effectiveLogPath
      ? openSync(effectiveLogPath, append ? "a" : "w")
      : 1;
    try {
      const started = run("docker", ["start", "--attach", context.name], {
        stdio: ["ignore", fd, fd],
        timeout: timeoutMs > 0 ? timeoutMs : undefined,
      });
      if (started.error) throw started.error;
    } finally {
      if (effectiveLogPath) closeSync(fd);
    }
    const state = run("docker", [
      "inspect",
      "--format",
      "{{json .State}}",
      context.name,
    ]);
    if (state.status !== 0)
      throw new Error("Cannot inspect completed container");
    const completed = JSON.parse(state.stdout);
    if (
      completed?.Status !== "exited" ||
      !Number.isSafeInteger(completed.ExitCode)
    )
      throw new Error("Container did not report a final exit status");
    return {
      oomKilled: completed.OOMKilled === true,
      exitCode: completed.OOMKilled ? 137 : completed.ExitCode,
      container: context.name,
      peaks: readOutputPeaks(context.paths.outputsDir),
    };
  } finally {
    run("docker", ["rm", "--force", context.name]);
  }
}

export function bootstrapDocker(context, { logPath, rootOnly = false } = {}) {
  return runDockerCommand({
    run: context,
    command: "pnpm",
    args: [
      ...(rootOnly ? ["--filter", "."] : []),
      "install",
      ...(rootOnly ? ["--ignore-scripts"] : []),
      "--frozen-lockfile",
      "--prefer-offline",
      "--fetch-timeout=30000",
      "--config.fetch-retries=2",
    ],
    env: { pnpm_config_store_dir: "/pnpm-store" },
    logPath,
  });
}

export function readOutputPeaks(outputsDir) {
  const read = (name) => {
    try {
      const value = Number(readFileSync(join(outputsDir, name), "utf8").trim());
      return Number.isFinite(value) && value > 0 ? value : null;
    } catch {
      return null;
    }
  };
  return {
    memoryPeakBytes: read(".bb-ci-peak"),
    cpuUsageUsec: read(".bb-ci-cpu"),
  };
}

export function pruneCacheDir({
  dir,
  maxAgeMs = 14 * 24 * 60 * 60_000,
  maxBytes = 4 * GiB,
  minAgeMs = 60 * 60_000,
  now = Date.now(),
} = {}) {
  if (!dir || !existsSync(dir)) return { removed: 0, freedBytes: 0 };
  const files = [];
  const walk = (current) => {
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    for (const name of entries) {
      const path = join(current, name.name);
      if (name.isDirectory()) walk(path);
      else if (name.isFile()) {
        const stat = statSync(path, { throwIfNoEntry: false });
        if (!stat) continue;
        files.push({ path, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  };
  walk(dir);
  let freedBytes = 0;
  let removed = 0;
  const remove = (file) => {
    rmSync(file.path, { force: true });
    freedBytes += file.size;
    removed += 1;
  };
  const keep = [];
  for (const file of files) {
    if (now - file.mtimeMs > maxAgeMs) remove(file);
    else keep.push(file);
  }
  let total = keep.reduce((sum, file) => sum + file.size, 0);
  for (const file of keep.sort((left, right) => left.mtimeMs - right.mtimeMs)) {
    if (total <= maxBytes) break;
    if (now - file.mtimeMs < minAgeMs) continue;
    remove(file);
    total -= file.size;
  }
  return { removed, freedBytes };
}

export function pruneDockerCaches(cache) {
  mkdirSync(cache, { recursive: true });
  const lock = join(cache, ".cache-prune.lock");
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    try {
      if (Date.now() - statSync(lock).mtimeMs > 10 * 60_000) {
        rmSync(lock, { recursive: true, force: true });
        return pruneDockerCaches(cache);
      }
    } catch {}
    return false;
  }
  try {
    pruneCacheDir({ dir: join(cache, "turbo"), maxBytes: 4 * GiB });
    pruneCacheDir({
      dir: join(cache, "vitest-cache"),
      maxAgeMs: 14 * 24 * 60 * 60_000,
      maxBytes: 2 * GiB,
    });
    pruneCacheDir({
      dir: join(cache, "pnpm-store"),
      maxAgeMs: 30 * 24 * 60 * 60_000,
      maxBytes: 20 * GiB,
    });
    return true;
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function cleanupStaleContainers({
  repoRoot,
  run: execute = (command, args) => run(command, args),
  maxAgeMs = 10 * 60_000,
  now = Date.now(),
} = {}) {
  if (!repoRoot) return [];
  const listed = execute("docker", [
    "ps",
    "-aq",
    "--filter",
    "label=bb.ci.worktree",
  ]);
  if (listed.status !== 0) return [];
  const removed = [];
  for (const id of listed.stdout.trim().split(/\s+/u).filter(Boolean)) {
    const inspected = execute("docker", [
      "inspect",
      "--format",
      '{{index .Config.Labels "bb.ci.worktree"}}|{{.State.Running}}|{{.Created}}',
      id,
    ]);
    if (inspected.status !== 0) continue;
    const [label, running, created] = inspected.stdout.trim().split("|");
    if (label !== repoRoot || running === "true") continue;
    const createdAt = Date.parse(created);
    if (!Number.isFinite(createdAt) || now - createdAt < maxAgeMs) continue;
    const removal = execute("docker", ["rm", "--force", id]);
    if (removal.status === 0) removed.push(id);
  }
  return removed;
}

export function prepareDockerRun({
  repoRoot,
  headSha,
  imageId,
  nodeVersion,
  selected,
  env = process.env,
  keepWorkspace = false,
}) {
  const cache = cacheRoot(env);
  cleanupStaleContainers({ repoRoot });
  pruneStaleWorkspaces({ root: join(cache, "workspaces") });
  pruneDockerCaches(cache);
  checkDiskHeadroom({
    paths: [join(cache, "workspaces"), cache],
    env,
  });
  const paths = prepareWorkspace({
    repoRoot,
    headSha,
    root: join(cache, "workspaces"),
  });
  const runContext = createDockerRun({
    imageId,
    nodeVersion,
    paths,
    limits: dockerLimits(selected),
    cacheDir: cache,
    labels: {
      "bb.ci.head": headSha,
      "bb.ci.worktree": repoRoot,
    },
  });
  return {
    ...runContext,
    cleanup() {
      if (!keepWorkspace) {
        cleanupWorkspace([paths.workspace, paths.outputsDir, paths.homeDir], {
          repoRoot,
        });
      }
    },
  };
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      image: { type: "string" },
      workspace: { type: "string" },
      repo: { type: "string" },
      cpus: { type: "string" },
      memory: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  if (positionals[0] === "env") {
    process.stdout.write(`${JSON.stringify(cleanEnvironment(), null, 2)}\n`);
    return;
  }
  if (positionals[0] === "clean") {
    const removed = pruneStaleWorkspaces();
    process.stdout.write(`Removed ${removed.length} stale workspace(s).\n`);
    return;
  }
  throw new Error("Usage: ci-docker.mjs env|clean");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `ci-docker error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
