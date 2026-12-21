interface Provider {
  id: string;
  pluginId: string;
  capabilities: { permissionModes: readonly string[] };
}

export function showReadyStatus(providerId: string) {
  return providerId === "acp-agy";
}

export function showFixedPermission(provider: Provider | undefined) {
  return (
    provider?.id === "acp-agy" &&
    provider.pluginId === "bb--provider-antigravity" &&
    provider.capabilities.permissionModes.length === 1 &&
    provider.capabilities.permissionModes[0] === "full"
  );
}
