import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { initialize, verifyRecovery } from "./smoke.mjs";

export async function prepareBaseline(runtime, env) {
  await mkdir(env.HOME, { recursive: true });
  const bin = join(runtime, "enhanced/antigravity-acp/bin");
  await mkdir(bin, { recursive: true });
  await rm(join(bin, "agy"), { force: true });
  const repaired = await verifyRecovery(runtime, env);
  await mkdir(bin, { recursive: true });
  await writeFile(
    join(bin, "agy"),
    `#!/bin/sh\nexport FIXTURE_VERSION=1.5.24 FIXTURE_HOOK=missing\nexec "$AGY_BIN" "$@"\n`,
    { mode: 0o755, flag: "wx" },
  );
  const probe = await initialize(join(runtime, "bin/bb-agy"), repaired);
  const checkpoint =
    probe.agentCapabilities.sessionCapabilities.fork?._meta?.[
      "cursor-acp/checkpoint"
    ] === true;
  const steering = probe._meta?.midTurnSteering === true;
  console.log("Private CLI conflict check", {
    configured: repaired.FIXTURE_VERSION,
    checkpoint,
    steering,
  });
  assert.equal(checkpoint, true);
  assert.equal(steering, true);
  await rm(bin, { recursive: true, force: true });
  const peer = fileURLToPath(new URL("./agy-peer.mjs", import.meta.url));
  for (const path of [join(runtime, "bin/bb-agy"), join(env.PATH, "agy")]) {
    await writeFile(
      path,
      `#!/bin/sh\nexec "${runtime}/bin/node" "${peer}" "$@"\n`,
      { mode: 0o755 },
    );
  }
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
  for (const provider of ["acp-antigravity", "acp-agy"]) {
    execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, "live.mjs"),
        project.id,
        machine.id,
        provider,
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
}
