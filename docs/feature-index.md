# Feature maintenance index

Start with the behavior that needs to change. For an installed plugin, check its ID, source and version with `bb plugin list --json`. An older installation may still load a third-party copy. See the [ownership glossary](../GLOSSARY.md), [placement rules](DEVELOPMENT.md#decide-where-behavior-belongs), [domain review rubric](../.bb/skills/domain-review/SKILL.md) and [migration decisions](migration/capability-disposition.md) when deciding where a capability belongs.

- **Core (`apps/`, `packages/`)**: Workspace essentials, shared lifecycles, and native UI that cannot be cleanly layered over DOM injection.
- **Official plugins (`plugins/`)**: Built-in product features and first-party providers maintained in `invclaw/bb` on public contracts.
- **Third-party plugins (`bb-plugins` and other repos)**: Independently released workflows, private adapters, optional branding overrides for custom agents, and excluded shared-instance features ([ADR 0005](adr/0005-personal-workspace.md)).

## Official plugins in this repository

| Feature                                                                | Where to start                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sidebar, grouping, preferences, multi-selection and side-chat browsing | [thread-list](../plugins/thread-list) owns the tree, reveal behavior and row rendering.                                                                                                                                                                            |
| Message bookmarks                                                      | [bookmarks](../plugins/bookmarks) has its own settings and can be switched independently. The app owns text selection and pinned panel hosting.                                                                                                                    |
| Editor, touch editing and draft actions                                | [composer](../plugins/composer) owns editor focus, quote removal and Clear all. Check [side-chat](../plugins/side-chat) for side conversations and the app for navigation and overlays.                                                                            |
| ACP Registry and configured providers                                  | [provider-acp](../plugins/provider-acp) owns registry agents, custom agents and Cursor SDK.                                                                                                                                                                        |
| Antigravity                                                            | [provider-antigravity](../plugins/provider-antigravity) owns `acp-agy` and uses the [workspace adapter](../packages/antigravity-acp). See [ADR 0006](adr/0006-single-antigravity-provider.md) and [Antigravity setup](agy-acp.md).                                 |
| Provider profiles and sessions                                         | [provider-codex](../plugins/provider-codex) handles home bindings and launcher choices, [provider-claude-code](../plugins/provider-claude-code) handles [Claude profiles](claude-code-profiles.md), and [provider-pi](../plugins/provider-pi) owns Pi integration. |
| Account routing and automatic retries                                  | [account-pool](../plugins/account-pool) owns account imports, selection and fallback. [provider-retry](../plugins/provider-retry) owns retry settings. The server delivers child thread notifications.                                                             |
| Agent guidance and SDK discovery                                       | [bb-guide](../plugins/bb-guide) ships guidance from [templates](../packages/templates). [bb-harness](../plugins/bb-harness) publishes the SDK method catalog.                                                                                                      |

## Native core

| Feature                                                                               | Where to start                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation search and message navigation                                            | [Thread detail](../apps/app/src/views/thread-detail) owns search, paging and reveal. Follow the [SDK](../packages/sdk) to [thread routes](../apps/server/src/routes/threads) and [database queries](../packages/db/src/data).                                        |
| Compact profile labels, touch navigation, Queue and Steer, file preview and downloads | [App](../apps/app/src) owns native interactions and presentation. Check the editor plugin for behavior inside the prompt.                                                                                                                                            |
| Creation context, list contributions and activity queries                             | See [contract decisions](migration/capability-disposition.md#shared-extension-decisions-61). Check the [plugin SDK](../packages/plugin-sdk), [server contract](../packages/server-contract), SDK and [CLI](../apps/cli) alongside the host.                          |
| Provider execution, steering, checkpoints and resume                                  | [ACP bridge](../packages/provider-bridge-acp) and [agent runtime](../packages/agent-runtime) handle protocol and session behavior. The [host daemon](../apps/host-daemon) executes locally. The [server](../apps/server) owns thread policy and environment changes. |
| Continuing work after a restart                                                       | [Server recovery](../apps/server/src/services/threads/restart-resume.ts) retries eligible interrupted turns when enabled with `bb settings general resumeThreadsAfterRestart true`.                                                                                  |
| Reload and UI performance                                                             | Check [page startup](../apps/app/src/lib/page-start.ts), server system routes and the app benchmarks. Reproduce sidebar issues with the official thread list enabled.                                                                                                |
| Packaging and updates                                                                 | See [enhanced Linux distribution](enhanced-distribution.md) for x64 and ARM64 with independent AGY and Cursor choices, [desktop](../apps/desktop) for Windows and Apple Silicon, and [release and recovery](fork-maintenance.md) for publishing and update channels. |

## Third-party plugins and adapters

Use the installed source's own repository for fixes and releases. In the external `bb-plugins` collection, look under `plugins/<id>`.

| Feature                                          | External owner                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provider-specific protocol handling and branding | `acp-compat` handles provider-specific launch and steering behavior. `acp-profile-icons` supplies branding. The Cursor adapter owns its agent-specific integration. |
| Machine routing and remote dispatch              | `machine-gateway` handles machine access. `remote-bridge` handles remote dispatch, transfers and event delivery.                                                    |
| Todo lists and inbox triage                      | `todo` in `bb-plugins` (`plugins/todo`) owns personal todo tracking, inbox proposals, and session links as an optional third-party plugin.                          |
| Quota dashboards and usage reports               | Independent `account-limits` shows remaining allowances. `usage` collects local usage and estimates costs.                                                          |

Team and Steward are outside the distribution. See [ADR 0005](adr/0005-personal-workspace.md) for the personal workspace boundary.

## Updating external plugins

1. Check `bb plugin source <id> --json`, the installed version, enabled state and compatibility with the target SDK. Preserve the previous revision, settings and data for recovery.
2. For tracked Git or npm sources, check candidates with `bb plugin outdated --json`. For authorized non-interactive updates, run `bb plugin update <id> --yes` for each plugin and wait for completion. Check the resolved revision and plugin state. Respect pinned versions. Built-ins ship with bb. Local paths need a separate source check, build and reload following the plugin's instructions. Preserve local edits and verify release archives before replacing files.
3. Check for an existing official replacement before loading an external copy. After upgrade, verify one registration per plugin, enabled states, saved bookmarks, Todo data, sidebar preferences, ACP provider choices and interrupted threads.
