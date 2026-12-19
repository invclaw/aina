import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, it, vi } from "vitest";
import antigravity from "./server.js";

vi.mock("bb-plugin-provider-acp/enhanced", () => ({
  enhancedBin: () => "/runtime/bin",
}));

it("offers Antigravity independently with only Full access and its own logo", () => {
  const { bb, harness } = createFakePluginHost({
    pluginId: "bb--provider-antigravity",
  });
  antigravity(bb);
  expect(harness.registrations.providerRegistrations).toMatchObject([
    {
      id: "acp-agy",
      displayName: "Antigravity",
      family: "acp",
      icon: "./icons/antigravity.svg",
      capabilities: {
        permissionModes: ["full"],
        fork: "checkpoint",
        experimental_strictHistoricalFork: true,
      },
      experimental_nativeSkillRoots: {
        user: [{ path: ".gemini/config/skills" }],
      },
      maintenance: { health: true, usage: true },
    },
  ]);
});
