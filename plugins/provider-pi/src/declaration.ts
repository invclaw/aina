import type {
  PluginProviderDeclaration,
  PluginSettingDescriptors,
} from "@get-bb/plugin-sdk";
import { PI_NATIVE_ROOTS_DECLARATION } from "./native-roots.js";
import { parsePiPromptCacheRetention } from "./prompt-cache-retention.js";

export const PI_SETTINGS = {
  promptCacheRetention: {
    type: "select",
    label: "Prompt cache retention",
    description:
      "Sets Pi's PI_CACHE_RETENTION for new Pi sessions. Long asks the model provider to keep the prompt cache longer, such as 1 hour instead of 5 minutes on Anthropic; only some providers support it. Default leaves any PI_CACHE_RETENTION set on the host unchanged. Applies to the next Pi session.",
    options: ["default", "long"],
    experimental_optionLabels: { default: "Default", long: "Long" },
    default: "default",
  },
} satisfies PluginSettingDescriptors;

export function piProviderDeclaration(): PluginProviderDeclaration {
  return {
    id: "pi",
    displayName: "Pi",
    icon: "./icons/pi.svg",
    strings: {
      signInHint: "Run `pi` on the machine to sign in.",
      expiredHint: "Your Pi session expired. Run `pi`, then reload.",
      installUrl: "https://pi.dev",
      iconTint: { light: "#6D5DFB", dark: "#6D5DFB" },
    },
    maintenance: { health: true, usage: false, installation: true },
    env: {
      passthrough: [
        "BB_PI_BRIDGE_COMMAND",
        "BB_PI_BRIDGE_ARGS",
        "PI_CACHE_RETENTION",
      ],
    },
    capabilities: {
      supportsServiceTier: false,
      supportsNativeUserQuestion: false,
      fork: "checkpoint",
      supportsManualCompaction: true,
      supportsThreadArchive: false,
      supportsThreadRename: false,
      experimental_supportsSessionImport: true,
      permissionModes: ["full"],
      reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],
    },
    reasoningLevels: [
      { id: "none", label: "None" },
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra High" },
      { id: "max", label: "Max" },
    ],
    ...PI_NATIVE_ROOTS_DECLARATION,
    composerActions: [],
    deriveProviderOptions(context) {
      return {
        promptCacheRetention: parsePiPromptCacheRetention(
          context.settings.promptCacheRetention,
        ),
      };
    },
  };
}
