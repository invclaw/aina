import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyRecovery } from "./smoke.mjs";

export async function prepareBaseline(runtime, env) {
  await mkdir(env.HOME, { recursive: true });
  await verifyRecovery(runtime, env);
  const peer = fileURLToPath(new URL("./agy-peer.mjs", import.meta.url));
  await writeFile(
    join(runtime, "bin/bb-agy"),
    `#!/bin/sh\nexec "${runtime}/bin/node" "${peer}" "$@"\n`,
    { mode: 0o755 },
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
