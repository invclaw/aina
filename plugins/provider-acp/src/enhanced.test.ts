import { expect, it, vi } from "vitest";
import { enhancedAgents } from "./enhanced.js";
import { acpProviderDeclaration } from "./declaration.js";
import { applyAcpAgentProbe } from "./probe-capabilities.js";

it("keeps the SDK review mode, AGY full access and downgrades old AGY to tip", () => {
  const agents = enhancedAgents("/runtime/bin");
  const agy = agents.find((agent) => agent.id === "acp-agy")!;
  const cursor = agents.find((agent) => agent.id === "acp-cursor-sdk")!;
  expect(acpProviderDeclaration(agy).capabilities.permissionModes).toEqual([
    "full",
  ]);
  expect(
    acpProviderDeclaration(agy).capabilities.experimental_strictHistoricalFork,
  ).toBe(true);
  expect(acpProviderDeclaration(cursor).capabilities.permissionModes).toEqual([
    "accept-edits",
  ]);
  expect(
    acpProviderDeclaration(cursor).capabilities
      .experimental_strictHistoricalFork,
  ).toBeUndefined();
  expect(cursor.launch.args).toEqual([]);
  expect(cursor.fork).toBe("checkpoint");
  expect(cursor.signInCommand).toBe("'/runtime/bin/bb-cursor' login");
  const downgradedAgy = applyAcpAgentProbe(agy, {
    reachable: true,
    fork: true,
    checkpointFork: false,
  })?.agent;
  expect(downgradedAgy?.fork).toBe("tip");
  expect(
    downgradedAgy &&
      acpProviderDeclaration(downgradedAgy).capabilities
        .experimental_strictHistoricalFork,
  ).toBe(true);
  expect(
    applyAcpAgentProbe(agy, { reachable: true, fork: false })?.agent.fork,
  ).toBe("none");
});

it("offers SDK login on missing credentials without invoking an overridden provider", async () => {
  const { withEnhancedMaintenance } = await import("./enhanced-maintenance.js");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const bin = mkdtempSync(join(tmpdir(), "sdk login "));
  try {
    const adapter = join(bin, "bb-cursor");
    if (process.platform === "win32") {
      writeFileSync(adapter + ".cmd", '@echo {"status":"unauthenticated"}\r\n');
    } else {
      writeFileSync(
        adapter,
        '#!/bin/sh\necho \'{"status":"unauthenticated"}\'\n',
        { mode: 0o755 },
      );
    }
    const results: string[] = [];
    const bridge = withEnhancedMaintenance(
      {
        experimental_apiVersion: 1,
        handleLine: () => {
          results.push("native");
        },
      },
      bin,
      (line) => results.push(line),
    );
    const request = (command: string) =>
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "provider/health",
        params: {
          providerId: "acp-cursor-sdk",
          providerOptions: {
            acpLaunchSpec: {
              command,
              args: [],
              env: {},
              displayName: "Cursor SDK",
            },
          },
        },
      });
    bridge.handleLine(request("/custom"));
    expect(results).toEqual(["native"]);
    bridge.handleLine(request(adapter));
    await vi.waitFor(() => expect(results).toHaveLength(2));
    expect(JSON.parse(results[1] ?? "{}").result.health).toMatchObject({
      status: "unauthenticated",
      loginCommand: "'" + adapter + "' login",
      canInstall: false,
    });
    const agyAdapter = join(bin, "bb-agy");
    if (process.platform === "win32") {
      writeFileSync(agyAdapter + ".cmd", "@exit /b 1\r\n");
    } else {
      writeFileSync(agyAdapter, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    }
    bridge.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "provider/usage",
        params: {
          providerId: "acp-agy",
          providerOptions: {
            acpLaunchSpec: {
              command: agyAdapter,
              args: [],
              env: {},
              displayName: "Antigravity (AGY)",
            },
          },
        },
      }),
    );
    await vi.waitFor(() => expect(results).toHaveLength(3));
    expect(JSON.parse(results[2] ?? "{}").error.message).toContain(" usage.");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});

it("preserves resolved AGY CLI diagnostics, baseline version, capabilities and login command through provider/health", async () => {
  const { withEnhancedMaintenance } = await import("./enhanced-maintenance.js");
  const { selectReadyProvider } = await import("./enhanced-policy.js");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const bin = mkdtempSync(join(tmpdir(), "agy-health-"));
  try {
    const agyAdapter = join(bin, "bb-agy");
    const payload = JSON.stringify({
      status: "unauthenticated",
      statusMessage: "Run /opt/agy/bin/agy login, then retry.",
      installedVersion: "1.6.1",
      baselineVersion: "1.5.28",
      executablePath: "/opt/agy/bin/agy",
      executableSource: "explicit",
      configuredPath: "/opt/agy/bin/agy",
      loginCommand: "/opt/agy/bin/agy login",
      capabilities: {
        chat: {
          available: false,
          reason: "Run /opt/agy/bin/agy login, then retry.",
        },
        tipFork: { available: true, reason: null },
        checkpointFork: { available: true, reason: null },
        steering: { available: true, reason: null },
        scheduling: { available: true, reason: null },
      },
    });
    if (process.platform === "win32") {
      writeFileSync(agyAdapter + ".cmd", `@echo ${payload}\r\n`);
    } else {
      writeFileSync(agyAdapter, `#!/bin/sh\nprintf '%s\\n' '${payload}'\n`, {
        mode: 0o755,
      });
    }
    const results: string[] = [];
    const bridge = withEnhancedMaintenance(
      { experimental_apiVersion: 1, handleLine() {} },
      bin,
      (line) => results.push(line),
    );
    bridge.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "provider/health",
        params: {
          providerId: "acp-agy",
          providerOptions: {
            acpLaunchSpec: {
              command: agyAdapter,
              args: [],
              env: { AGY_BIN: "/opt/agy/bin/agy" },
              displayName: "Antigravity (AGY)",
            },
          },
        },
      }),
    );
    await vi.waitFor(() => expect(results).toHaveLength(1));
    expect(JSON.parse(results[0] ?? "{}").result.health).toMatchObject({
      status: "unauthenticated",
      installedVersion: "1.6.1",
      baselineVersion: "1.5.28",
      executablePath: "/opt/agy/bin/agy",
      executableSource: "explicit",
      loginCommand: "/opt/agy/bin/agy login",
      capabilities: {
        checkpointFork: { available: true, reason: null },
        steering: { available: true, reason: null },
      },
    });
    expect(
      selectReadyProvider([
        { providerId: "acp-antigravity", loginCommand: "agy login" },
        { providerId: "acp-agy", loginCommand: "/opt/agy/bin/agy login" },
      ]),
    ).toBe("acp-agy");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
