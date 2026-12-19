import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, vi } from "vitest";
import antigravity from "./server.js";

vi.mock("bb-plugin-provider-acp/enhanced", () => ({
  enhancedBin: () => "/runtime/bin",
}));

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
      experimental_bridgeOptions: {
        acpDialect: "agy",
      },
      capabilities: {
        permissionModes: ["full"],
        supportsManualCompaction: true,
        supportsServiceTier: false,
        fork: "checkpoint",
        experimental_strictHistoricalFork: true,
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
