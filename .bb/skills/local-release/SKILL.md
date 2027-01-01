---
name: local-release
description: Build, smoke-verify, optionally install locally, or publish a host-native BB fork release via scripts/local-release.mjs.
disable-model-invocation: true
---

# Local adaptive release

Run this manually on a developer or server machine when GitHub Actions is unavailable or when building a host-native release package directly from `origin/main`.

Each machine builds only its own native platform artifact (`linux-x64`, `linux-arm64`, `macos-arm64`, or `windows-x64`), plus the universal Plugin SDK tarball by default on Linux. Multiple machines can upload their verified native artifacts into the same GitHub Release tag without clobbering one another.

## Steps

1. **Sync `origin/main` and preview the plan**:
   - Run `git fetch origin` in the repository root (keep the root checkout on `main`; the script builds inside a clean detached worktree and removes it afterward).
   - Preview the adaptive target, auto-incremented tag, and step list:
     ```sh
     node scripts/local-release.mjs --dry-run
     ```
2. **Build and smoke-verify**:
   - Build artifacts into `.local/releases/<tag>` (no service replacement or remote publish yet):
     ```sh
     node scripts/local-release.mjs
     ```
   - Pass `--tag fork-vX.Y.Z-YYYYMMDD.N` to target a specific tag (required when appending a second machine's native build to an existing release).
   - On Linux, pass `--no-sdk` to skip the universal Plugin SDK tarball if only upgrading the local host runtime.
   - On Windows, pass `--channel nightly` to build the separate `aina Nightly` desktop installer, which publishes and updates from `fork-desktop-nightly` instead of `fork-desktop-latest`.
3. **Install onto the local Linux service (when requested/authorized)**:
   - On a new machine, copy `config/local-aggregate-web.example.json` to the ignored `config/local-aggregate-web.json` and fill in the running service's values.
   - Set `machineCli.home` and `machineCli.dataDir` to the CLI user's home and enrollment directory when `bb` came from the machine installer. Omit `machineCli` when `~/.local/bin/bb` runs the release package directly and you install as that user.
   - Confirm `bb settings show --json` has `generalSettings.resumeThreadsAfterRestart == true` before scheduling a cutover from inside a BB thread.
   - Run with `--install` to extract to `~/.local/opt/bb/bb-<tag>-linux-<arch>`, validate via `scripts/fork-cutover.mjs` and `scripts/fork-machine-cli.mjs check`, and schedule an independent `systemd-run` cutover with automatic rollback:
     ```sh
     node scripts/local-release.mjs --install
     ```
   - When the database migrations differ from the installed release, the cutover copies the stopped `bb.db` to `<dataDir>/db-backups/<cutover-id>` before upgrading. Allow downtime and free space for that copy. Rollback restores it and keeps the failed upgrade's database beside it. Only the newest backup is kept, and the next successful install removes it.
   - The automatic backup leaves out plugin data and configuration. If the upgrade changes them, back them up before running `--install`.
   - After BB restarts and resumes this thread, inspect the cutover result JSON, `/health`, `/api/v1/system/version`, clean-env `bb --version`, `bb status`, and `bb plugin list`, then remove the completed transient systemd unit and cutover script.
   - Then follow the [external plugin update checklist](../../../docs/feature-index.md#updating-external-plugins).
4. **Publish to GitHub Releases (when requested/authorized)**:
   - The tag goes to `origin`. The release defaults to `invclaw/aina`. For a different fork, pass `--repo <owner/repo>` matching that checkout's origin.
   - Run with `--publish` (optionally `--draft` while assembling assets across Linux, macOS, and Windows machines):
     ```sh
     node scripts/local-release.mjs --tag <fork-tag> --publish
     ```
   - `--publish` pushes the tag idempotently, verifies commit SHA parity if the release already exists, uploads this host's verified checksums and artifacts, and updates the Windows desktop channel only when Windows desktop artifacts were built on a Windows host: `fork-desktop-latest` for stable or `fork-desktop-nightly` with `--channel nightly`.
