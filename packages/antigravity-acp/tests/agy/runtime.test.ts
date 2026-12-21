import { describe, expect, test } from "vitest";
import {
  applyAdapterDiagnostic,
  type AgyCliDiagnostic,
} from "../../src/agy/cli";
import {
  probeAdapterRuntime,
  probeAdapterSqlite,
  type AdapterRuntime,
} from "../../src/agy/runtime";

const runtime: AdapterRuntime = {
  kind: "node",
  nodeVersion: "24.22.1",
  electronVersion: null,
  platform: "linux",
  arch: "x64",
  execPath: "/opt/bb/bin/node",
  sqlite: { available: true, version: "3.53.4", reason: null },
};

function diagnostic(): Omit<AgyCliDiagnostic, "adapter"> {
  return {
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
  };
}

describe("adapter runtime diagnostics", () => {
  test("reports the current Node runtime and node:sqlite version", async () => {
    const probed = await probeAdapterRuntime();
    expect(probed.kind).toBe("node");
    expect(probed.nodeVersion).toBe(process.versions.node);
    expect(probed.sqlite.available).toBe(true);
    expect(probed.sqlite.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("reports a missing SQLite module with its cause", async () => {
    const sqlite = await probeAdapterSqlite(async () => {
      throw new Error("No such built-in module: node:sqlite");
    });
    expect(sqlite.available).toBe(false);
    expect(sqlite.reason).toContain("node:sqlite");
    expect(sqlite.reason).toContain("No such built-in module");
  });

  test("keeps the provider diagnostic and explains the fix when node:sqlite is missing", () => {
    const result = applyAdapterDiagnostic(
      diagnostic(),
      {
        ...runtime,
        sqlite: {
          available: false,
          version: null,
          reason: "No such built-in module: node:sqlite",
        },
      },
      {
        adapterVersion: "1.2.0",
        adapterEntry: "/opt/bb/antigravity-acp/agy-entry.mjs",
        hookBundleDir: "/opt/bb/antigravity-acp/plugin",
      },
    );
    expect(result.status).toBe("unknown");
    expect(result.statusMessage).toContain("node:sqlite");
    expect(result.statusMessage).toContain("Node 22.19.0 or newer");
    expect(result.capabilities.chat.available).toBe(false);
    expect(result.capabilities.checkpointFork.available).toBe(false);
    expect(result.adapter.available).toBe(false);
    expect(result.adapter.fix).toContain("Node 22.19.0 or newer");
    expect(result.adapter.runtime?.sqlite.available).toBe(false);
  });

  test("does not gate capabilities when SQLite is available but flags a missing hook bundle", () => {
    const result = applyAdapterDiagnostic(diagnostic(), runtime, {
      adapterVersion: "1.2.0",
      adapterEntry: "/opt/bb/antigravity-acp/agy-entry.mjs",
      hookBundleDir: "/missing/plugin",
    });
    expect(result.status).toBe("ready");
    expect(result.capabilities.chat.available).toBe(true);
    expect(result.adapter.available).toBe(false);
    expect(result.adapter.reason).toContain("/missing/plugin");
    expect(result.adapter.fix).toContain("Reinstall BB");
  });
});
