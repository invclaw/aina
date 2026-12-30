# Safari 16.4 source lint

Run the root `lint:safari` script with the repository package manager for the fixtures and browser scan. Root `lint` includes it.

## Local pre-commit hook

Run `pnpm install --frozen-lockfile` at the repository root. Outside CI, `prepare` installs each missing hook when Git uses its default hooks directory. After an install with scripts disabled, run `node scripts/safari/install.mjs`. Existing bb hooks already call the same entry point.

If `git config --get core.hooksPath` is set or you maintain your own hook, keep the existing checks and run `node scripts/safari/staged.mjs || exit 1` from the repository root in the active pre-commit hook. Ensure the hook is executable. Run `git hook run pre-commit` to verify it.

The hook checks formatting and lint on staged files and runs repository rules and the Safari browser scan on the staged snapshot. It leaves the index and working files untouched. Correct errors and stage the fixes before retrying.

The Oxlint JS rule uses MDN Safari support for direct calls and constructors, named globals and members (including singleton DOM globals like `document` and `navigator`), plus selected instance methods identified by name. It also rejects Safari 17+ `RegExp` `v` flags, HTML `popover` attributes, and assigning a shared/non-local `CSSStyleSheet` to `ShadowRoot.adoptedStyleSheets` (which crashes WebKit 16.4). It recognizes matching branch, early return and short-circuit checks. Prefer a local fallback such as `typeof el.checkVisibility === "function" ? el.checkVisibility() : visibleByLayout(el)`. It cannot prove fallback semantics, resolve aliases or distinguish every user-defined method. CSS, syntax, third-party code and dynamic module names are outside this check (build lowering is pinned in `apps/app/vite.config.ts`, and packaged WebKit 16.4 runtime behavior is verified in the release smoke check).

The scan starts at app sources and plugin manifest app entries, following runtime imports into workspace packages. Keep the scripts synchronized across bb and bb-plugins. Each repository owns its baseline. Each entry allows one exact call in one file with a reason. Pin each waiver to the original file SHA-256. A changed file loses the waiver and any remaining unsupported call fails lint. A successful scan reports inactive waivers without failing. Remove them when the fix reaches the branch base so the lint branch still passes on its own.

## Local pre-push hook

Custom hooks should pipe Git's original stdin to `node scripts/safari/push.mjs`.
Push the checked-out branch from a clean checkout. First pushes compare with
the merge base of origin/main. Later pushes use the advertised remote SHA.
Fetch missing history before retrying. An unclassified outgoing path fails the
hook first; follow [CI selector maintenance](../../docs/ci-selector-guidelines.md). Changes to UI sources, plugin translations,
the locale registry or the i18n checker and baseline also run `check:i18n` once
before package checks. The hook checks owner types and matching
Vitest files, falling back to the owner suite when a match is unavailable.
Add `--dry-run` to inspect commands with a sample stdin range. See the
[benchmark recipe](../../docs/ci-performance.md#measurement-fixtures).
