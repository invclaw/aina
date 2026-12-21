# `@bb/antigravity-acp`

Internal BB workspace package containing the Antigravity ACP launcher, adapter,
lifecycle hooks, and tests.

## Runtime

- Built by esbuild into a Node ESM entry (`dist/agy-entry.mjs` plus lazy chunks)
- Run the built entry; the TypeScript source entry does not ship the compiled `.mjs` hook bundle
  for execution on BB's Node runtime (Node for source, standalone and npm
  installations; the Electron runtime used as Node for the desktop app), with
  no install-time downloads, private CLI copies, or external repository
  fetches.
- Resolves an explicit `AGY_BIN` executable first, otherwise resolves `agy` from
  the execution host `PATH`, and uses that single resolved binary and account
  environment across authentication, discovery, execution, usage, forks, and
  hook management. Invalid explicit paths and missing or outdated (< `1.5.28`)
  installations are reported clearly without falling back to private binaries.
- Provides `src/agy/cli.ts` for shared CLI resolution and real capability
  probing (`--version`, `agy acp` `initialize`, `agy plugin list`, and
  `agy models`) using `1.5.28` as the full-support baseline without a version
  whitelist.
- Ships the `agy-acp-steer` hook plugin (`plugin/`), adapted during build so hook
  commands run through `$BB_AGY_NODE` with `ELECTRON_RUN_AS_NODE=1` scoped
  inside the command. Standalone `agy` CLI sessions remain inert.
- Preserves ACP protocol fields required by BB and the `agy` CLI, including
  `cursor-acp/checkpoint` and `jetbrains.air.fork.messageId`.

## Models, reasoning, compaction, and documented gaps

- **Account model discovery**: Queries `agy models` through the resolved binary
  and account environment without a hardcoded model whitelist or fallback model
  list. Account-specific Gemini, Claude, Orchestrator, and future model families
  are discovered directly from the CLI output.
- **Scoped caching and refusal without substitution**: `models.json` stores
  versioned entries keyed by execution context (resolved CLI path, CLI version,
  account home, and a SHA-256 fingerprint of account auth state). Account or CLI
  changes bypass stale entries and refresh from `agy models`. Cached entries are
  used only for speed or temporary non-auth outages; authentication errors clear
  the entry and surface ACP `-32000 Authentication required`. Unavailable model
  or reasoning selections are rejected clearly without silent substitution.
- **Reasoning controls (`thought_level`)**: Model families with multiple effort
  variants (`none`, `low`, `medium`, `high`, `xhigh`, `max`) are grouped into a
  single model entry with per-family `thought_level` options that map to the
  exact concrete `agy --model` variant ID on execution. Models without effort
  variants (such as Orchestrator or single-variant entries) omit `thought_level`
  and declare empty `supportedReasoningEfforts` so ineffective controls are not
  shown. Legacy concrete variant IDs remain accepted for existing sessions.
- **Manual compaction (`/compact`)**: Because `agy -p "/compact"` sends
  `/compact` as an ordinary user message rather than compacting history, the
  adapter handles `/compact` by invoking the resolved `agy acp` binary
  (`session/resume` + `session/prompt "/compact"`), forwarding `usage_update`
  and `compaction_update` notifications and advancing `lastStepIdx`. Compaction
  is refused cleanly before a conversation starts or when the CLI lacks ACP
  `session/resume`.
- **Documented gaps and omitted controls**:
  - **Permission modes**: Full access (`["full"]`) only in this iteration;
    restricted permission modes are omitted until supported end to end.
  - **Service tiers**: Fast mode is omitted (`supportsServiceTier: false`)
    because `agy` does not expose a service-tier toggle.
  - **Audio input**: `promptCapabilities` omits `audio` because `agy -p` runs
    handle text, embedded context, and image attachments only.
  - **Per-session ACP MCP servers & systemPrompt append**: Ordinary turns run
    through `agy -p`, so per-session ACP MCP servers and
    `_meta.antigravity.systemPrompt.append` are not forwarded; `deferBridgeTools`
    is intentionally disabled for `acp-agy` so BB does not instruct the agent to
    call unavailable proxy tools.
  - **Streaming per-turn context usage**: Ordinary `agy -p` turns stream SQLite
    conversation steps rather than native ACP `usage_update` events; `/compact`
    forwards native `usage_update`, and account quota limits are collected via
    `agy usage --json` (with `--print /usage` fallback for older CLIs).

## Hook management

ACP initialization installs the bundled plugin on the execution host and checks
its registration and content hash. Only BB prompt processes receive the runtime
path and automation flag. The CLI copies plugin files, so moving BB requires no
path rewrite. A stale version or damaged BB copy triggers a verified reinstall.
A matching manual copy is adopted through the same install operation. The two
`manualVersions` digests cover the four files in `plugin/` from the adapter
revision in [NOTICE](NOTICE) and the formatted workspace import at `a46052fd4d`.
Both use `hookVersion` before adapting the commands. Disabled plugins, manual
copies with additional files and unrecognized same-name installations are left
alone because AGY replaces the entire plugin directory. Build the package first
to populate `dist/plugin`; the built entry is the supported runtime.

Host diagnostics and repair use `probeAgyCli({ env, hookBundleDir })` with the
absolute `plugin` directory beside the bundled entry. Omitting `hookBundleDir`
performs a read-only registration probe. `hookProbe.repair` reports `installed`,
`adopted`, `repaired`, or `failed` when intervention was needed. On failure,
`capabilities.steering` and `capabilities.scheduling` share the cause and retry
instruction. Chat and forks are probed independently. Retry after resolving the
cause to verify recovery, then start a fresh ACP connection for new capabilities.

The built entry also serves the plugin's diagnostics actions:

```sh
node dist/agy-entry.mjs status
node dist/agy-entry.mjs redetect
node dist/agy-entry.mjs repair
```

Each action prints the same diagnostic JSON used by Settings, the `bb
antigravity` CLI and the SDK. Its `adapter` field records the entry, hook bundle,
adapter version and runtime (`node` or `electron`, Node and Electron versions,
`node:sqlite` availability and SQLite version). Diagnostics never import
`node:sqlite` at startup, so a runtime without the module still reports the
cause and fix. The plugin resolves this entry from its own package assets, so
source runs, desktop builds, npm/standalone packages and the Linux enhanced
distribution use the same code.

## Scheduled continuations

For an unconditional `schedule` timer, the BB hook runs `bb automation create`
with `--in`, `--prompt` and the launch environment's `--project` and
`--target-thread`. The hook denies the native timer even after successful
creation and reports the BB automation ID. When AGY supplies `tool_use_id` and
BB provides thread storage, repeated hook events reuse a receipt in that
thread's `antigravity-timers` directory. If the result is uncertain, check
`bb automation list --target-thread "$BB_THREAD_ID"` before retrying.
Conditional timers and cron requests receive instructions to use BB Automations
explicitly so a cancellation condition or iteration limit cannot be silently lost.

Automations claims each due one-shot once. Inspect the outcome with
`bb automation runs <id> --project "$BB_PROJECT_ID"`. A deleted, archived or
unavailable target produces a failed run without starting a replacement thread.

## Workspace Commands

- Build: `pnpm exec turbo run build --filter=@bb/antigravity-acp`
- Typecheck: `pnpm exec turbo run typecheck --filter=@bb/antigravity-acp`
- Lint: `pnpm exec turbo run lint --filter=@bb/antigravity-acp`
- Test: `pnpm exec turbo run test --filter=@bb/antigravity-acp`

## Attribution

See [NOTICE](NOTICE), [LICENSE](LICENSE), and [BB-PLUGINS-LICENSE](BB-PLUGINS-LICENSE).
