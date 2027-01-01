# Release from main

## Aina Nightly

[Nightly](../.github/workflows/linux-nightly.yml) runs on GitHub-hosted
runners at 18:00 UTC (02:00 the next day in Beijing). To run it on demand,
use `gh workflow run linux-nightly.yml -R invclaw/aina --ref main`.
The workflow pins the event commit, skips an unchanged last Nightly and
allocates one dated tag for every platform. It runs the Linux x64 release
checks without the SDK or a service install, and packages and smoke-tests the
Windows x64 desktop installer in parallel. A dispatch from another branch
builds both without publishing. To test Linux locally, fetch origin and run
`node scripts/local-release.mjs --no-sdk`.

Find **Linux Nightly** under [Releases](https://github.com/invclaw/aina/releases).
The title stays Linux-specific because Linux updaters select Nightly releases by it.
Download the Linux x64 archive and matching checksum, run
`sha256sum -c <archive>.sha256`, and extract the archive in a fresh directory.
Follow README.txt in the extracted directory. Preview builds can migrate data,
so use a separate test profile. The Linux fork updater uses this repository
and defaults to Stable. In Settings → Updates, enable the Nightly switch
or run `bb settings general linuxUpdateChannel nightly`. Use `stable` to switch
back without downgrading. The SDK accepts `linuxUpdateChannel` in
`system.updateGeneralSettings` alongside the other general settings.
The choice applies to manual and automatic updates. Linux Nightly updates
cover x64 only. If GitHub limits anonymous API calls, the updater tries
`gh api` as the service user. Sign in with `gh auth login` as that user or
wait for the limit to reset. No token is stored in application settings.

The Windows installer and its checksum are for manual installation only. The
installer is unsigned, so expect a SmartScreen warning. It uses the stable
desktop identity and install location, and its update feed is
`fork-desktop-latest`, so it never follows later Nightlies or upstream feeds.
Nightly does not publish Windows update metadata or a macOS build.

Only the publish job has write access. It requires the Linux build, checks the
archive again and attaches the Windows installer only when that build passed,
noting a missing installer in the release notes. It reserves a fresh dated tag
and publishes a pre-release without changing Latest.
A successful publication keeps the newest 14 automated Nightly releases and
leaves Git tags intact. Inspect failed steps in Actions. A rerun after a tag
collision needs a fresh build to allocate the next revision.

## Aina Windows Nightly

Windows Nightly is a separate per-user installation named `aina Nightly`
(application id `dev.invclaw.aina.nightly`). It updates from the
`fork-desktop-nightly` release and never reads or moves the stable
`fork-desktop-latest` channel. Stable Windows installs use the `aina` identity
and the stable channel.

Build, smoke-test and publish from a Windows x64 host with GitHub CLI access to
`invclaw/aina`:

```sh
node scripts/local-release.mjs --channel nightly --publish
```

The tag is a dated `fork-vX.Y.Z-YYYYMMDD.N` prerelease. The command builds
`aina-nightly-<version>-x64.exe`, runs the packaged desktop smoke test,
generates `nightly.yml` and `desktop-version-windows.json`, verifies every
checksum, then pushes the tag, uploads the immutable release assets and moves
the `fork-desktop-nightly` channel. Add `--draft` to stage assets without
moving the feed. Use `--tag` to append a build to an existing release.

Install by running the installer. It installs under the current user without
elevation. For an unattended smoke install use the NSIS silent flag:

```powershell
.\aina-nightly-<version>-x64.exe /S
```

Verify the installed application reports the Nightly build type in
Settings → Updates and that its feed
(`https://github.com/invclaw/aina/releases/download/fork-desktop-nightly/desktop-version-windows.json`)
returns the installed version. Windows installers are unsigned unless
`WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` are set, so SmartScreen warns before
running an unsigned build.

## Legacy full-platform workflow

The following runbook describes the `invclaw/bb` release workflow. In `invclaw/aina`,
the full-platform workflow is disabled. For pull requests follow
[Aina PR verification](ci-performance.md#aina-pr-verification). For an
explicitly requested local build use [local release](../.bb/skills/local-release/SKILL.md).

Every change goes through a PR, including lockfile proposals from the externally scheduled
`scripts/daily-security`. Run that job from the maintenance checkout with Git and GitHub CLI
access to invclaw/bb. Merging a PR does not request a release.

## Request and verify

1. Check the merged revision and the matching base version in `packages/bb-app/package.json`
   and `apps/desktop/package.json`. Choose a fresh `fork-vX.Y.Z-YYYYMMDD.N` with a positive
   revision. Use the next revision on the same day.
2. Dispatch **Release verified main** with
   `gh workflow run fork-release.yml -R invclaw/bb --ref main -f tag="$tag"`.
   Record the run ID and its head SHA. The event selects the main commit. Each job checks out
   that SHA even if main advances. The workflow serializes requests per tag and serializes
   publication across versions.
3. Watch with `gh run watch "$run" -R invclaw/bb --exit-status`. Both Linux runners test the
   launcher and packed app, then exercise startup, update and rollback in an isolated copy.
   Windows x64 builds and smoke-tests the installer. Configure both WINDOWS_CERTIFICATE_PFX
   and WINDOWS_CERTIFICATE_PASSWORD for signing or leave both unset for unsigned builds.
   The Apple Silicon job smoke-tests the packaged app and verifies the disk image.
   The universal SDK job packs and cold-installs the SDK.
4. Only after these checks does the publisher verify the downloaded checksums and provenance,
   push the exact SHA as a tag and upload to a draft. A tag alone proves no delivery.
   Check `gh release view "$tag" -R invclaw/bb --json isDraft,body,assets` for a public release
   with the recorded SHA, the unsigned Mac DMG and checksum, both Linux archives and
   checksums, SDK tarball, checksum and
   provenance JSON, installer, checksum, blockmap, latest.yml, desktop-version-windows.json
   and aina-fork-windows.json. Compare the Windows manifest on `fork-desktop-latest` with the
   dated release, accounting for any newer release. Linux reads dated GitHub Releases.

## macOS on Apple Silicon

Requires macOS 13 or later on an Apple Silicon Mac. Download the dated
`bb-<tag>-macos-arm64-unsigned.dmg` and its `.sha256` file from the same release.
In the download directory, run `shasum -a 256 -c bb-<tag>-macos-arm64-unsigned.dmg.sha256`
using the actual filename. After a successful check, open the DMG and drag bb to
Applications. Quit any existing bb app before replacing it and keep a backup.

The app uses a local ad hoc signature for Apple Silicon execution. It has no Apple
Developer ID or notarization. If macOS cannot verify the developer, follow
[Apple's instructions for opening a trusted app](https://support.apple.com/en-us/102445).
To update, download the next DMG and repeat these steps. This build does not
check for updates or install them automatically.

## Antigravity release evidence

Before releasing a commit that changes Antigravity (`packages/antigravity-acp`,
`plugins/provider-antigravity`, Antigravity migration or access handling, shared ACP
steering/fork behavior affecting `acp-agy`, or enhanced Linux packaging under
`scripts/fork-release/enhanced/`), run the isolated signed-in acceptance check against the
packaged build and record the artifact revision, archive SHA-256, host architecture, official
`agy` CLI version, and per-check results in [Antigravity baseline and delivery evidence](antigravity-baseline.md).

Releases unaffected by Antigravity changes may reuse the most recent recorded live evidence
for the unchanged Antigravity revision instead of re-running signed-in checks.

## Recovery

Use `gh run rerun "$run" -R invclaw/bb --failed` for a failed job. Rerun the entire original
run if artifacts expired or packaging was interrupted. A new dispatch can select a different
commit. A conflicting tag stops the push. Leave existing tags intact. Correct the input or
use a fresh version for a changed commit. A retry can refill an incomplete draft. Inspect
unexpected draft assets before removing them. Published assets are immutable in this flow.
If only Windows feed publication failed, retry the original run to repair the channel from
the dated release. The watermark prevents an older retry from replacing a newer feed.

## Installation and rollback

Follow the [enhanced Linux guide](../scripts/fork-release/enhanced/README.md) or verify the
Windows installer SHA-256 and run the per-user installer. Keep the previous installation,
arguments, data directory and a consistent backup. For a service, switch the working directory,
launcher and machine CLI together. Verify server and daemon health, CLI path, running version,
conversations, settings and provider choices on the target. Only this confirms installation.
If startup fails, stop the replacement, restore the previous paths and backup as needed,
then verify the old service and CLI. Keep historical releases available.
