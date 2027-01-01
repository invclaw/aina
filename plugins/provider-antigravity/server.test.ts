import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import antigravity from "./server.js";

it("offers Antigravity independently with full native skill roots, manual compaction, reasoning controls, Full access, auth hints, and branding", async () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: "bb--provider-antigravity",
  });
  await antigravity(bb);
  expect(harness.registrations.providerRegistrations).toMatchObject([
    {
      id: "acp-agy",
      displayName: "Antigravity",
      family: "acp",
      icon: "./icons/antigravity.svg",
      strings: {
        signInHint: "Run `agy login` on the machine to sign in.",
        expiredHint:
          "Your Antigravity session expired. Run `agy login` on the machine to sign in.",
        installUrl: "https://antigravity.google/docs/cli",
        iconTint: { light: "#3186FF", dark: "#60A5FA" },
      },
      experimental_nativeSkillRoots: {
        user: [
          { path: ".gemini/config/skills" },
          { path: ".gemini/skills" },
          { path: ".agents/skills" },
        ],
        project: [
          { path: ".agents/skills", ancestors: true },
          { path: ".agent/skills", ancestors: true },
        ],
      },
      experimental_resolvesNativeRoots: true,
      experimental_bridgeOptions: { acpDialect: "agy" },
      capabilities: {
        permissionModes: ["full"],
        supportsManualCompaction: true,
        supportsServiceTier: false,
        fork: "checkpoint",
        experimental_strictHistoricalFork: true,
        experimental_supportsSessionImport: true,
        reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],
      },
      maintenance: { health: true, usage: true, installation: false },
    },
  ]);
  await harness.setSettings({
    cliPath: "/custom/agy",
    accountHome: "/old/account",
    stateDir: "/old/state",
    conversationsDir: "/old/history",
  });
  expect(harness.registrations.providerRegistrations.at(-1)).toMatchObject({
    experimental_bridgeOptions: {
      acpLaunchSpec: {
        requireRestore: true,
        env: {
          AGY_BIN: "/custom/agy",
          HOME: "/old/account",
          AGY_ACP_STATE_DIR: "/old/state",
          AGY_CONVERSATIONS_DIR: "/old/history",
        },
      },
    },
  });
});

const healthyDiagnostic = {
  status: "ready",
  statusMessage: null,
  resolution: {
    ok: true,
    path: "/custom/agy",
    source: "explicit",
    configuredPath: "/custom/agy",
  },
  executablePath: "/custom/agy",
  executableSource: "explicit",
  configuredPath: "/custom/agy",
  installedVersion: "1.6.1",
  baselineVersion: "1.5.28",
  meetsBaseline: true,
  outdated: false,
  loginCommand: "/custom/agy login",
  capabilities: {
    chat: { available: true, reason: null },
    tipFork: { available: true, reason: null },
    checkpointFork: { available: true, reason: null },
    steering: { available: true, reason: null },
    scheduling: { available: true, reason: null },
  },
  forkProbe: null,
  hookProbe: { available: true, status: "ready", entry: null, reason: null },
  modelsProbe: { ok: true, authenticated: true, models: [], reason: null },
  adapter: {
    available: true,
    version: "1.2.0",
    entry: "/opt/bb/antigravity-acp/agy-entry.mjs",
    hookBundleDir: "/opt/bb/antigravity-acp/plugin",
    reason: null,
    fix: null,
    runtime: {
      kind: "node",
      nodeVersion: "24.22.1",
      electronVersion: null,
      platform: "linux",
      arch: "x64",
      execPath: "/opt/bb/bin/node",
      sqlite: { available: true, version: "3.53.4", reason: null },
    },
  },
};

it("returns the same host diagnostic through RPC and CLI and applies a selected path to launches", async () => {
  const calls: Array<{ action: string; env: Record<string, string> }> = [];
  const { bb, harness } = createFakePluginHost({
    pluginId: "bb--provider-antigravity",
    sdk: {
      hosts: {
        list: () => [{ id: "host-1", name: "Host", status: "connected" }],
      },
    },
    experimental_callHostRpc: (call) => {
      calls.push(call.input as { action: string; env: Record<string, string> });
      return healthyDiagnostic;
    },
  });
  await antigravity(bb);
  const rpcResult = await harness.callRpc("redetect", {});
  const cliResult = await harness.registrations.cli!.run(
    ["redetect", "--json"],
    {},
  );
  expect(JSON.parse(cliResult.stdout ?? "")).toEqual(rpcResult);
  await harness.callRpc("setPath", { path: "/custom/agy" });
  expect(calls.at(-1)).toEqual({
    action: "redetect",
    env: { AGY_BIN: "/custom/agy" },
  });
  expect(harness.registrations.providerRegistrations.at(-1)).toMatchObject({
    experimental_bridgeOptions: {
      acpLaunchSpec: { env: { AGY_BIN: "/custom/agy" } },
    },
  });
});

it("keeps degraded and repaired diagnostics consistent and rejects invalid explicit paths", async () => {
  const degraded = {
    ...healthyDiagnostic,
    status: "unknown",
    statusMessage: "Explicit AGY path is not executable.",
    resolution: {
      ok: false,
      kind: "invalid_explicit",
      reason: "not_executable",
      configuredPath: "/broken/agy",
      message: "not executable",
    },
    executablePath: null,
    executableSource: null,
    configuredPath: "/broken/agy",
    capabilities: Object.fromEntries(
      Object.keys(healthyDiagnostic.capabilities).map((key) => [
        key,
        { available: false, reason: "Explicit AGY path is not executable." },
      ]),
    ),
    hookProbe: null,
    modelsProbe: null,
  };
  const repaired = {
    ...healthyDiagnostic,
    hookProbe: {
      available: true,
      status: "ready",
      entry: null,
      reason: null,
      repair: "repaired",
    },
  };
  const { bb, harness } = createFakePluginHost({
    pluginId: "bb--provider-antigravity",
    sdk: {
      hosts: {
        list: () => [{ id: "host-1", name: "Host", status: "connected" }],
      },
    },
    experimental_callHostRpc: (call) =>
      (call.input as { action: string }).action === "repair"
        ? repaired
        : degraded,
  });
  await antigravity(bb);
  const degradedRpc = await harness.callRpc("status", {});
  const degradedCli = await harness.registrations.cli!.run(
    ["status", "--json"],
    {},
  );
  expect(JSON.parse(degradedCli.stdout ?? "")).toEqual(degradedRpc);
  await expect(
    harness.callRpc("setPath", { path: "relative/agy" }),
  ).rejects.toThrow("absolute");
  const repairedRpc = await harness.callRpc("repair", {});
  const repairedCli = await harness.registrations.cli!.run(
    ["repair", "--json"],
    {},
  );
  expect(JSON.parse(repairedCli.stdout ?? "")).toEqual(repairedRpc);
  expect((repairedRpc as typeof repaired).hookProbe.repair).toBe("repaired");
});
