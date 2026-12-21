---
name: local-ci
description: Run local equivalent CI for an invclaw/aina branch or PR using scripts/local-ci.mjs and publish SHA-bound verification evidence.
disable-model-invocation: true
---

# Local equivalent CI

Run this manually when GitHub Actions is unavailable or when running full PR-equivalent verification locally before merging into `invclaw/aina:main`.

Local CI executes the logical checks defined once in `scripts/lib/ci-checks.mjs`. GitHub Actions runs the same definitions through `scripts/ci-check-runner.mjs`; `scripts/ci-parity.mjs` fails when either side stops covering a check, changes its command or weakens the required gate. The normal path is a non-root Docker container built from `docker/local-ci/Dockerfile`.

## Steps

1. **Sync worktree and preview**:
   - Work in the branch's dedicated git worktree (keep the root checkout on `main`).
   - Run `git fetch origin` and confirm the branch is clean and based on current `origin/main` (rebase with `--no-autostash` if behind or conflicting).
   - Preview the selected checks, reasons, execution mode, image identity, queue position and reusable receipts without acquiring a slot:
     ```sh
     node scripts/local-ci.mjs --base origin/main --dry-run
     ```
     The default fast plan covers the selected local checks. Aina runs only [quick checks](../../../docs/ci-performance.md#aina-pr-verification) on GitHub. Use `--stage incremental` or `--stage full` for broader coverage. Add `--json` for a machine-readable preview. `--only <id[,id]>` limits a diagnostic preview or run.

2. **Execute local equivalent CI**:

   Finish any authorized push and its pre-push hook before starting Docker. Hosted quick checks can run in parallel with Docker. For an existing PR with authorized publication, append `--post-pr <pr-number>` to this first run. Otherwise save the report outside the checkout with `--report-file <path.md>` for the PR body.

   ```sh
   node scripts/local-ci.mjs --base origin/main
   ```
   - Docker is the default on Linux when available and runs as the host non-root UID/GID (`1000:1000` on a root host) with `HOME=/home/node`, a controlled environment (host `CODEX_HOME` and provider credentials do not enter), bounded CPU/memory/swap/process count, isolated outputs and shared pnpm/Turbo caches.
   - A clean checkout is required. Use `--native-diagnostics` only to investigate on a host without Docker (or for the host-only fork-maintenance scope); it does not claim Docker-equivalent coverage.
   - Heavy runs acquire a host-wide reservation shared by every worktree. A native run waits for the existing fixed `bb-local-verification` scope instead of interrupting its owner. Watch queue output or inspect it with `node scripts/ci-queue.mjs status`. Cancel with Ctrl-C; reservations are released on exit and stale owners are recovered before capacity is reassigned.
   - Valid receipts are reused only for checks marked resumable. `--no-resume` forces execution. Receipts are bound to the revision, base, tree, lockfile, image, mode, definition, effective worker configuration and declared outputs.
   - When a check fails, fix the issue in the branch, commit, and rerun the same command until every check passes on the exact `HEAD` commit.
   - Pass `--full` only when verifying a release candidate or overriding affected-only selection.
   - Write evidence with `--report-file report.md` (or `.json`). The report separates passed, skipped, reused and unverified work and records the revision, image, budget, queue wait and coverage gaps.

3. **Domain review and SHA-bound PR evidence**:
   - If the change targets a PR that does not yet have a maintainer review for the current `HEAD` SHA, invoke the `domain-review` skill by name for that PR.
   - Match the report to the pushed head and check the hosted result separately. Reuse the saved report for the same revision instead of rerunning CI for publication. Refresh evidence if the revision changes. `--post-pr` checks for a clean tree and a matching remote PR head.

4. **Merge (when requested/authorized)**:
   - Report any `Unverified Platform Coverage` items (Windows or macOS native checks and host-only checks that cannot run on Linux) clearly before merging platform-touching changes.
   - When Actions is unavailable and merging the user's own verified PR is requested, merge using the repository admin bypass instead of disabling branch protection:
     ```sh
     gh pr merge <pr-number> -R invclaw/aina --squash --admin --delete-branch
     ```
   - After merge, fast-forward the root checkout on `main`, remove the temporary worktree with `git worktree remove` (without `--force`), and prune the merged local branch.

## Image and queue operations

- Build or inspect the pinned image: `node scripts/ci-image.mjs build` / `node scripts/ci-image.mjs show`. Update `docker/local-ci/image.json` and the Dockerfile together; `node scripts/ci-image.mjs verify-lock` rejects a floating base or a digest mismatch. Images are fully identical across machines only when `image.json` records a published digest; otherwise builds share the Dockerfile and base digest and receipts bind the local image ID.
- `node scripts/ci-queue.mjs status` shows host-wide active reservations and waiters. `--queue-timeout <ms>`, `--queue-dir <path>` and `--no-queue` exist for diagnosis; do not delete another worktree's active reservation.
- `node scripts/ci-receipts.mjs --status` shows local receipts; `--prune` removes expired ones.
