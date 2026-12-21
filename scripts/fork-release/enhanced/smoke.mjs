import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile, writeFile, cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const savedProfiles = [
  {
    id: "work",
    command: "custom-work",
    displayName: "Work",
    env: { PROFILE: "work" },
  },
  {
    id: "antigravity",
    command: "agy",
    args: ["acp"],
    displayName: "Old account",
  },
];

export function verifySavedProfiles(invoke, providers) {
  const config = JSON.parse(
    invoke("bb", ["plugin", "config", "provider-acp", "--json"]),
  );
  assert.deepEqual(JSON.parse(config.values.customAgents), savedProfiles);
  assert.equal(providers.find((p) => p.id === "acp-work")?.displayName, "Work");
  assert.ok(!providers.some((p) => p.id === "acp-antigravity"));
}

export function verifyAntigravity(providers) {
  const matches = providers.filter(
    (p) => p.id === "acp-agy" || /antigravity/i.test(p.displayName),
  );
  assert.deepEqual(
    matches.map((p) => [p.id, p.pluginId, p.displayName]),
    [["acp-agy", "bb--provider-antigravity", "Antigravity"]],
  );
  return matches[0];
}

export async function verifyEmbeddedAdapter(runtime) {
  const enhancedDir = join(runtime, "enhanced", "antigravity-acp");
  if (!existsSync(join(enhancedDir, "agy-entry.mjs"))) return false;
  const pluginDist = join(
    runtime,
    "node_modules",
    "bb-app",
    "server",
    "dist",
    "builtin-plugins",
    "provider-antigravity",
    "dist",
  );
  const hostPath = join(pluginDist, "host.js");
  const builtDir = join(pluginDist, "antigravity-acp");
  const host = await readFile(hostPath, "utf8");
  const marker = "/*BB_AGY_ASSETS:";
  const start = host.lastIndexOf(marker);
  assert.ok(start >= 0, "provider-antigravity host.js has no embedded adapter");
  const end = host.indexOf("*/", start + marker.length);
  assert.ok(
    end > start + marker.length,
    "provider-antigravity host.js has a malformed embedded adapter",
  );
  const assets = JSON.parse(host.slice(start + marker.length, end));
  for (const [relativePath, encoded] of Object.entries(assets)) {
    if (relativePath === "usage.mjs") continue;
    const expectedPath = join(builtDir, relativePath);
    assert.ok(
      existsSync(expectedPath),
      `embedded adapter file is missing from the built plugin adapter: ${relativePath}`,
    );
    const expected = await readFile(expectedPath);
    assert.equal(
      encoded,
      expected.toString("base64"),
      `provider-antigravity embedded adapter differs from the built plugin adapter: ${relativePath}`,
    );
  }
  assert.ok(
    Object.keys(assets).some((relativePath) =>
      relativePath.startsWith("chunks/adapter-"),
    ),
    "provider-antigravity embedded adapter has no adapter chunk",
  );
  return true;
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
  const cursor = providers.find((p) => p.id === "acp-cursor-sdk");
  assert.deepEqual(
    providers.find((p) => p.id === "codex").info.capabilities.permissionModes,
    ["accept-edits", "auto", "full"],
  );
  if (manifest.platform !== "linux") {
    assert.equal(
      providers.find((p) => p.id === "acp-agy")?.available ?? false,
      false,
    );
    assert.equal(cursor, undefined);
    return;
  }
  assert.equal(manifest.edition, "enhanced");
  assert.equal(
    execFileSync(join(runtime, "bin/node"), ["-p", "process.arch"], {
      env,
      encoding: "utf8",
    }).trim(),
    manifest.arch,
  );
  assert.equal(existsSync(join(runtime, "enhanced/bun")), false);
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
  assert.equal("agy" in manifest.adapters, false);
  assert.equal("plugins" in manifest.adapters, false);
  for (const notice of [
    "ANTIGRAVITY-ACP-LICENSE",
    "ANTIGRAVITY-ACP-NOTICE",
    "BB-PLUGINS-LICENSE",
  ]) {
    assert.ok(
      (await readFile(join(runtime, "enhanced", notice), "utf8")).length > 0,
      notice,
    );
  }
  await verifyPluginInstructions(join(runtime, "enhanced"));
  const agy = verifyAntigravity(providers);
  assert.ok(agy.logoUrl);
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
  await verifyPackagedConversation({ runtime, env, invoke });
  invoke("bb", ["provider", "disable", "acp-cursor-sdk", "--json"]);
  const custom = JSON.stringify(savedProfiles);
  invoke("bb", [
    "plugin",
    "config",
    "provider-acp",
    "set",
    "customAgents",
    custom,
    "--json",
  ]);
  invoke("bb", ["plugin", "disable", agy.pluginId, "--json"]);
  await restart();
  const current = list();
  verifySavedProfiles(invoke, current);
  const disabled = verifyAntigravity(current);
  assert.equal(disabled.pluginEnabled, false);
  assert.equal(disabled.available, false);
  invoke("bb", ["provider", "enable", agy.id, "--json"]);
  assert.equal(verifyAntigravity(list()).available, true);
  assert.equal(current.find((p) => p.id === cursor.id)?.enabled, false);
  invoke("bb", [
    "plugin",
    "config",
    "provider-acp",
    "set",
    "customAgents",
    JSON.stringify([
      ...savedProfiles,
      {
        id: "agy",
        command: "bun",
        args: ["/old/agy-entry.mjs"],
        displayName: "Manual",
        env: { AGY_ACP_STATE_DIR: join(env.HOME, "old-state") },
      },
    ]),
    "--json",
  ]);
}

export async function verifyRecovery(runtime, env) {
  const binary = join(env.HOME, "agy");
  const installed = join(env.HOME, "hook");
  const plugin = join(runtime, "enhanced/antigravity-acp/plugin");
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
    if [ "$FIXTURE_HOOK" = missing ] || [ "$FIXTURE_VERSION" = 1.5.24 ]; then echo 'fixture disk full' >&2; exit 1; fi
    /bin/cp "$3/hooks.json" "$HOME/hook/hooks.json";;
  "acp ")
    read -r _line
    printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n' "$FIXTURE_VERSION";;
  *) exit 1;;
esac
`,
    { mode: 0o755 },
  );
  const status = (action) =>
    JSON.parse(
      execFileSync(command, [action], { env: fake, encoding: "utf8" }),
    );
  const degraded = status("repair");
  assert.equal(degraded.status, "ready");
  assert.match(degraded.statusMessage, /1.5.28.*fixture disk full.*repair/);
  assert.equal(degraded.capabilities.chat.available, true);
  assert.equal(degraded.capabilities.scheduling.available, false);
  const old = await initialize(command, fake);
  assert.deepEqual(old.agentCapabilities.sessionCapabilities.fork, {});
  assert.ok(!old._meta?.midTurnSteering);
  fake.FIXTURE_VERSION = "1.5.28";
  const recovered = status("repair");
  assert.equal(recovered.hookProbe.repair, "repaired");
  assert.equal(recovered.capabilities.scheduling.available, true);
  assert.equal(status("status").statusMessage, null);
  const healthy = await initialize(command, fake);
  assert.equal(
    healthy.agentCapabilities.sessionCapabilities.fork._meta[
      "cursor-acp/checkpoint"
    ],
    true,
  );
  assert.equal(healthy._meta.midTurnSteering, true);
  const repaired = { ...fake };
  const privateBin = join(runtime, "enhanced/antigravity-acp/bin");
  await mkdir(privateBin, { recursive: true });
  await writeFile(
    join(privateBin, "agy"),
    `#!/bin/sh\nexport FIXTURE_VERSION=1.5.24 FIXTURE_HOOK=missing\nexec "$AGY_BIN" "$@"\n`,
    { mode: 0o755 },
  );
  try {
    const withStalePrivate = await initialize(command, repaired);
    assert.equal(
      withStalePrivate.agentCapabilities.sessionCapabilities.fork._meta[
        "cursor-acp/checkpoint"
      ],
      true,
    );
    assert.equal(withStalePrivate._meta.midTurnSteering, true);
  } finally {
    await rm(privateBin, { recursive: true, force: true });
  }
  for (const hook of ["disabled", "missing"]) {
    fake.FIXTURE_HOOK = hook;
    assert.equal(status("status").hookProbe.status, hook);
    const result = status("repair");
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
}

export async function verifyPackagedConversation({ runtime, env, invoke }) {
  const fixtureScript = fileURLToPath(
    new URL("./agy-cli-fixture.mjs", import.meta.url),
  );
  const agyShim = join(env.PATH, "agy");
  const hookDir = join(env.HOME, "hook");
  const projectRoot = join(env.HOME, "packaged-agy-project");
  await rm(hookDir, { recursive: true, force: true });
  await rm(join(env.HOME, ".agy-acp"), { recursive: true, force: true });
  await mkdir(projectRoot, { recursive: true });
  await writeFile(
    agyShim,
    `#!/bin/sh\nexec "${runtime}/bin/node" "${fixtureScript}" "$@"\n`,
    { mode: 0o755 },
  );
  try {
    const status = JSON.parse(invoke("bb-agy", ["repair"]));
    assert.equal(status.status, "ready");
    assert.equal(status.statusMessage, null);

    const bb = (...args) => JSON.parse(invoke("bb", [...args, "--json"]));
    const [machine] = bb("machine", "list");
    const project = bb(
      "project",
      "create",
      "--name",
      "Packaged AGY",
      "--root",
      projectRoot,
      "--machine",
      machine.id,
    );
    const models = bb("provider", "models", "acp-agy", "--machine", machine.id);
    assert.ok(
      models.some((entry) => entry.model === "selected"),
      "Packaged bb-agy should expose fixture models",
    );

    const { createBBSdk } = await import(
      pathToFileURL(join(runtime, "node_modules/bb-app/dist/index.js"))
    );
    const sdk = createBBSdk({
      baseUrl: env.BB_SERVER_URL,
      fetch(input, init) {
        const headers = new Headers(init?.headers);
        headers.set("connection", "close");
        return fetch(input, { ...init, headers });
      },
    });
    const log = (id) => bb("thread", "log", id, "--all");
    const replies = (events) =>
      events
        .filter(
          (event) =>
            event.type === "item/completed" &&
            event.data.item.type === "agentMessage",
        )
        .map((event) => event.data.item.text);
    const finish = (id) => {
      invoke("bb", ["thread", "wait", id, "--timeout", "120s"]);
      const events = log(id);
      const last = events.findLast((event) => event.type === "turn/completed");
      assert.equal(last?.data?.status, "completed", id);
      const previous = events.findLast(
        (event) => event.type === "turn/completed" && event.seq < last.seq,
      );
      const reply = replies(
        events.filter(
          (event) => event.seq > (previous?.seq ?? -1) && event.seq < last.seq,
        ),
      ).at(-1);
      assert.ok(reply, `No reply in ${id}`);
      return { last, reply };
    };

    for (const generic of [true, false]) {
      if (!generic) await sdk.plugins.disable({ pluginId: "provider-acp" });
      const catalog = await sdk.providers.catalog();
      assert.equal(
        catalog.find((p) => p.id === "acp-cursor")?.pluginEnabled,
        generic,
      );
      verifyAntigravity(catalog);
      const first = randomBytes(5).toString("hex").toUpperCase();
      const second = randomBytes(5).toString("hex").toUpperCase();
      const { id } = bb(
        "thread",
        "spawn",
        "--project",
        project.id,
        "--machine",
        machine.id,
        "--provider",
        "acp-agy",
        "--model",
        "selected",
        "--prompt",
        `Remember token ${first}.`,
      );
      const turn1 = finish(id);
      assert.ok(turn1.reply.includes(first), id);
      assert.ok(turn1.last.data.providerCheckpointId, id);

      bb("thread", "tell", id, `Remember token ${second}.`, "--mode", "auto");
      const turn2 = finish(id);
      assert.ok(turn2.reply.includes(second), id);

      bb("thread", "stop", id);
      bb("thread", "tell", id, "List remembered tokens.", "--mode", "auto");
      const resumed = finish(id);
      assert.ok(
        resumed.last.seq > turn2.last.seq &&
          resumed.reply.includes(first) &&
          resumed.reply.includes(second),
        `Packaged acp-agy resume failed to recall both tokens for ${id}: ${resumed.reply}`,
      );
      console.log(
        "Verified packaged workspace acp-agy conversation and resume",
        id,
        first,
        second,
      );
      const token = randomBytes(5).toString("hex").toUpperCase();
      const thread = await sdk.threads.spawn({
        projectId: project.id,
        providerId: "acp-agy",
        model: "selected",
        permissionMode: "full",
        environment: {
          type: "host",
          hostId: machine.id,
          workspace: { type: "unmanaged", path: null },
        },
        prompt: `Remember token ${token}.`,
      });
      assert.equal(thread.providerId, "acp-agy");
      const initial = finish(thread.id);
      assert.ok(initial.reply.includes(token));
      await sdk.threads.stop({ threadId: thread.id });
      await sdk.threads.send({
        threadId: thread.id,
        input: [{ type: "text", text: "List remembered tokens." }],
        mode: "auto",
      });
      const continued = finish(thread.id);
      assert.ok(
        continued.last.seq > initial.last.seq &&
          continued.reply.includes(token),
      );
      console.log("Verified SDK conversation and resume", thread.id, {
        generic,
      });
    }
    await sdk.plugins.enable({ pluginId: "provider-acp" });
  } finally {
    await rm(agyShim, { force: true });
    await rm(hookDir, { recursive: true, force: true });
  }
}
