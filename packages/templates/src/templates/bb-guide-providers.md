---
kind: instruction
title: bb Guide — Providers
summary: Command reference for discovering providers and models.
intent: Provide complete provider command documentation for agents.
editingNotes: Keep flags accurate against the CLI implementation.
---
Provider commands

Antigravity routes unconditional one-shot timers to aina Automations in the
originating thread. A native timer denial with an aina automation ID means the
follow-up is already scheduled. Check `bb automation list --target-thread
"$BB_THREAD_ID"` before retrying an uncertain request. Use `bb automation runs
<id> --project "$BB_PROJECT_ID"` to see the outcome if the target is unavailable.

Providers are agent backends (e.g., codex, claude-code). Each supports different models.

  bb provider list [--machine <id-or-name> | --environment <id>]
                                          List available providers
  bb provider models [providerId] [--machine <id-or-name> | --environment <id>]
                     [--project <id>]
    [--selected-model <model-id>]
                                          List models for a provider

Use these before spawning threads if you are unsure which provider or model to use.
`--host` is an alias for `--machine`. Machine and environment selectors are
mutually exclusive because an environment already selects its machine. When no
selector is supplied, both commands intentionally inspect the server machine,
except that `bb provider models --project` inspects the machine new threads in
that project default to.
`bb guide threads` describes how `bb thread spawn` picks a default provider and
model.

Some providers read their models and options from the directory they run in
(Pi, and opencode's project-level agents, for example). `--environment` lists
what the provider reports in that environment's directory. `--project` lists
what it reports in the project's checkout on the chosen machine (without
`--machine`, the machine new threads in the project default to: the server
machine when it has a checkout, otherwise a persistent machine that does),
which is what a new thread in that project is offered; it cannot be combined
with
`--environment`. Other providers answer the same for every directory.

When a provider's models declare options (a mode, an on/off switch), `bb provider
models` lists them under the table with their ids, values and defaults; `--json`
carries them per model as `sessionOptions`. Choose values at creation with
`bb thread spawn --option <id>=<value>` and on an existing thread with
`bb thread options --set <id>=<value>`. A model may accept only some values
(`fixed: true` on an on/off option, or a shorter `values` list): a spawn
without `--model` starts on a model that fits the chosen options, and a spawn
whose `--model` cannot run with them is refused with the name of one that can.

Service tiers are provider-defined ids. `bb provider list --json` reports each
provider's `serviceTiers` ({id, label, description?}); `default` always means
the provider's standard tier. A model may narrow that list: `bb provider
models` shows a Service tiers column, and `--json` reports
`supportedServiceTiers` per model (absent when the provider does not report
tiers per model, in which case the model accepts every tier the provider
lists). Pass a tier id to `--service-tier`; a tier the provider does not list
is rejected.

Choosing a speed in the main composer sets it for the current thread and
saves a default for new threads in this browser. New threads use the last
choice for that provider and model, falling back to the provider's last
choice. Choosing Standard also saves a preference. Other existing threads
keep their own speed. An unsupported model runs at standard speed without
erasing the saved choice. CLI and SDK requests do not read browser preferences.

Model lists answer from the machine's last stored list. A request for a list
more than a minute old starts a background refresh, and open model pickers
update when it changes the list. The first request after a quiet period can
therefore return a list that is hours old. A provider whose refresh keeps
failing or timing out keeps answering from its last stored list.

When no list can be served, bb provider models prints the failing provider,
the failure code, and the underlying host message on stderr, then reports the
empty catalog on stdout. The model pickers show the same underlying message
beneath their summary line.

Enabling and disabling providers

Manage agents in Settings → Providers. Install provider plugins in Settings →
Plugins.

  bb provider disable <id>
  bb provider enable <id>
  bb provider list --all

Disable hides one provider from pickers and the ordinary list and rejects new
sessions and turns. It preserves its CLI, plugin, siblings and thread history;
in-flight turns can finish. Enable also enables its supplying plugin if needed,
while preserving other providers' individual opt-outs. list --all shows the global
catalog including disabled plugins, without machine/environment selectors.
SDK: providers.catalog() and providers.setEnabled({ providerId, enabled }).
Enable restores automatic discovery, so installed-only agents again appear only
where their CLI is installed. Disabling the default clears its selection; new
threads use the next enabled provider in saved order, including in projects whose
last-used provider is disabled. Explicit or existing-thread choices never
silently switch.

Provider-native memory can be controlled on the Settings → Plugins → Codex
provider and Settings → Plugins → Claude Code provider pages, or with
`bb plugin config provider-codex set memoryEnabled false` and
`bb plugin config provider-claude-code set memoryEnabled false`. Codex memory
controls both recall (`memories.use_memories`) and future generation
(`memories.generate_memories`). Claude Code memory controls native auto-memory
reads and writes (`autoMemoryEnabled`). Both preferences default on and apply
when a provider thread is started, resumed, or forked; they do not interrupt
an active turn. These settings are separate from aina's optional Memory plugin,
an official plugin bundled with the app.

Provider-native subagents can also be disabled on those provider pages: Codex
loses its native multi-agent feature and Claude Code its native Task tool. The preferences default off and apply
when a provider thread is started, resumed, or forked; they do not modify the
provider's global configuration.

Claude Code's native Workflow tool can be disabled separately on its provider
page. This preference also defaults off and applies to newly started, resumed,
or forked provider sessions. Claude Code plugin settings (`disable1MContext`,
`chromeEnabled`, `artifactsEnabled`, `sandboxEnabled`,
`fullAccessApprovalsEnabled`, `commandDescriptionsEnabled`) are set with
`bb plugin config provider-claude-code set <key> <value>` and documented in the
claude-code-provider skill.

Automatic retries after provider overloads, server or connection errors, and
subscription-window limits come from the bundled Provider retry plugin
(`bb provider-retry status`); see `bb guide plugins`. For a manual retry of a
failed turn, use `bb thread retry`.

The Antigravity plugin (`bb--provider-antigravity`) provides `acp-agy`
independently of ACP providers on every installation where aina runs: source,
desktop, standalone/npm and the Linux enhanced distribution. Install and sign
in to the official `agy` CLI on the execution host. The bundled adapter runs on
aina's Node runtime, so neither aina nor the CLI needs Bun. Use
`bb provider enable acp-agy` or `bb provider disable acp-agy` to change its
availability. Antigravity discovers account models from `agy models`
(refreshing on account or CLI changes without a hardcoded whitelist), exposes
per-model reasoning controls where supported, supports manual `/compact`
compaction via `agy acp`, reads quota usage via `agy usage --json` (falling
back to `--print /usage`), and indexes both user and project native
skill/plugin roots. Antigravity requires Full access.

On an upgraded thread, inspect `bb thread options <id>` and use
`bb thread options <id> --set antigravity-access=full` to grant Full access or
`--set antigravity-access=read-only` to decline. The same choice is available in
thread options and `bb.threads.update({threadId, sessionOptions: {"antigravity-access": "full"}})`.
The original host must still have the conversation. Missing history stays readable.
Start with `bb thread spawn --provider acp-agy --prompt "..."` and continue with
`bb thread tell <thread-id> "..."`.

Antigravity diagnostics use the execution host's resolved CLI for every check.
The provider row in Settings → Providers controls availability and default order.
The SDK currently has no provider-detail settings slot, so the diagnostic panel
is rendered under Settings → Plugins → Antigravity. It shows the effective path,
version, sign-in state, Full access permission, the adapter runtime (Node or
Electron and `node:sqlite` availability), and independent chat, fork, steering,
and scheduling capabilities. A missing adapter runtime capability keeps the
provider listed and reports its cause and fix. The same operations are
available without editing launcher files:

  bb antigravity status [--host <host-id>] [--json]
  bb antigravity path <absolute-path> [--host <host-id>] [--json]
  bb antigravity redetect [--host <host-id>] [--json]
  bb antigravity repair [--host <host-id>] [--json]

`path` stores an explicit executable for the official plugin. Pass `""`
(`bb antigravity path ""`) or clear it in Settings to return to `agy` on the
execution host PATH. `redetect` reruns the
independent probes. `repair` installs or repairs the BB-owned hook and returns
per-capability reasons when repair cannot complete. A degraded result remains
usable for capabilities that are still marked available. The SDK exposes the
same results through `bb.sdk.plugins.callRpc` with plugin ID
`bb--provider-antigravity` and methods `status`, `setPath`, `redetect`, and
`repair`. Each method accepts `{ hostId? }`, while `setPath` also accepts
`{ path: string | null }`. SDK callers must also pass an `outputSchema` to
`callRpc`, such as `z.unknown()` when the caller does not need to narrow the
result.

Grok Build (provider acp-grok, the grok CLI) is always listed. Other known ACP
agents appear automatically when their CLI is installed on the host. For
example, opencode, omp, Hermes' hermes CLI, or fx on
PATH appears as provider acp-opencode, acp-omp, acp-hermes-agent,
or acp-fx. The acp-provider skill covers OpenCode launch settings,
OpenCode Go usage, and per-agent compaction support.

bb indexes the native user and project skill roots for Codex, Claude Code, Pi,
OpenCode, omp, Grok Build, and Hermes Agent. This includes compatibility
roots such as .agents/skills and .claude/skills when the provider supports them.
It also includes project ancestor roots for providers that search to the Git
repository root. Configured Pi, omp, Grok, and Hermes directories are included.
Enabled provider plugins also contribute skills to the selected provider's `/`
command menu. `bb skill list` shows the native skills of every enabled,
installed provider that declares skill roots. Each skill's providers field names
every such provider that reads its file; a file that more than one reads (for
example under ~/.agents/skills) is listed once, as shared.

ACP agents (acp-*), including custom agents set in the ACP providers plugin's
customAgents setting, are documented in the acp-provider skill.

Top-level customModels in the app data-dir config.json adds extra picker
entries. Each entry has a providerId (a built-in provider id or any acp-*
provider id), a model id, and an optional displayName. aina skips an invalid
entry with a warning. The entry then appears in bb provider models output and
in the model picker, but the provider must still accept the id: claude-code
and codex accept unlisted ids, while an ACP agent can reject an id it does
not know at session start. OpenCode rejects unlisted ids, so add an OpenCode
model to the OpenCode config instead. Edit the JSON and run bb-app config
refresh; there is no set/unset CLI surface. The streamerMode
General setting hides every entry from these lists; see the customization
chapter.

Use top-level sharedSkillRoots for one provider-neutral skill collection. The
user and project paths use the same relative-path rules. aina indexes these roots
as read-only sources. It then injects the selected skills into all providers.
The aina user and project roots keep higher precedence than matching shared roots.


The Codex plugin supports named home bindings through `homeBindings`:

  bb plugin config provider-codex set homeBindings '[{"id":"work","displayName":"Work","codexHome":"~/.codex-work"}]'
  bb provider models codex-work
  bb thread spawn --provider codex-work --prompt 'Inspect this repository'

Each binding uses the local Codex CLI and its own home on the selected host.
Absolute paths and `~/` expressions are accepted. File logins and auth symlinks
are reused; fixed bindings bypass Account Pooler. Renaming a label is supported;
changing a directory requires a new ID. Restore a removed binding with the same
ID and home to continue its threads. See the Codex provider skill for preparation.

A binding may also set `command` to an absolute executable path or a `~/` path
on the execution machine. aina invokes it with `app-server`, without a shell, and
sets that binding's `CODEX_HOME` and `CODEX_SQLITE_HOME`. Use a wrapper when the
Codex process needs credentials from a local credential store; the wrapper must
preserve stdio and forward arguments. Store only its path in aina settings, never
keys or tokens. Bindings without `command` keep the normal Codex launch path.
Launcher-managed custom providers that report `requiresOpenaiAuth: false` are
recognized without a local subscription login. A failed probe returns structured health and waits for its child process to exit.
Startup and authentication share a ten-second health probe deadline. Successful
launcher-managed authentication clears unrelated local account and login hints.
The Claude Code plugin also supports independent `homeBindings`:

  bb plugin config provider-claude-code set homeBindings '[{"id":"work","displayName":"Work","claudeConfigDir":"~/.claude-work"}]'
  bb provider models claude-code-work

Put the endpoint, credentials and model settings in that directory's
`settings.json` on the execution machine. The binding adds a separate native
Claude Code provider, with its own history and skill roots, and bypasses
Account Pooler. Optional `reasoningLevels`, `defaultReasoningLevel` and
`supportsFastMode` describe a custom endpoint's controls. See the
Claude Code provider skill for preparation and restoration.

`bb provider models` lists both primary and selected-only models reported by
the provider. Use --selected-model to discover an unprobed model's reasoning
choices; ACP probes only that model and caches the result.
Each model reports reasoningDiscovery: unknown means its choices have not been
discovered yet, and known with an empty supportedReasoningEfforts list means it
has no selectable reasoning levels. Sending never waits for discovery. When the
cached catalog lists a model without the thread's reasoning level, aina leaves
reasoning out of the provider request and the agent keeps its own setting.

Importing local agent conversations

Providers that declare `experimental_supportsSessionImport` can import existing
conversations from local native CLI histories into aina without modifying the
native files on disk.

  bb provider import providers [--machine <id-or-name>] [--json]
                                          List providers with local history import
  bb provider import sessions <providerId> [--machine <id-or-name>]
                              [--source <sourceId>] [--cursor <cursor>] [--json]
                                          List importable local conversations
  bb provider import run <providerId> [--machine <id-or-name>]
                         [--source <sourceId>]
                         [--session <sessionId> ... | --all] [--json]
                                          Import selected or all unimported conversations
  bb provider import sync <threadId> [--json]
                                          Append turns added to the native conversation
                                          since the import or the last sync

Projects are matched or created automatically by each conversation's working
directory, and imported threads keep their provider session ID so follow-up
turns continue the conversation seamlessly. SDK: `experimental_sessionImport.providers()`,
`experimental_sessionImport.sessions()`, `experimental_sessionImport.commit()`,
`experimental_sessionImport.syncStatus()`, and `experimental_sessionImport.sync()`.

Sync applies only to imported threads. To sync them automatically while you
keep working in the agent's own app, turn on Session auto-sync in Settings →
Experiments or run `bb settings experiment sessionAutoSync on`. It is off by
default, including for early adopters. While it is off, aina does not watch the
agents' conversation folders, and the thread header and `bb provider import
sync` remain available. The SDK equivalent is
`system.updateExperiments({ sessionAutoSync: true })`.
