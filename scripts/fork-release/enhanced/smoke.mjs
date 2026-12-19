import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile, cp } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";

export async function initialize(command, env) {
  const child = spawn(command, [], {
    env,
    timeout: 15000,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const closed = once(child, "close");
  try {
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      }) + "\n",
    );
    for await (const line of createInterface({ input: child.stdout })) {
      const response = JSON.parse(line);
      if (response.id === 1) return response.result;
    }
    throw new Error("No ACP initialize response from " + command);
  } finally {
    child.kill();
    await closed;
  }
}

export async function verifyPluginInstructions(directory) {
  const instructions = await readFile(join(directory, "README.md"), "utf8");
  for (const id of ["bookmarks"])
    assert.ok(instructions.includes(`bin/bb plugin install ${id}`), id);
}

export async function verifyEdition({
  runtime,
  manifest,
  invoke,
  env,
  restart,
}) {
  const list = () =>
    JSON.parse(invoke("bb", ["provider", "list", "--all", "--json"]));
  const providers = list();
  const agy = providers.find((p) => p.id === "acp-agy");
  const cursor = providers.find((p) => p.id === "acp-cursor-sdk");
  assert.deepEqual(
    providers.find((p) => p.id === "acp-antigravity").info.capabilities
      .permissionModes,
    ["accept-edits", "full"],
  );
  assert.deepEqual(
    providers.find((p) => p.id === "codex").info.capabilities.permissionModes,
    ["accept-edits", "auto", "full"],
  );
  if (manifest.platform !== "linux") {
    assert.equal(agy, undefined);
    assert.equal(cursor, undefined);
    return;
  }
  assert.equal(manifest.edition, "enhanced");
  assert.equal(
    execFileSync(
      join(runtime, "enhanced/bun"),
      ["-e", "console.log(process.arch)"],
      {
        env,
        encoding: "utf8",
      },
    ).trim(),
    manifest.arch,
  );
  assert.equal(invoke("bb", ["--version"]).trim(), manifest.updateVersion);
  const response = await fetch(
    new URL("/api/v1/system/version", env.BB_SERVER_URL),
  );
  assert.equal(response.status, 200);
  const version = await response.json();
  assert.equal(version.source, "github");
  assert.equal(version.currentVersion, manifest.updateVersion);
  assert.equal(version.upgradeCommand, "bb updates app apply");
  const status = JSON.parse(
    invoke("bb", ["updates", "app", "status", "--json"]),
  );
  assert.equal(status.support.mode, "fork");
  assert.equal(status.current.version, manifest.updateVersion);
  assert.deepEqual(
    manifest.adapters,
    JSON.parse(await readFile(join(runtime, "enhanced/versions.json"), "utf8")),
  );
  await verifyPluginInstructions(join(runtime, "enhanced"));
  assert.deepEqual(agy.info.capabilities.permissionModes, ["full"]);
  assert.deepEqual(cursor.info.capabilities.permissionModes, ["accept-edits"]);
  assert.equal(cursor.info.capabilities.supportsSessionRewind, true);
  assert.equal(
    JSON.parse(invoke("bb-cursor", ["status"])).status,
    "unauthenticated",
  );
  assert.equal(
    JSON.parse(invoke("bb-agy", ["status"])).status,
    "not_installed",
  );
  const capabilities = await initialize(join(runtime, "bin/bb-cursor"), env);
  assert.equal(
    capabilities.agentCapabilities.sessionCapabilities.fork._meta[
      "cursor-acp/checkpoint"
    ],
    true,
  );
  await verifyRecovery(runtime, env);
  invoke("bb", ["provider", "disable", "acp-cursor-sdk", "--json"]);
  const custom = JSON.stringify([
    { id: "agy", command: "custom-agy", displayName: "My AGY" },
  ]);
  invoke("bb", [
    "plugin",
    "config",
    "provider-acp",
    "set",
    "customAgents",
    custom,
    "--json",
  ]);
  await restart();
  const config = JSON.parse(
    invoke("bb", ["plugin", "config", "provider-acp", "--json"]),
  );
  assert.equal(config.values.customAgents, custom);
  assert.match(
    config.schema.customAgents.description,
    /switch to the bundled adapter/,
  );
  const current = list();
  assert.equal(current.find((p) => p.id === agy.id)?.displayName, "My AGY");
  assert.equal(current.find((p) => p.id === cursor.id)?.enabled, false);
}

export async function verifyRecovery(runtime, env) {
  const binary = join(env.HOME, "agy");
  const installed = join(env.HOME, "hook");
  const plugin = join(
    runtime,
    "enhanced/agy-launch/node_modules/antigravity-acp/plugin",
  );
  const command = join(runtime, "bin/bb-agy");
  const fake = {
    ...env,
    AGY_BIN: binary,
    FIXTURE_VERSION: "1.5.24",
    FIXTURE_HOOK: "enabled",
  };
  await cp(plugin, installed, { recursive: true });
  await writeFile(join(installed, "hooks.json"), "{}");
  await writeFile(
    binary,
    `#!/bin/sh
case "$1 $2" in
  "--version ") echo "$FIXTURE_VERSION";;
  "models ") echo 'model Model';;
  "plugin list")
    if [ "$FIXTURE_HOOK" = missing ]; then echo '[]'; exit 0; fi
    enabled=true
    if [ "$FIXTURE_HOOK" = disabled ]; then enabled=false; fi
    printf '[{"name":"agy-acp-steer","enabled":%s,"path":"%s/hook","hooks":["agy-acp-steer"]}]' "$enabled" "$HOME";;
  "plugin install")
    if [ "$FIXTURE_HOOK" = missing ]; then exit 1; fi
    /bin/cp "$3/hooks.json" "$HOME/hook/hooks.json";;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  const status = (action) =>
    JSON.parse(
      execFileSync(command, [action], { env: fake, encoding: "utf8" }),
    );
  const degraded = status("status");
  assert.equal(degraded.status, "ready");
  assert.match(degraded.statusMessage, /1.5.28.*repair/);
  const old = await initialize(command, fake);
  assert.deepEqual(old.agentCapabilities.sessionCapabilities.fork, {});
  assert.ok(!old._meta?.midTurnSteering);
  fake.FIXTURE_VERSION = "1.5.28";
  assert.equal(status("repair").statusMessage, null);
  const healthy = await initialize(command, fake);
  assert.equal(
    healthy.agentCapabilities.sessionCapabilities.fork._meta[
      "cursor-acp/checkpoint"
    ],
    true,
  );
  assert.equal(healthy._meta.midTurnSteering, true);
  const repaired = { ...fake };
  for (const hook of ["disabled", "missing"]) {
    fake.FIXTURE_HOOK = hook;
    const result = status("status");
    assert.equal(result.status, "ready");
    assert.match(result.statusMessage, /repair/);
    const capabilities = await initialize(command, fake);
    assert.ok(!capabilities._meta?.midTurnSteering);
    assert.equal(
      capabilities.agentCapabilities.sessionCapabilities.fork._meta[
        "cursor-acp/checkpoint"
      ],
      true,
    );
  }
  return repaired;
}
