interface Provider {
  id: string;
  pluginId: string;
  capabilities: { permissionModes: readonly string[] };
}

function isAcpPlugin(pluginId: string) {
  return (
    pluginId === "bb--provider-antigravity" ||
    pluginId === "provider-acp" ||
    pluginId === "acp-extensions"
  );
}

export function showReadyStatus(providerId: string) {
  return providerId === "acp-agy";
}

export function selectReadyProvider(
  ready: readonly { providerId: string; loginCommand: string | null }[],
) {
  const first = ready[0]?.providerId;
  return first === "acp-antigravity" &&
    ready.some(
      ({ providerId, loginCommand }) =>
        providerId === "acp-agy" &&
        typeof loginCommand === "string" &&
        loginCommand.endsWith(" login"),
    )
    ? "acp-agy"
    : first;
}

export function showFixedPermission(provider: Provider | undefined) {
  return (
    provider?.id === "acp-agy" &&
    isAcpPlugin(provider.pluginId) &&
    provider.capabilities.permissionModes.length === 1 &&
    provider.capabilities.permissionModes[0] === "full"
  );
}

export function distinctProviderOptions<T extends Provider>(
  providers: readonly T[],
  selected: string,
) {
  if (selected === "acp-antigravity" || !providers.some(showFixedPermission))
    return providers;
  return providers.filter(({ id }) => id !== "acp-antigravity");
}
