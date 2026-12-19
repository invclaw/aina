# `@bb/antigravity-acp`

Internal BB workspace package containing the Antigravity ACP launcher, adapter,
lifecycle hooks, and tests.

## Runtime

- Built into a self-contained ESM bundle (`dist/agy-entry.mjs`) by esbuild for
  execution under the bundled Bun runtime, with no install-time downloads,
  private CLI copies, or external repository fetches.
- Resolves an explicit `AGY_BIN` executable first, otherwise resolves `agy` from
  the execution host `PATH`, and uses that single resolved binary and account
  environment across authentication, discovery, execution, usage, forks, and
  hook management. Invalid explicit paths and missing or outdated (< `1.5.28`)
  installations are reported clearly without falling back to private binaries.
- Provides `src/agy/cli.ts` for shared CLI resolution and real capability
  probing (`--version`, `agy acp` `initialize`, `agy plugin list`, and
  `agy models`) using `1.5.28` as the full-support baseline without a version
  whitelist.
- Ships the `agy-acp-steer` hook plugin (`plugin/`), adapted during build/staging
  so hook commands invoke `$BB_AGY_BUN` and remain inert in standalone `agy` CLI
  sessions.
- Preserves ACP protocol fields required by BB and the `agy` CLI, including
  `cursor-acp/checkpoint` and `jetbrains.air.fork.messageId`.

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
alone because AGY replaces the entire plugin directory. When running `bun index.ts`
from source, build the package first to populate `dist/plugin`.

Host diagnostics and repair use `probeAgyCli({ env, hookBundleDir })` with the
absolute `plugin` directory beside the bundled entry. Omitting `hookBundleDir`
performs a read-only registration probe. `hookProbe.repair` reports `installed`,
`adopted`, `repaired`, or `failed` when intervention was needed. On failure,
`capabilities.steering` and `capabilities.scheduling` share the cause and retry
instruction. Chat and forks are probed independently. Retry after resolving the
cause to verify recovery, then start a fresh ACP connection for new capabilities.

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
