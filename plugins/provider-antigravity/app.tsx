import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { AntigravityProviderIcon } from "bb-plugin-provider-acp/antigravity-icon";
import { AntigravitySettings } from "./settings-section.js";

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "antigravity",
    title: "Antigravity",
    description:
      "Inspect the effective CLI and repair Antigravity capabilities.",
    component: AntigravitySettings,
  });
  app.slots.experimental_providerIcon({
    providerKind: "agent",
    providerId: "acp-agy",
    icon: AntigravityProviderIcon,
  });
});
