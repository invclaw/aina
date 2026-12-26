# Codebase Guidelines

## Task Completion

- Carry the requested change through implementation, relevant verification, and fixes for failures it causes. Continue authorized, reversible local work without asking for approval at each step; ask when a missing user decision blocks progress.
- Match verification to the change. Once relevant checks pass, broaden or repeat them only for new changes, failures, or unresolved concerns.
- Commit only task changes and preserve unrelated work. Report any blocked verification or delivery steps.
- Follow [Contributing](CONTRIBUTING.md) and the [development principles](docs/DEVELOPMENT.md). Start short-lived branches from current main in separate worktrees. Keep the root checkout on main.
- Use the [feature maintenance index](docs/feature-index.md), [glossary](GLOSSARY.md), [architecture decisions](docs/adr/) and [domain review rubric](.bb/skills/domain-review/SKILL.md) to decide whether a capability belongs in core, an official plugin in this repo, or a third-party plugin. Keep shared guidance in English.

## Code And Contracts

- When renaming a domain concept, search project-wide for stale names in variables, files, query keys, constants, tests, and docs; TypeScript only catches type references.
- Parse and validate data at system boundaries, then pass typed values internally. Restrict `unknown` and `as X` casts to genuinely unknowable boundaries and narrow immediately.
- Keep one-off types local; share types only for real cross-package contracts.
- Optional or nullable fields must represent meaningful absence. Fill defaults once at the server boundary and pass explicit values through internal routes, commands, and persisted events.
- Delete accepted-but-ignored route or command fields, or implement them end to end.

## Server And Daemon

- The server owns product policy: defaults, instructions, manager behavior, tool lists, and thread behavior. The host daemon owns host-local primitives, provider translation, runtime/session management, and workspace execution. Return raw host-local data from the daemon and assemble product behavior on the server.

## CLI And Plugin API

- Every end-user feature must also be usable through the SDK and `bb` CLI; ship them with the UI and document them in the in-CLI guide (`packages/templates/src/templates/bb-guide-*.md`) or the owning plugin's skill.
- A plugin API that performs a core action must be the path core uses for that action: extract core's implementation and route core's controls, shortcuts, and the API through it. If core cannot use the API, it is not ready to ship.

## Data Access

- Use targeted `WHERE`/`JOIN` queries instead of loading all rows and filtering in JavaScript. Add indexes only when a query needs them.

## UI

- For user-visible text, date and time formatting, or plugin translations, follow the [i18n guide](docs/i18n-guide.md). Test with the app locale set to Chinese and the browser locale set to English.

- Touch-editable controls must compute to at least 16 CSS px at every viewport width, including PWA and plugin panels. Use the shared input typography token with cascade protection against later plugin utilities. Verify emitted CSS and focus/type with host and plugin styles loaded; report iOS Simulator/device verification separately from desktop browser emulation. Preserve user pinch zoom in the viewport configuration.

- Keep provider icon color consistent with the surface tone: ship provider SVG assets in `currentColor` (plus optional `strings.iconTint: { light, dark }`) so expressive surfaces follow `appearance.providerIconColor` while compact composer/picker chrome stays monochrome via `MonochromeProviderIconScope`. Only use custom React `experimental_providerIcon` artwork for genuinely multicolor marks, and wrap the colored layer in `.bb-provider-multicolor-art` alongside a `currentColor` `.bb-provider-monochrome-art` fallback (enforced by `no-hardcoded-svg-icon-color` in `scripts/check-repo-rules.mjs`).

## Build And Test

- For PR verification or CI changes, follow [Aina PR verification](docs/ci-performance.md#aina-pr-verification) for GitHub Actions limits, local evidence and staged migration to a self-managed server.
- For CI selector or path-mapping changes, follow [CI selector maintenance](docs/ci-selector-guidelines.md): rely on Turbo's task graph and declarative `scripts/ci-path-mappings.json` rules rather than adding custom code parsers in `scripts/safari/related.mjs` or ad-hoc path blocklists in `scripts/plan-ci.mjs`.
- Run resource-heavy local builds, full-package tests, and source app launches through `scripts/run-resource-isolated -- <command>`; use `--profile package` for the serialized package build. Treat scope refusal or an OOM exit as a failed check. Keep package scopes serialized. Native verification owns the single fixed `bb-local-verification` scope and is exclusive; Docker verification jobs may run concurrently only when the shared CI queue and frozen budget admit them, up to the queue's safe heavy-slot limit.
- Use Turbo for builds, typechecks, and tests so upstream dependencies run first: `pnpm exec turbo run <task> --filter=@bb/<pkg>`. Use the package's actual name for other scopes. Bypass orchestration only for deliberate investigation; do not invoke package scripts or raw `tsc` routinely.
- Generated modules are gitignored: `packages/templates/src/generated/`, `packages/plugin-build/src/generated/`, `packages/plugin-sdk/bundled-types/`, and the bb-plugin-authoring skill's `references/*-api-index.md` (the SDK export lists, from `packages/plugin-sdk/scripts/api-index.mjs`). Never commit them or add a `--check` mode. New generated modules need Turbo tasks with explicit inputs, outputs, and consumer dependencies.
- If a plugin cannot resolve `@get-bb/plugin-sdk`, run `pnpm exec turbo run build:types --filter=@get-bb/plugin-sdk`.
- Test plausible failure modes; avoid trivial getters/setters and framework wiring. Pipe slow test output to a file and inspect it.
- Build Vitest projects with `sharedWorkerProjects` from `vitest.shared.ts`. Node tests share workers (`isolate: false`); DOM tests and files/helpers that mutate worker-global state receive isolated workers. Restore any global state a test changes.
- On checkout, run `pnpm install --frozen-lockfile` to install the pre-commit and pre-push hooks. With install scripts disabled, run `node scripts/safari/install.mjs`. For a custom hook or `core.hooksPath`, follow [hook setup](scripts/safari/README.md). Verify with `git hook run pre-commit` and check for the repository rules and Safari scan output.
- Run scoped typechecks and related tests through Turbo at push time. Use wider suites when needed. The commit hook checks staged formatting and lint, repository rules and Safari compatibility. Fix formatting with `pnpm exec oxfmt <paths>`, inspect lint with `pnpm exec oxlint <paths>` and rerun `node scripts/check-repo-rules.mjs` as needed.

## Issues, Pull Requests, And Operations

- Use the [contributor evidence matrix](CONTRIBUTING.md#what-to-include-in-your-pr) to select checks and report results for the current PR head. Include a performance comparison when the guide calls for one. Keep maintainer review separate from contributor verification.
- End every agent-created issue and PR body with `> AGENT GENERATED`; use `.github/PULL_REQUEST_TEMPLATE.md` for PRs.
- Never tail the production bb connect gate (`bb-connect`) with `wrangler tail` or live logs: attaching resets its Durable Objects and drops every tunnel. Query stored Workers Logs or the GraphQL Analytics API, or reproduce against `bb-connect-staging`.
- Do not create, update or reopen PRs against get-bb/bb. Obtain explicit authorization for each upstream issue or comment.
- Obtain explicit user authorization before stopping, restarting or replacing a running bb service.
