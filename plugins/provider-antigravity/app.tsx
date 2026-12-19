import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { AntigravityProviderIcon } from "bb-plugin-provider-acp/antigravity-icon";

export default definePluginApp((app) => {
  app.slots.experimental_providerIcon({
    providerKind: "agent",
    providerId: "acp-agy",
    icon: AntigravityProviderIcon,
  });
});
