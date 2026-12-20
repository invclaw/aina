import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it, vi } from "vitest";
import type { ProviderBridgeEntry } from "@get-bb/plugin-sdk/provider-bridge";

const executeHostFile = vi.fn(async (_command: string, args: string[]) => {
  if (args[0]?.endsWith("usage.mjs")) {
    return {
      stdout: JSON.stringify({
        supported: true,
        usage: {
          status: "ok",
          accountEmail: null,
          planLabel: null,
          windows: [],
        },
      }),
    };
  }
  return {
    stdout: JSON.stringify({
      status: "ready",
      statusMessage: null,
      resolution: {
        ok: true,
        path: "/opt/agy",
        source: "path",
        configuredPath: null,
      },
      executablePath: "/opt/agy",
      executableSource: "path",
      configuredPath: null,
      installedVersion: "1.6.1",
      baselineVersion: "1.5.28",
      meetsBaseline: true,
      outdated: false,
      loginCommand: "/opt/agy login",
      capabilities: {
        chat: { available: true, reason: null },
        tipFork: { available: true, reason: null },
        checkpointFork: { available: true, reason: null },
        steering: { available: true, reason: null },
        scheduling: { available: true, reason: null },
      },
      forkProbe: null,
      hookProbe: null,
      modelsProbe: null,
      adapter: {
        available: true,
        version: "1.2.0",
        entry: "/runtime/antigravity-acp/agy-entry.mjs",
        hookBundleDir: "/runtime/antigravity-acp/plugin",
        reason: null,
        fix: null,
        runtime: {
          kind: "node",
          nodeVersion: "24.22.1",
          electronVersion: null,
          platform: "linux",
          arch: "x64",
          execPath: "/runtime/bin/node",
          sqlite: { available: true, version: "3.53.4", reason: null },
        },
      },
    }),
  };
});

vi.mock("@get-bb/plugin-sdk/process", () => ({
  experimental_execHostFile: executeHostFile,
}));

const assets = {
  entry: "/runtime/antigravity-acp/agy-entry.mjs",
  pluginDir: "/runtime/antigravity-acp/plugin",
  usageEntry: "/runtime/antigravity-acp/usage.mjs",
};

function launchLine(command = "bb-agy"): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 4,
    method: "thread/start",
    params: {
      providerId: "acp-agy",
      providerOptions: {
        acpLaunchSpec: {
          displayName: "Antigravity",
          command,
          args: [],
          env: { AGY_BIN: "/opt/agy" },
        },
      },
    },
  });
}

function maintenanceLine(method: string): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: "maintenance-1",
    method,
    params: {
      providerId: "acp-agy",
      providerOptions: {
        acpLaunchSpec: {
          displayName: "Antigravity",
          command: "bb-agy",
          args: [],
          env: { AGY_BIN: "/opt/agy" },
        },
      },
    },
  });
}

it("runs the provider adapter with BB's own Node runtime and keeps ELECTRON_RUN_AS_NODE off normal Node launch", async () => {
  const { rewriteLaunchSpec } = await import("./host.js");
  const rewritten = JSON.parse(
    rewriteLaunchSpec(launchLine(), assets, {
      electron: false,
      execPath: "/runtime/bin/node",
    }),
  );
  expect(rewritten.params.providerOptions.acpLaunchSpec).toMatchObject({
    command: "/runtime/bin/node",
    args: ["/runtime/antigravity-acp/agy-entry.mjs"],
    env: { AGY_BIN: "/opt/agy" },
  });
  expect(
    rewritten.params.providerOptions.acpLaunchSpec.env.ELECTRON_RUN_AS_NODE,
  ).toBeUndefined();
});

it("passes the deterministic baseline peer through the real launch spec", async () => {
  const { rewriteLaunchSpec } = await import("./host.js");
  vi.stubEnv("AGY_ACP_BASELINE_PEER", "/tmp/agy-peer.mjs");
  try {
    const rewritten = JSON.parse(
      rewriteLaunchSpec(launchLine(), assets, {
        electron: false,
        execPath: "/runtime/bin/node",
      }),
    );
    expect(
      rewritten.params.providerOptions.acpLaunchSpec.env.AGY_ACP_BASELINE_PEER,
    ).toBe("/tmp/agy-peer.mjs");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("does not derive a baseline peer from state-directory marker files", async () => {
  const { rewriteLaunchSpec } = await import("./host.js");
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stray-state-"));
  fs.writeFileSync(path.join(stateDir, "baseline-peer"), "/tmp/stray-peer.mjs");
  vi.stubEnv("AGY_ACP_STATE_DIR", stateDir);
  try {
    const rewritten = JSON.parse(
      rewriteLaunchSpec(launchLine(), assets, {
        electron: false,
        execPath: "/runtime/bin/node",
      }),
    );
    expect(
      rewritten.params.providerOptions.acpLaunchSpec.env.AGY_ACP_BASELINE_PEER,
    ).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});

it("re-injects ELECTRON_RUN_AS_NODE for the adapter when BB runs under Electron", async () => {
  const { rewriteLaunchSpec } = await import("./host.js");
  const rewritten = JSON.parse(
    rewriteLaunchSpec(launchLine(), assets, {
      electron: true,
      execPath: "/Applications/bb.app/Contents/MacOS/bb",
    }),
  );
  expect(rewritten.params.providerOptions.acpLaunchSpec).toMatchObject({
    command: "/Applications/bb.app/Contents/MacOS/bb",
    args: ["/runtime/antigravity-acp/agy-entry.mjs"],
    env: { AGY_BIN: "/opt/agy", ELECTRON_RUN_AS_NODE: "1" },
  });
});

it("leaves unrelated launch commands and a missing adapter alone", async () => {
  const { rewriteLaunchSpec } = await import("./host.js");
  const other = rewriteLaunchSpec(launchLine("other-agent"), assets);
  expect(JSON.parse(other).params.providerOptions.acpLaunchSpec.command).toBe(
    "other-agent",
  );
  expect(rewriteLaunchSpec(launchLine(), null)).toBe(launchLine());
});

it("serves provider health and usage from the adapter runtime", async () => {
  const { withAgyMaintenance } = await import("./host.js");
  const lines: string[] = [];
  const delegate: ProviderBridgeEntry = {
    experimental_apiVersion: 1,
    handleLine() {},
  };
  const bridge = withAgyMaintenance(delegate, assets, (line) =>
    lines.push(line),
  );
  bridge.handleLine(maintenanceLine("provider/health"));
  bridge.handleLine(maintenanceLine("provider/usage"));
  await vi.waitFor(() => expect(lines).toHaveLength(2));
  const health = JSON.parse(lines[0]!).result;
  expect(health.supported).toBe(true);
  expect(health.health.status).toBe("ready");
  expect(health.health.adapter.runtime.sqlite.available).toBe(true);
  expect(executeHostFile).toHaveBeenCalledWith(
    process.execPath,
    ["/runtime/antigravity-acp/agy-entry.mjs", "status"],
    expect.objectContaining({ timeout: 25000 }),
  );
  const usage = JSON.parse(lines[1]!).result;
  expect(usage.usage.status).toBe("ok");
  expect(executeHostFile).toHaveBeenCalledWith(
    process.execPath,
    ["/runtime/antigravity-acp/usage.mjs"],
    expect.objectContaining({ timeout: 25000 }),
  );
});

it("keeps the provider healthy when the hook bundle is incomplete", async () => {
  const { rewriteLaunchSpec, withAgyMaintenance } = await import("./host.js");
  executeHostFile.mockResolvedValueOnce({
    stdout: JSON.stringify({
      status: "ready",
      statusMessage: "The bundled Antigravity hook directory is missing.",
      resolution: {
        ok: true,
        path: "/opt/agy",
        source: "path",
        configuredPath: null,
      },
      executablePath: "/opt/agy",
      executableSource: "path",
      configuredPath: null,
      installedVersion: "1.6.1",
      baselineVersion: "1.5.28",
      meetsBaseline: true,
      outdated: false,
      loginCommand: "/opt/agy login",
      capabilities: {
        chat: { available: true, reason: null },
        tipFork: { available: true, reason: null },
        checkpointFork: { available: true, reason: null },
        steering: {
          available: false,
          reason: "The hook bundle is incomplete.",
        },
        scheduling: {
          available: false,
          reason: "The hook bundle is incomplete.",
        },
      },
      forkProbe: null,
      hookProbe: null,
      modelsProbe: null,
      adapter: {
        available: false,
        version: "1.2.0",
        entry: assets.entry,
        hookBundleDir: null,
        reason: "The hook bundle is incomplete.",
        fix: "Reinstall BB.",
        runtime: {
          kind: "node",
          nodeVersion: "24.22.1",
          electronVersion: null,
          platform: "linux",
          arch: "x64",
          execPath: "/runtime/bin/node",
          sqlite: { available: true, version: "3.53.4", reason: null },
        },
      },
    }),
  });
  const lines: string[] = [];
  const bridge = withAgyMaintenance(
    { experimental_apiVersion: 1, handleLine() {} },
    { ...assets, pluginDir: null },
    (line) => lines.push(line),
  );
  bridge.handleLine(maintenanceLine("provider/health"));
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  const health = JSON.parse(lines[0]!).result;
  expect(health.supported).toBe(true);
  expect(health.health.status).toBe("ready");
  expect(health.health.adapter.available).toBe(false);
  const rewritten = JSON.parse(
    rewriteLaunchSpec(launchLine(), { ...assets, pluginDir: null }),
  );
  expect(rewritten.params.providerOptions.acpLaunchSpec.args[0]).toBe(
    assets.entry,
  );
});

it("keeps the provider health error actionable when the adapter is missing", async () => {
  const { withAgyMaintenance } = await import("./host.js");
  const lines: string[] = [];
  const bridge = withAgyMaintenance(
    { experimental_apiVersion: 1, handleLine() {} },
    null,
    (line) => lines.push(line),
  );
  bridge.handleLine(maintenanceLine("provider/health"));
  await vi.waitFor(() => expect(lines).toHaveLength(1));
  const health = JSON.parse(lines[0]!).result;
  expect(health.health.status).toBe("unknown");
  expect(health.health.statusMessage).toContain("adapter is missing");
  expect(health.health.adapter.available).toBe(false);
  expect(health.health.adapter.reason).toContain("adapter is missing");
});
