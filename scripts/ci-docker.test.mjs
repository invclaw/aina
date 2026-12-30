import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  checkDiskHeadroom,
  cleanEnvironment,
  cleanupStaleContainers,
  cleanupWorkspace,
  containerIdentity,
  createDockerRun,
  dockerLimits,
  planDockerInvocation,
  prepareWorkspace,
  pruneCacheDir,
  pruneDockerCaches,
  runDockerCommand,
  verifyContainerConfig,
  vitestCacheDir,
} from "./ci-docker.mjs";
import { resolveImage, verifyImageLock } from "./ci-image.mjs";

const repoRoot = process.cwd();
const GiB = 1024 ** 3;

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function repository() {
  const root = mkdtempSync(join(tmpdir(), "ci-docker-repo-"));
  writeFileSync(join(root, "README.md"), "fixture\n");
  git(root, "init", "--initial-branch=main");
  git(root, "config", "user.email", "ci@example.test");
  git(root, "config", "user.name", "CI Test");
  git(root, "config", "commit.gpgsign", "false");
  git(root, "add", ".");
  git(root, "commit", "-m", "fixture");
  return { root, headSha: git(root, "rev-parse", "HEAD") };
}

let dockerAvailable = false;
try {
  dockerAvailable =
    execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).length > 0;
} catch {
  dockerAvailable = false;
}

let image = null;
if (dockerAvailable) {
  try {
    image = resolveImage({ repoRoot, build: false });
  } catch {
    image = null;
  }
}

await test("limits, clean environment and container arguments enforce the boundary", () => {
  const identity = containerIdentity();
  const limits = dockerLimits({
    cpuQuotaPercent: 250,
    memoryMaxBytes: 3 * GiB,
    tasksMax: 512,
  });
  assert.deepEqual(limits, {
    user: `${identity.uid}:${identity.gid}`,
    cpus: "2.50",
    memoryBytes: 3 * GiB,
    memorySwapBytes: 3 * GiB,
    pidsLimit: 512,
  });
  const env = cleanEnvironment({
    PATH: "/host/path",
    CODEX_HOME: "/root/.codex",
    ANTHROPIC_API_KEY: "secret",
    BB_RESOURCE_VITEST_WORKERS: "2",
    TURBO_CACHE_DIR: "/host/turbo",
    VITEST_FS_MODULE_CACHE_PATH: "/host/vitest",
  });
  assert.equal(env.CODEX_HOME, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.TURBO_CACHE_DIR, undefined);
  assert.equal(env.VITEST_FS_MODULE_CACHE_PATH, undefined);
  assert.equal(env.BB_RESOURCE_VITEST_WORKERS, "2");
  assert.equal(env.HOME, "/home/node");
  const invocation = planDockerInvocation({
    imageId: "sha256:image",
    nodeVersion: "22.22.0",
    workspace: "/tmp/workspace",
    outputsDir: "/tmp/outputs",
    homeDir: "/tmp/home",
    cacheDir: "/tmp/cache",
    limits,
    env,
    command: "node scripts/check.mjs",
    cwd: ".",
    name: "bb-ci-test",
    labels: { "bb.ci.head": "abc" },
    paths: { gitMounts: ["/repo/.git"] },
  });
  for (const expected of [
    "--user",
    `${identity.uid}:${identity.gid}`,
    "--cpus",
    "2.50",
    "--memory",
    String(3 * GiB),
    "--memory-swap",
    String(3 * GiB),
    "--pids-limit",
    "512",
    "--cap-drop",
    "ALL",
    "no-new-privileges",
  ]) {
    assert.ok(invocation.args.includes(expected), `missing ${expected}`);
  }
  for (const expected of [
    "target=/workspace",
    "target=/outputs",
    "source=/repo/.git,target=/repo/.git,readonly",
  ]) {
    assert.ok(
      invocation.args.some((arg) => arg.includes(expected)),
      `missing ${expected}`,
    );
  }
  assert.ok(!invocation.args.some((arg) => arg.includes("CODEX_HOME")));
  assert.ok(invocation.args.includes("pnpm_config_store_dir=/pnpm-store"));
  assert.ok(
    invocation.args.includes(
      "VITEST_FS_MODULE_CACHE_PATH=/vitest-cache/workspace",
    ),
  );
  assert.ok(
    invocation.args.some(
      (arg) =>
        arg.includes(
          `source=${vitestCacheDir("/tmp/cache", { imageId: "sha256:image", nodeVersion: "22.22.0" })}`,
        ) && arg.includes("target=/vitest-cache"),
    ),
  );
  assert.ok(
    !invocation.args.some((arg) => arg.startsWith("npm_config_store_dir=")),
  );
  assert.ok(!invocation.args.some((arg) => arg.startsWith("/tmp:rw,")));
  const errors = verifyContainerConfig(
    {
      Config: { User: "0:0", Env: ["CODEX_HOME=/root/.codex"] },
      HostConfig: {},
    },
    limits,
  );
  assert.equal(errors.ok, false);
  assert.ok(errors.errors.length >= 2);
});

await test("the image lock pins a digest and stays consistent with its Dockerfile", () => {
  const result = verifyImageLock({ repoRoot });
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.match(result.image.baseDigest, /^sha256:[a-f0-9]{64}$/u);
});

await test("bounded cache cleanup removes old entries and enforces a size cap", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-cache-prune-"));
  try {
    writeFileSync(join(root, "old"), "old");
    writeFileSync(join(root, "new"), "new");
    const old = new Date(Date.now() - 60 * 24 * 60 * 60_000);
    utimesSync(join(root, "old"), old, old);
    const aged = pruneCacheDir({ dir: root, maxAgeMs: 30 * 24 * 60 * 60_000 });
    assert.equal(aged.removed, 1);
    assert.equal(existsSync(join(root, "old")), false);
    writeFileSync(join(root, "large"), "x".repeat(64));
    const capped = pruneCacheDir({
      dir: root,
      maxBytes: 32,
      maxAgeMs: 365 * 24 * 60 * 60_000,
      minAgeMs: 0,
    });
    assert.ok(capped.removed >= 1);
    assert.ok(capped.freedBytes > 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("cache scan skips entries that disappear after listing and still prunes aged files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ci-cache-prune-race-"));
  try {
    const expired = join(root, "expired");
    const fresh = join(root, "fresh");
    const vanishedFile = join(root, "vanished-file");
    const vanishedDir = join(root, "vanished-dir");
    writeFileSync(expired, "old");
    writeFileSync(fresh, "new");
    writeFileSync(vanishedFile, "tmp");
    mkdirSync(vanishedDir);
    writeFileSync(join(vanishedDir, "entry"), "tmp");
    const old = new Date(Date.now() - 60 * 24 * 60 * 60_000);
    utimesSync(expired, old, old);

    const realReaddirSync = fs.readdirSync;
    let vanished = false;
    t.mock.method(fs, "readdirSync", (target, options) => {
      const entries = realReaddirSync(target, options);
      if (target === root && !vanished) {
        vanished = true;
        rmSync(vanishedFile, { force: true });
        rmSync(vanishedDir, { recursive: true, force: true });
      }
      return entries;
    });

    const result = pruneCacheDir({
      dir: root,
      maxAgeMs: 30 * 24 * 60 * 60_000,
      maxBytes: GiB,
    });
    assert.equal(vanished, true);
    assert.equal(result.removed, 1);
    assert.equal(existsSync(expired), false);
    assert.equal(existsSync(fresh), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("cache scan preserves non-ENOENT filesystem errors", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-cache-prune-err-"));
  try {
    const file = join(root, "not-a-dir");
    writeFileSync(file, "x");
    assert.throws(
      () => pruneCacheDir({ dir: file }),
      (error) => error?.code === "ENOTDIR",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("vitest cache dir is keyed by image ID and Node version and pruned by pruneDockerCaches", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-vitest-cache-"));
  try {
    const a = vitestCacheDir(root, {
      imageId: "sha256:111111111111",
      nodeVersion: "22.22.0",
    });
    const b = vitestCacheDir(root, {
      imageId: "sha256:222222222222",
      nodeVersion: "22.22.0",
    });
    const c = vitestCacheDir(root, {
      imageId: "sha256:111111111111",
      nodeVersion: "24.0.0",
    });
    assert.notEqual(a, b);
    assert.notEqual(a, c);
    assert.notEqual(b, c);
    assert.ok(a.startsWith(join(root, "vitest-cache")));
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    const oldFile = join(a, "stale-entry");
    const freshFile = join(b, "fresh-entry");
    writeFileSync(oldFile, "old");
    writeFileSync(freshFile, "fresh");
    const old = new Date(Date.now() - 30 * 24 * 60 * 60_000);
    utimesSync(oldFile, old, old);
    assert.equal(pruneDockerCaches(root), true);
    assert.equal(existsSync(oldFile), false);
    assert.equal(existsSync(freshFile), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("stale created containers are cleaned without touching live or foreign runs", () => {
  const calls = [];
  const execute = (command, args) => {
    calls.push([command, ...args]);
    if (args[0] === "ps") return { status: 0, stdout: "one\ntwo\nthree\n" };
    if (args[0] === "inspect") {
      const id = args.at(-1);
      return {
        status: 0,
        stdout:
          id === "one"
            ? "/workspace|false|2026-01-01T00:00:00Z"
            : id === "two"
              ? "/workspace|true|2026-01-01T00:00:00Z"
              : "/other|false|2026-01-01T00:00:00Z",
      };
    }
    return { status: 0, stdout: "" };
  };
  const removed = cleanupStaleContainers({
    repoRoot: "/workspace",
    run: execute,
    now: Date.parse("2026-01-02T00:00:00Z"),
  });
  assert.deepEqual(removed, ["one"]);
  assert.ok(calls.some((call) => call.includes("rm") && call.includes("one")));
  assert.ok(!calls.some((call) => call.includes("rm") && call.includes("two")));
});

await test("insufficient disk headroom refuses before launching work", () => {
  const root = mkdtempSync(join(tmpdir(), "ci-docker-disk-"));
  try {
    assert.throws(
      () =>
        checkDiskHeadroom({
          paths: [root],
          minimumBytes: Number.MAX_SAFE_INTEGER,
        }),
      /Insufficient disk headroom/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test(
  "a real container runs as non-root with a clean HOME, Git metadata, limits and cleanup",
  {
    skip: !dockerAvailable
      ? "Docker is unavailable"
      : image
        ? false
        : "Local CI image is not built",
  },
  () => {
    const identity = containerIdentity();
    const repo = repository();
    const linkedRoot = join(repo.root, "linked-worktree");
    git(repo.root, "worktree", "add", "--detach", linkedRoot, repo.headSha);
    const workspaceRoot = mkdtempSync(join(tmpdir(), "ci-docker-workspaces-"));
    const logPath = join(workspaceRoot, "command.log");
    const previousCodexHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = "/root/.codex";
    const paths = prepareWorkspace({
      repoRoot: linkedRoot,
      headSha: repo.headSha,
      root: workspaceRoot,
    });
    try {
      assert.ok(paths.gitMounts.length > 0);
      const run = createDockerRun({
        imageId: image.id,
        paths,
        limits: dockerLimits({
          cpuQuotaPercent: 100,
          memoryMaxBytes: 1024 ** 3,
          tasksMax: 256,
        }),
        cacheDir: workspaceRoot,
      });
      const result = runDockerCommand({
        run,
        command: "bash",
        args: [
          "-lc",
          [
            "printf 'uid=%s\\n' \"$(id -u)\"",
            "printf 'home=%s\\n' \"$HOME\"",
            "printf 'codex=%s\\n' \"${CODEX_HOME:-unset}\"",
            "printf 'head=%s\\n' \"$(git rev-parse HEAD)\"",
            "touch writable && printf 'writable=yes\\n'",
            "printf 'pids=%s\\n' \"$(cat /sys/fs/cgroup/pids.max 2>/dev/null || echo unknown)\"",
            "printf 'safe=%s\\n' \"$(env -u GIT_CONFIG_COUNT git config --global --get safe.directory)\"",
            "printf 'bun=%s\\n' \"$(command -v bun)\"",
          ].join("; "),
        ],
        logPath,
        timeoutMs: 60_000,
      });
      assert.equal(result.exitCode, 0);
      const output = readFileSync(logPath, "utf8");
      assert.equal(Number(output.match(/^uid=(\d+)$/mu)?.[1]), identity.uid);
      assert.match(output, /^home=\/home\/node$/mu);
      assert.match(output, /^codex=unset$/mu);
      assert.match(output, new RegExp(`^head=${repo.headSha}$`, "mu"));
      assert.match(output, /^writable=yes$/mu);
      assert.match(output, /^pids=256$/mu);
      assert.match(output, /^safe=\/workspace$/mu);
      assert.match(output, /^bun=\/opt\/bun\/bin\/bun$/mu);
    } finally {
      if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodexHome;
      cleanupWorkspace([paths.workspace, paths.outputsDir, paths.homeDir], {
        repoRoot: linkedRoot,
      });
      git(repo.root, "worktree", "remove", "--force", linkedRoot);
      assert.equal(existsSync(paths.workspace), false);
      rmSync(workspaceRoot, { recursive: true, force: true });
      rmSync(repo.root, { recursive: true, force: true });
    }
  },
);
