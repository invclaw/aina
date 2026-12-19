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
- Exports `@bb/antigravity-acp/cli` for shared CLI resolution and real
  capability probing (`--version`, `agy acp` `initialize`, `agy plugin list`,
  and `agy models`) using `1.5.28` as the full-support baseline without a
  version whitelist.
- Ships the `agy-acp-steer` hook plugin (`plugin/`), adapted during build/staging
  so hook commands invoke `$BB_AGY_BUN` and remain inert in standalone `agy` CLI
  sessions.
- Preserves ACP protocol fields required by BB and the `agy` CLI, including
  `cursor-acp/checkpoint` and `jetbrains.air.fork.messageId`.

## Workspace Commands

- Build: `pnpm exec turbo run build --filter=@bb/antigravity-acp`
- Typecheck: `pnpm exec turbo run typecheck --filter=@bb/antigravity-acp`
- Lint: `pnpm exec turbo run lint --filter=@bb/antigravity-acp`
- Test: `pnpm exec turbo run test --filter=@bb/antigravity-acp`

## Attribution

See [NOTICE](NOTICE), [LICENSE](LICENSE), and [BB-PLUGINS-LICENSE](BB-PLUGINS-LICENSE).
