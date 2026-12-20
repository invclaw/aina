import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { prepareBaseline, verifyBaseline } from "./agy-baseline.mjs";

const repoRoot = resolve(import.meta.dirname, "../../..");
const temp = await mkdtemp(join(tmpdir(), "bb-agy-source-baseline-"));
let child;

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
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("BB_")),
  );
  delete env.AGY_BIN;
  delete env.AGY_ACP_STATE_DIR;
  delete env.NODE_OPTIONS;
  env.HOME = join(temp, "home");
  env.BB_TELEMETRY = "false";
  env.NODE_ENV = "production";
  env.PATH = [join(temp, "bin"), env.PATH].filter(Boolean).join(":");
  const cli = join(repoRoot, "apps", "cli", "dist", "index.js");
  await mkdir(join(temp, "bin"), { recursive: true });
  await writeFile(
    join(temp, "bin", "bb"),
    `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`,
    { mode: 0o755 },
  );
  await prepareBaseline(repoRoot, env, { verifyEnhanced: false });

  const serverPort = await freePort();
  const hostDaemonPort = await freePort();
  const startEnv = { ...env };
  delete startEnv.BB_SERVER_URL;
  const serverUrl = `http://127.0.0.1:${serverPort}`;
  child = spawn(
    process.execPath,
    [
      "--conditions=source",
      "--import",
      "tsx",
      "scripts/start-bb.mjs",
      "--data-dir",
      join(temp, "data"),
      "--server-bind-host",
      "127.0.0.1",
      "--server-port",
      String(serverPort),
      "--host-daemon-port",
      String(hostDaemonPort),
    ],
    { cwd: repoRoot, env: startEnv, detached: true, stdio: "inherit" },
  );
  const deadline = Date.now() + 300_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    try {
      const [server, daemon] = await Promise.all([
        fetch(`${serverUrl}/health`, { signal: AbortSignal.timeout(2_000) }),
        fetch(`http://127.0.0.1:${hostDaemonPort}/health`, {
          signal: AbortSignal.timeout(2_000),
        }),
      ]);
      if (server.ok && daemon.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((done) => setTimeout(done, 500));
  }
  if (!ready) throw new Error("Source BB did not become ready");
  env.BB_SERVER_URL = serverUrl;

  const invoke = (bin, args = []) =>
    execFileSync(join(temp, "bin", bin), args, {
      cwd: repoRoot,
      env,
      encoding: "utf8",
      timeout: 155_000,
      maxBuffer: 8_000_000,
    });
  const machineDeadline = Date.now() + 60_000;
  while (Date.now() < machineDeadline) {
    const machines = JSON.parse(invoke("bb", ["machine", "list", "--json"]));
    if (machines.some((machine) => machine.status === "connected")) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  await verifyBaseline(repoRoot, env, invoke);
  process.stdout.write("Source AGY deterministic baseline passed\n");
} finally {
  if (child !== undefined && child.exitCode === null) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  }
  if (process.env.BB_KEEP_SOURCE_BASELINE !== "1")
    await rm(temp, { recursive: true, force: true });
  else console.error(`Kept source baseline directory: ${temp}`);
}
