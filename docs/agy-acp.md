# Antigravity in BB

## 1. Prepare the execution host

Install and sign in to the [official AGY CLI](https://antigravity.google/docs/cli) as the user running the BB host daemon. The [official plugin](../plugins/provider-antigravity) ships the [workspace adapter and hooks](../packages/antigravity-acp) in every installation: source runs, desktop, standalone/npm and the Linux enhanced distribution. The adapter runs on BB's own Node runtime (Electron used as Node in the desktop app), so neither BB nor the AGY CLI needs Bun. The plugin uses BB's shared ACP bridge. Source checkouts resolve `dist/antigravity-acp` directly; prepared plugin hosts embed the adapter tree in the host artifact delivered to local and remote execution hosts and materialize it under a private temporary directory, so the provider does not depend on the server's install path. Packaged filesystem assets still prefer `app.asar.unpacked`. Set `AGY_BIN` to select an explicit executable. Invalid selections fail without falling back to `PATH`. Otherwise BB resolves `agy` on the execution host. Authentication, probes, model discovery, chat, usage, forks and hooks share that executable and account environment. BB ignores private CLI copies. Version 1.5.28 is the full-support baseline. Historical forks also require `agy acp` to advertise `sessionCapabilities.fork`.

```sh
agy --version
agy login
agy models
bb antigravity status --json
```

BB indexes user skills under `~/.gemini/config/skills`, `~/.gemini/skills`, `~/.agents/skills`, and enabled plugins under `~/.gemini/config/plugins` and `~/.gemini/plugins`. It also discovers project ancestor skills under `.agents/skills` and `.agent/skills`, and enabled project plugins under `.agents/plugins` and `.agent/plugins`. Run `bb antigravity repair` to reinstall the bundled hook.

## 2. Diagnose and repair Antigravity

Use the official provider surface to inspect the execution host and recover a
broken installation without editing launcher files.

```sh
bb antigravity status --json
bb antigravity redetect --json
bb antigravity repair --json
bb antigravity path /absolute/path/to/agy --json
```

Settings → Plugins → Antigravity and the SDK plugin RPC expose the same status and actions. Settings → Providers currently controls the provider's availability and default order only because the SDK has no provider-detail settings slot.
Clear the path in Settings, or pass an empty value to `path`, to return to
`agy` on the host PATH. The result reports the effective executable, version,
sign-in state, Full access permission, and independent capability reasons. The
`adapter` field reports the bundled adapter version and entry, its hook bundle,
and the runtime that will run it: Node or Electron plus the Node version,
`node:sqlite` availability and the SQLite version. If `node:sqlite` cannot be
loaded, Antigravity stays listed and the status explains the cause and fix
(for example `NODE_OPTIONS` disabling SQLite, or an obsolete runtime) instead
of hiding the provider.

The desktop app runs the adapter from `app.asar.unpacked` with BB's Electron
binary and `ELECTRON_RUN_AS_NODE=1`. On POSIX it is scoped to the adapter and
the hook command and removed from `agy`; on Windows Electron it stays on the
native `agy` process so inherited shell-free hook commands can run the Electron
binary. Windows support is adapted (named-pipe steering IPC and shell-free
generated hook commands) but is not yet verified on a live Windows host.

## 3. Choose Antigravity

Select **Antigravity** in Settings → Providers and in the new thread composer. Open Settings → Plugins → Antigravity for diagnostics and repair. It supports **Full access** only. The official plugin owns `acp-agy` independently of `provider-acp`. Upgrades adopt recognized legacy `bb-agy` and Bun-launcher `agy-entry.mjs` profiles, including explicit CLI, account home and history paths, and preserve unrelated agents. Profiles with additional environment variables stay in ACP settings for reference. The official launcher does not inherit arbitrary command flags. The official plugin's saved paths take precedence. An existing provider disablement carries over to `acp-agy`.

### Continue an existing thread

Open the original thread. If its previous access was restricted or unknown, choose **Grant Full access** or **Keep read-only** under **Antigravity history** in thread options. For the CLI, use `bb thread options <id> --set antigravity-access=full` or `--set antigravity-access=read-only`. The SDK equivalent is `bb.threads.update({threadId, sessionOptions: {"antigravity-access": "full"}})`.

BB keeps the transcript and thread ID. On resume, the adapter checks the original execution host's conversation database before importing a native `acp-antigravity` identity. An unavailable or conflicting history cannot start a replacement session. Restore the original host, account and history paths before retrying. The plugin sets `acpLaunchSpec.requireRestore` so the shared ACP bridge reports restore errors without issuing `session/new`.

```sh
bb plugin enable bb--provider-antigravity
bb provider enable acp-agy
bb provider list --all --json
bb thread spawn --project "$PROJECT" --machine "$HOST" --provider acp-agy --model "$MODEL" --prompt "Remember the word orchid."
bb thread tell "$THREAD" "What word did I ask you to remember?"
```

Use `bb provider disable acp-agy` to hide the provider or `bb plugin disable bb--provider-antigravity` to unload the plugin. These choices survive restarts and leave Cursor and other agents unchanged. With the BB SDK, use `bb.providers.setEnabled({ providerId: "acp-agy", enabled: false })` or `bb.plugins.disable({ pluginId: "bb--provider-antigravity" })`. Create and continue threads with `bb.threads.spawn` and `bb.threads.send`.

## 4. Verify model discovery and execution

```sh
agy models
bb provider list --json
bb provider models acp-agy --json
```

When BB connects to several machines, add `--machine <host-id>` to the latter two commands. Compare model IDs on the target account and execution directory. Send a real request such as “reply only OK”, and verify a Claude request too when that model is required.

In a bounded run, send an image steer and confirm that AGY reads the image on the execution host and the original turn completes. A steer that misses the final hook continues in the same conversation once the queue claims it. Keep BB's default steering configuration so the shared ACP bridge waits for the current prompt when same-turn insertion is unavailable, then sends inputs in order. Check the session warning when an insertion receipt is missing.

`models.json` under `~/.agy-acp/` (or `AGY_ACP_STATE_DIR`) is scoped to the execution context (resolved CLI path, CLI version, account home, and account auth fingerprint). Switching accounts or upgrading the CLI automatically refreshes from `agy models`; cached entries are used only for speed or temporary non-auth outages, and signed-out states clear the cache and report authentication required. Do not copy another host's cache across accounts.

Models with multiple effort variants (`low`, `medium`, `high`, `xhigh`) expose per-model `thought_level` reasoning controls synced to `agy acp` via `session/set_config_option`; models without effort variants (such as Orchestrator) omit reasoning controls. Ordinary turns, `/compact`, session resume/load, and forks run through a persistent `agy acp --dangerously-skip-permissions` subprocess managed by the workspace adapter (`packages/antigravity-acp`), forwarding per-session ACP `mcpServers` (including `bb-bridge` tools such as `render_ui` and `AskUserQuestion` via `deferBridgeTools`), `mcpCapabilities`, `_meta.antigravity.systemPrompt.append`, `audio` prompt input, and streaming `usage_update` notifications while preserving BB's `agy-acp-steer` mid-turn steering hooks, `schedule` interception, and historical checkpoint forks. Account quota usage uses `agy usage --json` with a fallback to `agy --print /usage` on older CLIs. Full access is the only permission mode; Fast service tier remains omitted.

### Explicit model binding and state isolation

- BB sends the selected model on creation, resume and fork. If a requested model is unavailable, rejected or mismatched, BB reports the error and stops.
- `antigravity-acp` keeps the selected model bound during `newSession`, `loadSession`, `resumeSession`, and `prompt`. A missing model is rejected immediately. `AGY_ACP_STATE_DIR` isolates the cache directory. After each turn, BB reads the executed model from the transcript and conversation database and reports drift through `provider.modelFallback`.
- Keep a different default model in `~/.gemini/antigravity-cli/settings.json` to verify that a BB-selected model is used in the session and transcript. Passing an unknown model ID must fail before creating a conversation.

## 5. Schedule continuations and recover a stuck Working card

To continue work at a later time, create an **agent automation** targeting the current thread. Replace `project_id`, `thread_id`, and `model_id` with the actual project, thread, and target-host model IDs.

```sh
bb automation create --project "$project_id" --name "scheduled continuation" \
  --in 10m --target-thread "$thread_id" \
  --provider acp-agy --model "$model_id" \
  --prompt "Check quota and task progress, then continue when the conditions are met." --json
```

A script automation that only runs `echo` writes a reminder to the run record. Use the agent form above when the original thread must continue. After creation, run `bb automation show <automation-id> --project <project-id>` to verify the trigger and target thread.

With `AGY_ACP_USE_BB_AUTOMATIONS=1`, the `PreToolUse` hook intercepts `schedule` before AGY can start a native timer. It creates an unconditional one-shot [BB Automation targeting the original thread](../packages/antigravity-acp/README.md#scheduled-continuations). The denial reason includes the automation ID on success. Verify that `turn/completed` arrives without waiting for the timer and that the queue advances.

When an older version leaves a card stuck, check whether AGY finished its reply and still has a native timer in `RUNNING`. Inspect the queue after the old turn is resolved. If a message is still pending, continue it in order with `bb thread queue send "$thread_id" "$message_id" --mode auto`.

## 6. Diagnose a host that only shows Gemini

Compare `agy --version`, the execution user, the configured executable and `bb antigravity status --json` on each host.

If `agy acp` logs `Advertising available models ... count=6`, the count only proves that six models were advertised. Inspect the actual IDs returned by ACP. If the CLI runs a Claude ID but native ACP rejects it in `session/set_model`, compare the executable version, arguments, user, account home, and working directory before identifying a directory mismatch.

With the BB bridge, use `agy models`, the BB model catalog, and a real request on the target host as the source of truth. Model IDs can differ between accounts.
