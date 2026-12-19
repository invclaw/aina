import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { enhancedBin } from "bb-plugin-provider-acp/enhanced";
import { registerUsageSource } from "bb-plugin-provider-acp/usage-source";

export default function antigravity(bb: BbPluginApi) {
  if (!enhancedBin()) return;
  registerUsageSource(bb);
  const nativeSkillRoots = { user: [".gemini/config/skills"], project: [] };
  bb.providers.register({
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
    experimental_visibility: "installed",
    experimental_nativeSkillRoots: nativeSkillRoots,
    experimental_bridgeOptions: {
      acpLaunchSpec: {
        displayName: "Antigravity",
        command: "bb-agy",
        args: [],
        env: {},
        nativeSkillRoots,
      },
    },
    models: { scope: "host" },
    maintenance: { health: true, usage: true, installation: false },
    capabilities: {
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      supportsManualCompaction: false,
      supportsThreadArchive: false,
      supportsThreadRename: false,
      fork: "checkpoint",
      experimental_strictHistoricalFork: true,
      permissionModes: ["full"],
      reasoningLevels: ["medium"],
    },
    serviceTiers: [{ id: "default", label: "Default" }],
    composerActions: [],
  });
}
