import {
  verifyEdition,
  verifyAntigravity,
  verifyEmbeddedAdapter,
  verifySavedProfiles,
} from "./enhanced/smoke.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  mkdir,
  symlink,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const [archiveArg] = process.argv.slice(2);
if (!archiveArg)
  throw new Error("Usage: node smoke-runtime.mjs <archive.tar.gz>");
const archive = resolve(archiveArg);
const temp = await mkdtemp(join(tmpdir(), "bb-fork-smoke-"));
let child;
let output = "";

async function freePort() {
  const server = createServer();
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  const port = server.address().port;
  await new Promise((done, reject) =>
    server.close((error) => (error ? reject(error) : done())),
  );
  return port;
}

try {
  const expectedHash = (await readFile(`${archive}.sha256`, "utf8")).split(
    " ",
  )[0];
  const hash = createHash("sha256")
    .update(await readFile(archive))
    .digest("hex");
  if (hash !== expectedHash) throw new Error("Archive checksum mismatch");
  execFileSync("tar", ["-xzf", archive, "-C", temp]);
  const entries = await readdir(temp);
  if (entries.length !== 1) throw new Error("Expected one runtime directory");
  let runtime = join(temp, entries[0]);
  const manifest = JSON.parse(
    await readFile(join(runtime, "release.json"), "utf8"),
  );
  if (manifest.platform !== process.platform || manifest.arch !== process.arch)
    throw new Error("Runtime platform mismatch");
  const name = `bb-${manifest.tag}-${manifest.platform}-${manifest.arch}`;
  if (entries[0] !== name || !archive.endsWith(`/${name}.tar.gz`))
    throw new Error(
      "Runtime archive and install directory must match the release",
    );
  await verifyEmbeddedAdapter(runtime);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("BB_") &&
        !["NODE_OPTIONS", "NODE_PATH", "DATA_DIR"].includes(key),
    ),
  );
  delete env.CURSOR_API_KEY;
  delete env.AGY_BIN;
  env.HOME = join(temp, "home");
  env.BB_TELEMETRY = "false";
  env.npm_config_offline = "true";
  env.npm_config_logs_max = "0";
  env.PATH = join(temp, "tools");
  await mkdir(env.PATH);
  for (const tool of [
    "sh",
    "bash",
    "dirname",
    "uname",
    "env",
    "cat",
    "readlink",
    "which",
    "ps",
    "id",
    "pwd",
    "ls",
    "mkdir",
    "rm",
    "tar",
    "gzip",
  ]) {
    await symlink("/usr/bin/" + tool, join(env.PATH, tool));
  }
  env.npm_config_registry = "http://127.0.0.1:1";
  env.GIT_ALLOW_PROTOCOL = "file";
  const invoke = (bin, args = [], timeout = 30_000) =>
    execFileSync(join(runtime, "bin", bin), args, {
      cwd: temp,
      env,
      encoding: "utf8",
      timeout,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const runtimeNode = invoke("node", ["--version"]).trim();
  if (runtimeNode !== manifest.node)
    throw new Error("Bundled Node version mismatch");
  for (const bin of ["aina", "bb", "bb-app", "bb-server", "bb-host-daemon"])
    invoke(bin, ["--help"]);
  const linux = manifest.platform === "linux";
  if (linux) {
    env.FORK_SMOKE_RELEASE = JSON.stringify({
      archive,
      metadata: {
        tag_name: manifest.tag,
        draft: false,
        prerelease: false,
        assets: [
          {
            name: basename(archive),
            size: (await stat(archive)).size,
            digest: "sha256:" + hash,
          },
        ],
      },
      candidate: join(temp, "data/fork-versions", manifest.updateVersion),
      failure: join(temp, "fail-once"),
    });
    env.NODE_OPTIONS =
      "--import=" +
      new URL("../test-fixtures/linux-update.mjs", import.meta.url).href;
  }
  let daemonPort;
  async function start() {
    const serverPort = await freePort();
    daemonPort = await freePort();
    while (serverPort === daemonPort) daemonPort = await freePort();
    env.BB_SERVER_URL = `http://127.0.0.1:${serverPort}`;
    child = spawn(
      join(runtime, "bin/bb-app"),
      [
        "--data-dir",
        join(temp, "data"),
        "--server-port",
        String(serverPort),
        "--host-daemon-port",
        String(daemonPort),
      ],
      { cwd: temp, env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => (output += error.message));
    await waitReady();
  }
  async function waitReady() {
    const deadline = Date.now() + 120_000;
    let ready = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw new Error(`Runtime exited early\n${output}`);
      try {
        const server = await fetch(`${env.BB_SERVER_URL}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        const daemon = await fetch(`http://127.0.0.1:${daemonPort}/health`, {
          signal: AbortSignal.timeout(2000),
        });
        if (server.ok && daemon.ok) {
          const { plugins } = JSON.parse(
            invoke("bb", ["plugin", "list", "--json"]),
          );
          if (
            ["provider-acp", "provider-codex", "automations"].every((id) =>
              plugins.some(
                (plugin) => plugin.id === id && plugin.status === "running",
              ),
            )
          ) {
            ready = true;
            break;
          }
        }
      } catch {}
      await new Promise((done) => setTimeout(done, 500));
    }
    if (!ready)
      throw new Error(
        `Runtime health or builtin plugin check timed out\n${output}`,
      );
  }
  const baseline = process.argv.includes("--agy-baseline")
    ? await import("./enhanced/agy-baseline.mjs")
    : null;
  if (baseline) {
    delete env.AGY_ACP_STATE_DIR;
    await baseline.prepareBaseline(runtime, env);
  }
  await start();
  async function restart() {
    await stop();
    const next = join(temp, "Updated BB");
    await rename(runtime, next);
    runtime = next;
    await start();
  }
  if (baseline) {
    await baseline.verifyBaseline(runtime, env, invoke);
  } else {
    await verifyEdition({ runtime, manifest, invoke, env, restart });
  }
  if (linux && !baseline) {
    await stop();
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(temp, "data", "bb.db"));
    try {
      assert.equal(
        db
          .prepare("DELETE FROM app_settings_values WHERE key = ?")
          .run("pluginSuccession:antigravity-v1").changes,
        1,
      );
    } finally {
      db.close();
    }
    const old = manifest.version + "-fork.20000101.1";
    await writeFile(
      join(runtime, "release.json"),
      JSON.stringify({
        ...manifest,
        source: "0".repeat(40),
        tag: "fork-v" + manifest.version + "-20000101.1",
        updateVersion: old,
      }),
    );
    await start();
    const status = () =>
      JSON.parse(invoke("bb", ["updates", "app", "status", "--json"]));
    const apply = () =>
      invoke(
        "bb",
        ["updates", "app", "apply", "--when-idle", "--json"],
        180000,
      );
    const before = status();
    assert.equal(before.current.version, old);
    assert.equal(before.available.version, manifest.updateVersion);
    await writeFile(join(temp, "fail-once"), "");
    assert.throws(apply, { status: 1 });
    await waitReady();
    const restored = status();
    assert.equal(restored.lastResult.outcome, "failed");
    assert.equal(restored.lastResult.phase, "startup");
    assert.equal(restored.current.version, old);
    assert.equal(restored.available.version, manifest.updateVersion);
    const updated = JSON.parse(apply());
    assert.equal(updated.lastResult.outcome, "updated");
    assert.equal(updated.current.version, manifest.updateVersion);
    await waitReady();
    await stop();
    await start();
    const current = status();
    assert.equal(current.current.version, manifest.updateVersion);
    assert.equal(current.available, null);
    const response = await fetch(
      new URL("/api/v1/system/version", env.BB_SERVER_URL),
    );
    assert.equal((await response.json()).currentCommit, manifest.source);
    const providers = JSON.parse(
      invoke("bb", ["provider", "list", "--all", "--json"]),
    );
    assert.equal(
      providers.find((p) => p.id === "acp-cursor-sdk").enabled,
      false,
    );
    assert.equal(verifyAntigravity(providers).available, true);
    verifySavedProfiles(invoke, providers);
    const config = JSON.parse(
      invoke("bb", ["plugin", "config", "bb--provider-antigravity", "--json"]),
    );
    assert.equal(config.values.stateDir, join(env.HOME, "old-state"));
    console.log("Linux rollback, retry and restart passed", manifest.tag);
  }
  process.stdout.write(
    `${baseline ? "AGY fixture baseline" : "Standalone runtime"} passed: ${manifest.tag} ${manifest.platform}-${manifest.arch} ${manifest.source}\n`,
  );
} finally {
  await stop();
  await rm(temp, { recursive: true, force: true, maxRetries: 5 });
}

async function stop() {
  if (child?.pid) {
    const exit = new Promise((done) => child.once("close", done));
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    await Promise.race([
      exit,
      new Promise((done) => setTimeout(done, 5000).unref()),
    ]);
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  }
  child = undefined;
}
