import { expect, it, vi } from "vitest";

const executeHostFile = vi.fn(async () => ({
  stdout: JSON.stringify({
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
}));

vi.mock("@get-bb/plugin-sdk/process", () => ({
  experimental_execHostFile: executeHostFile,
}));

vi.mock("./src/adapter-assets.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./src/adapter-assets.js")>()),
  resolveAdapterAssets: () => ({
    entry: "/runtime/antigravity-acp/agy-entry.mjs",
    pluginDir: "/runtime/antigravity-acp/plugin",
    usageEntry: "/runtime/antigravity-acp/usage.mjs",
  }),
}));

it("runs the selected action on the host with the selected environment and validates the result", async () => {
  const { diagnoseAgyHost } = await import("./host.js");
  const result = await diagnoseAgyHost(
    {
      action: "repair",
      env: { AGY_BIN: "/custom/agy" },
    },
    { signal: new AbortController().signal },
  );
  expect(result.status).toBe("ready");
  expect(result.adapter.runtime?.sqlite.available).toBe(true);
  expect(executeHostFile).toHaveBeenCalledWith(
    process.execPath,
    ["/runtime/antigravity-acp/agy-entry.mjs", "repair"],
    expect.objectContaining({
      env: expect.objectContaining({ AGY_BIN: "/custom/agy" }),
      timeout: 60_000,
      signal: expect.any(AbortSignal),
    }),
  );
});

it("keeps the provider diagnostic actionable when the adapter assets are missing", async () => {
  executeHostFile.mockClear();
  vi.resetModules();
  vi.doMock("./src/adapter-assets.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./src/adapter-assets.js")>()),
    resolveAdapterAssets: () => null,
  }));
  const { diagnoseAgyHost } = await import("./host.js");
  const result = await diagnoseAgyHost(
    { action: "status", env: {} },
    { signal: new AbortController().signal },
  );
  expect(result.status).toBe("unknown");
  expect(result.statusMessage).toContain("adapter is missing");
  expect(result.statusMessage).toContain("Reinstall aina");
  expect(result.adapter.available).toBe(false);
  expect(result.capabilities.chat.available).toBe(false);
  expect(executeHostFile).not.toHaveBeenCalled();
});
