import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { enhancedBin } from "bb-plugin-provider-acp/enhanced";
import { registerUsageSource } from "bb-plugin-provider-acp/usage-source";
import { ANTIGRAVITY_NATIVE_SKILL_ROOTS } from "./src/native-roots.js";

export default async function antigravity(bb: BbPluginApi) {
  if (!enhancedBin()) return;
  registerUsageSource(bb);
  const nativeSkillRoots = {
    user: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.user],
    project: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.project],
  };
  const settings = bb.settings.define({
    cliPath: {
      type: "string",
      label: "AGY CLI path",
      default: "",
      description:
        "Absolute path on the execution host. Leave empty to use AGY_BIN or PATH.",
    },
    accountHome: {
      type: "string",
      label: "AGY account home",
      default: "",
      description:
        "Existing HOME override for the AGY account on the execution host.",
    },
    stateDir: {
      type: "string",
      label: "Adapter state directory",
      default: "",
      description: "Existing AGY_ACP_STATE_DIR on the execution host.",
    },
    conversationsDir: {
      type: "string",
      label: "Conversation directory",
      default: "",
      description: "Existing AGY_CONVERSATIONS_DIR on the execution host.",
    },
  });
  function register({
    cliPath,
    accountHome,
    stateDir,
    conversationsDir,
  }: Awaited<ReturnType<typeof settings.get>>) {
    return bb.providers.register({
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
          requireRestore: true,
          args: [],
          env: {
            ...(cliPath ? { AGY_BIN: cliPath } : {}),
            ...(accountHome ? { HOME: accountHome } : {}),
            ...(stateDir ? { AGY_ACP_STATE_DIR: stateDir } : {}),
            ...(conversationsDir
              ? { AGY_CONVERSATIONS_DIR: conversationsDir }
              : {}),
          },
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
  let registration = register(await settings.get());
  settings.onChange((next) => {
    registration.dispose();
    registration = register(next);
  });
}
