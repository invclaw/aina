# WorkBuddy and ACP dialects

[Design and acceptance checklist](https://github.com/invclaw/aina/pull/2#issuecomment-7917321139) · [Operator guide](../plugins/provider-acp/skills/acp-provider/SKILL.md#workbuddy-and-codebuddy-code)

## Adding a provider

1. Start with a standard ACP launch. Use the existing provider declaration, execution options, model discovery and native roots.
2. For vendor extensions, register a dialect with `experimental_registerAcpDialect` in the **same Host artifact** that exports the bridge. Pass its ID in `experimental_bridgeOptions.acpDialect` and to the capability probe. Registration is local to the loaded SDK instance. Unknown IDs fall back to generic ACP. Avoid registering a second provider for the same CLI.
3. Extend the generic bridge and experimental SDK only for missing lifecycle or translation hooks. Exercise the public Host with a controlled process and an actual CLI before migrating a live launch.

The official provider-acp plugin owns [WorkBuddy](../plugins/provider-acp/src/dialects/workbuddy/index.ts), its configuration and native root discovery. CodeBuddy Code shares the dialect. The plugin translates vendor metadata, model effort options, prompt errors, steering, compaction, tool identity, question answers, terminal events and fork requests. Wire keys keep the vendor's `codebuddy.ai` spelling. The CLI owns sign-in, credentials and background processes. A failed authentication prompt can trigger session reconstruction on the next turn after external login. There is no embedded login flow or new Auto or Plan policy.

Core owns transport, session reconstruction, staging and cleanup of forks, cross-turn task state and pending interactions. A dialect can probe a private fork method when standard fork is missing. A source-owned fork uses the live connection or loads the source temporarily, then loads the new session on its own connection. Failed loads discard the staged fork. Checkpoints use root turn identity. The server owns thread history and policy. The standard app, SDK and CLI surfaces consume the existing events. Disabling provider-acp removes its registrations. Other ACP providers can continue using the bridge.

SDK 0.6.260 adds the experimental ACP dialect lifecycle types, native reasoning, tool presentation and question payload helpers used by the official plugin. The plugin declares that minimum SDK version. Older plugins can omit the new hooks.

## Migration and rollback

Back up the complete provider-acp customAgents setting. Upgrade the runtime and its bundled plugin together. Modify only the selected entry in the latest list. Preserve its ID, environment, display preferences and any intentional capability limits. For a legacy acp-codebuddy proxy launch, select dialect workbuddy, replace node and the runner arguments with codebuddy and ["--acp"], and remove the wrapper-specific permissionCli.insertAfterArgs. Remove a legacy fork cap of none only if enabling forks. Keep explicit skill roots or omit them to use the dialect defaults. Keep a copy of the old runner for rollback. DSH and other proxy users remain unchanged.

Verify discovery and two real turns before accepting the change. On failure restore the previous entry, preserving concurrent changes to other entries. Restore the old launch before downgrading BB. Existing thread IDs and history require no data migration. Older runtimes may lack actions and may not resume vendor-specific fork state. New and old clients should not rely on an unknown dialect being rejected.

## Verification layers

- Plugin tests in plugins/provider-acp/src/dialects/workbuddy cover vendor translation, old CLI probe responses and JSON-RPC scenarios using the SDK bridge harness. Core tests cover shared behavior independently. These tests require no account.
- The opt-in tests/integration/real/workbuddy.test.ts runs a fresh server and daemon with the built-in plugin. It uses the real signed-in codebuddy CLI with hy4std, restarts the isolated daemon, forks at an earlier turn, and checks distinct answers in parent and child. With native dependencies and the SDK built, run the following targeted test to avoid invoking other live providers.

```sh
BB_TEST_WORKBUDDY=1 scripts/run-resource-isolated --profile package -- \
  pnpm exec turbo run test:integration --filter=@bb/integration-tests --only --force -- real/workbuddy.test.ts
```

- Run `node tests/qa/scripts/workbuddy.mjs <project-id> <environment-id>` against the installed runtime after migration. It checks the direct launch and model list, sends two hy4std messages, validates turn outcomes and remembered context, then archives the test thread. This is a separate operational check. No live model is required for normal unit tests. Record the installed revision, CLI version and results separately from simulated capability checks.
