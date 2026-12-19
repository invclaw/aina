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
  }),
}));

vi.mock("@get-bb/plugin-sdk/process", () => ({
  experimental_execHostFile: executeHostFile,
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
  expect(executeHostFile).toHaveBeenCalledWith(
    expect.stringMatching(/bb-agy$/),
    ["repair"],
    expect.objectContaining({
      env: expect.objectContaining({ AGY_BIN: "/custom/agy" }),
      timeout: 60_000,
      signal: expect.any(AbortSignal),
    }),
  );
});
