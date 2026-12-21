---
name: antigravity-provider
description: Inspect, configure, and repair the official Antigravity provider.
---

# Antigravity provider

The official provider is `acp-agy`. Its diagnostics run on the execution host
and use the same executable and account environment as conversations, model
discovery, forks, usage, and hooks.

## Diagnose the host

```sh
bb antigravity status --json
bb antigravity redetect --json
```

The result includes the effective CLI path, version, sign-in state, Full access
permission, the `adapter` runtime, and status and reason for chat, tip forks,
checkpoint forks, steering, and scheduling. `adapter` reports the bundled
adapter version and entry, the hook bundle, whether BB is running on Node or
Electron (with the Node version), and `node:sqlite` availability and version.
A degraded capability has an actionable reason and does not hide capabilities
that remain available. If `node:sqlite` is unavailable (for example a
`NODE_OPTIONS` flag disables it), Antigravity remains listed and the status
names the cause and fix. Apply the fix, then run `bb antigravity redetect`.

The adapter and its hooks ship with the plugin on every installation. The
desktop app reads them from `app.asar.unpacked` and runs them with
`ELECTRON_RUN_AS_NODE=1`; that variable never reaches the `agy` process.
Windows support is adapted but not verified on a live Windows host.

## Change the executable

```sh
bb antigravity path /absolute/path/to/agy --json
bb antigravity path "" --json
```

Pass `""` or leave the path empty in Settings → Plugins → Antigravity to use `agy` from the execution
host PATH. The setting is applied to subsequent provider launches immediately. There
is no need to edit a launcher configuration.

## Repair hooks

```sh
bb antigravity repair --json
```

Repair installs, adopts, or repairs the BB-owned hook. The returned
`hookProbe.repair` value records the action. When repair fails, the result keeps
the failure reason and identifies steering and scheduling as unavailable.

## SDK

The same actions are available to headless callers through the plugin RPC. The
caller supplies the output schema required by `callRpc`:

```ts
import { z } from "zod";
const status = await bb.sdk.plugins.callRpc({
  pluginId: "bb--provider-antigravity",
  method: "status",
  input: { hostId },
  outputSchema: z.unknown(),
});

await bb.sdk.plugins.callRpc({
  pluginId: "bb--provider-antigravity",
  method: "setPath",
  input: { hostId, path: "/absolute/path/to/agy" },
  outputSchema: z.unknown(),
});
```

Use `redetect` and `repair` with the same `{ hostId }` input. Use
`{ path: null }` with `setPath` to return to PATH resolution.
