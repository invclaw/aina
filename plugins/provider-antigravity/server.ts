import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { enhancedBin } from "bb-plugin-provider-acp/enhanced";
import { registerUsageSource } from "bb-plugin-provider-acp/usage-source";
import { ANTIGRAVITY_NATIVE_SKILL_ROOTS } from "./src/native-roots.js";

export default function antigravity(bb: BbPluginApi) {
  if (!enhancedBin()) return;
  registerUsageSource(bb);
  const nativeSkillRoots = {
    user: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.user],
    project: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.project],
  };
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
    experimental_resolvesNativeRoots: true,
    experimental_bridgeOptions: {
      acpDialect: "agy",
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
      supportsManualCompaction: true,
      supportsThreadArchive: false,
      supportsThreadRename: false,
      fork: "checkpoint",
      experimental_strictHistoricalFork: true,
      permissionModes: ["full"],
      reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],
    },
    serviceTiers: [{ id: "default", label: "Default" }],
    composerActions: [],
  });
}
