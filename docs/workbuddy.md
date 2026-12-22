# WorkBuddy and CodeBuddy Code

[Original scope](https://github.com/invclaw/aina/pull/2#issuecomment-7917321139) · [V2 acceptance matrix](https://github.com/invclaw/aina/pull/2#issuecomment-7933763481) · [Operator guide](../plugins/provider-workbuddy/skills/workbuddy/SKILL.md)

## Ownership

WorkBuddy is an optional official plugin maintained in this repository. It has its own version and install source. Built-in IDs are reserved by the server and cannot be updated through managed plugin releases.

Before the split, provider-acp owned the vendor dialect alongside generic ACP launches.

```mermaid
flowchart LR
  BB --> ACP[provider-acp]
  ACP --> Generic[Generic launch] --> Bridge[ACP Bridge]
  ACP --> WorkBuddy[Vendor dialect] --> Bridge
```

After the split, each Host exports the shared Bridge from its own SDK instance.

```mermaid
flowchart LR
  BB --> API[Provider API]
  API --> ACP[provider-acp] --> Standard[Generic Host]
  API --> W[provider-workbuddy] --> Host[WorkBuddy Host and dialect] --> CLI[Vendor CLI]
  Standard -. imports .-> SDK[ACP Bridge SDK]
  Host -. imports .-> SDK
```

The [Host](../plugins/provider-workbuddy/src/host.ts) registers its dialect using experimental_registerAcpDialect in the same module that exports the Bridge. The server supplies the dialect ID in experimental_bridgeOptions.acpDialect and probes the same ID. Unknown dialects fall back to generic ACP. A standard agent only needs a generic launch. An agent with private protocol extensions can register its own provider and reuse the SDK without importing provider-acp.

The plugin owns model discovery, reasoning choices, tool and delegation presentation, Steering, Compact, native skill discovery, private questions, terminal updates and vendor fork requests. The wire spelling remains codebuddy.ai. The CLI owns login, credentials and background processes. BB does not add browser authentication, Auto or Plan policy.

The shared Bridge retains session reconstruction after authentication errors, source connection ownership during a fork, temporary loading, best-effort staged fork cleanup, pending interaction handling and cross-turn task state. These operations require access to the transport and session lifecycle. The dialect supplies the actual requests. A failed discard is logged and may leave remote state. SDK 0.6.261 adds the optional consumedUpdates list for private updates already handled by the dialect. Unmapped terminal output chunks remain available as raw provider events. This does not add a streaming terminal viewer. The plugin ships its own Bridge implementation and uses the host API introduced in SDK 0.6.260.

## Install and update

For development, install the workspace dependencies and run `bb plugin install ./plugins/provider-workbuddy` from a stable checkout. Path installs use `bb plugin reload provider-workbuddy` after source changes. Do not install from a temporary worktree on a long-lived server.

For independent releases, build the SDK and stage a standalone Git root from the repository root. Use a new destination outside the checkout.

```sh
scripts/run-resource-isolated -- pnpm exec turbo run build build:types --filter=@get-bb/plugin-sdk
node plugins/provider-workbuddy/scripts/stage-release.mjs /absolute/path/to/new-release
```

The staging script includes the plugin sources, guide and matching SDK tarball. Git installs run npm outside the workspace. The source checkout's workspace dependency cannot be resolved there. Commit the staged contents at the root of the release source and tag the manifest version as vX.Y.Z. No publish or remote push is performed by staging. Install the resulting Git source with a compatible range, for example `bb plugin install 'git:/absolute/path/to/releases@semver:^0.1.0'`. Use `bb plugin source provider-workbuddy` to inspect the resolution and `bb plugin update provider-workbuddy` to update. Host API changes outside the declared compatibility range can require a BB upgrade.

## Migration and rollback

Back up the complete customAgents settings for both plugins, the resolved plugin versions and the existing launch. Remove only the migrated entry from the latest provider-acp array before installing the independent plugin. The default ID is acp-codebuddy. Restore the original slug, environment, permission flags, display options, skill roots and intentional capability limits in provider-workbuddy. Do not register the same ID twice. A generic ACP launch does not supply WorkBuddy extensions after the split.

Use codebuddy with args ["--acp"] and omit the proxy's permissionCli.insertAfterArgs. For a Node launcher keep insertAfterArgs at 1. Verify the vendor version before enabling supportsManualCompaction and supportsNativeUserQuestion. These are explicit overrides because initialize does not reliably advertise either feature. Fork support is probed on an active thread. DSH and other proxy users keep acp-compat.

Verify provider ownership, models, two live turns and an existing thread. On failure remove the new registration, restore the saved launch at its previous owner and verify again. Removing a plugin deletes its settings. To roll back an independent release, reinstall a previously verified version and restore its settings. A pre-split provider-acp build is required to restore the former embedded dialect. No thread ID rewrite is needed.

## Verification

Package tests exercise the public Host with a controlled ACP process, including invalid forks, load and cleanup failures, authentication recovery, questions and task stop. Shared translation tests exercise cross-turn completion and private update isolation. The fake smoke test installs WorkBuddy without provider-acp. Real tests require an authenticated CLI and explicitly select hy4std.

```sh
scripts/run-resource-isolated -- pnpm exec turbo run test typecheck --filter=bb-plugin-provider-workbuddy --filter=@bb/provider-bridge-acp --filter=bb-plugin-provider-acp
scripts/run-resource-isolated -- pnpm exec turbo run test --filter=@bb/integration-tests -- fake/smoke/workbuddy.test.ts
BB_TEST_WORKBUDDY=1 scripts/run-resource-isolated --profile package -- pnpm exec turbo run test:integration --filter=@bb/integration-tests --only --force -- real/workbuddy.test.ts
node tests/qa/scripts/workbuddy.mjs PROJECT_ID ENVIRONMENT_ID
node tests/qa/scripts/workbuddy-protocol.mjs
node tests/qa/scripts/workbuddy-protocol.mjs /absolute/path/to/codebuddy-lite-wb.mjs
```

For the managed upgrade scenario set BB_WORKBUDDY_SOURCE to a Git source with the exact semver range 0.1.0 and BB_WORKBUDDY_UPGRADE_RANGE to ^0.1.0. The two test releases expose different launch labels. The test checks the new label, historical context, an offline fork, disabling, removal and reinstalling the original release. The daemon restart for the offline fork occurs after the upgrade and continuity assertion.

Set BB_WORKBUDDY_LAUNCHER to the absolute WorkBuddy Node launcher path to run the real integration through acp-workbuddy. Set BB_WORKBUDDY_INTERACTIVE=1 only for the optional vendor wire test that requests a native question, a short background sleep and compaction in a temporary workspace. A method returning successfully alone does not prove terminal exit or compaction semantics. Report the observed events separately from controlled fixtures.
