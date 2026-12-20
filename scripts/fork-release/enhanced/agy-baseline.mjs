import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyRecovery } from "./smoke.mjs";

export async function prepareBaseline(runtime, env, options = {}) {
  await mkdir(env.HOME, { recursive: true });
  if (options.verifyEnhanced !== false) await verifyRecovery(runtime, env);
  const peer = fileURLToPath(new URL("./agy-peer.mjs", import.meta.url));
  env.AGY_ACP_BASELINE_PEER = peer;
  const stateDir = env.AGY_ACP_STATE_DIR ?? join(env.HOME, ".agy-acp");
  await mkdir(stateDir, { recursive: true });
  await writeFile(join(stateDir, "baseline-peer"), peer + "\n");
}

export async function verifyBaseline(runtime, env, invoke) {
  const root = join(env.HOME, "project");
  await mkdir(root, { recursive: true });
  const bb = (...args) => JSON.parse(invoke("bb", [...args, "--json"]));
  const [machine] = bb("machine", "list");
  const project = bb(
    "project",
    "create",
    "--name",
    "Baseline",
    "--root",
    root,
    "--machine",
    machine.id,
  );
  execFileSync(
    process.execPath,
    [
      join(import.meta.dirname, "live.mjs"),
      project.id,
      machine.id,
      "acp-agy",
      "selected",
      "--fixture",
    ],
    {
      cwd: root,
      env: { ...env, PATH: join(runtime, "bin") + ":" + env.PATH },
      stdio: "inherit",
      timeout: 240000,
    },
  );
}
