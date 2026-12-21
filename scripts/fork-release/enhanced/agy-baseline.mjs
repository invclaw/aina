import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyRecovery } from "./smoke.mjs";

export async function prepareBaseline(runtime, env, options = {}) {
  await mkdir(env.HOME, { recursive: true });
  const hasEnhanced = existsSync(
    join(runtime, "enhanced", "antigravity-acp", "agy-entry.mjs"),
  );
  if (options.verifyEnhanced !== false) {
    if (hasEnhanced) {
      await verifyRecovery(runtime, env);
    } else {
      console.log(
        "Enhanced assets are absent; skipping enhanced recovery and using the ordinary package launch path.",
      );
    }
  }
  env.AGY_ACP_BASELINE_PEER = fileURLToPath(
    new URL("./agy-peer.mjs", import.meta.url),
  );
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
