#!/usr/bin/env bash
set -euo pipefail

: "${GH_REPO:?}" "${RELEASE_TAG:?}" "${GITHUB_SHA:?}"
node scripts/fork-release/verify-sdk.mjs release "$RELEASE_TAG" "$GITHUB_SHA"
node scripts/fork-release/windows-desktop.mjs verify release "$RELEASE_TAG" "$GITHUB_SHA" > windows-assets.txt
windows_assets=()
while IFS= read -r asset; do windows_assets+=("$asset"); done < windows-assets.txt
cd release

dmg="bb-${RELEASE_TAG}-macos-arm64-unsigned.dmg"
test "$(<macos-source.txt)" = "$GITHUB_SHA"
test -s "$dmg"
test "$(sha256sum "$dmg")" = "$(<"$dmg.sha256")"
assets=("$dmg" "$dmg.sha256")
for arch in x64 arm64; do
  archive="bb-${RELEASE_TAG}-linux-${arch}.tar.gz"
  node --input-type=module - "$archive" "$arch" <<'NODE'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { desktopVersion } from "../scripts/fork-release/windows-desktop.mjs";

const [archive, arch] = process.argv.slice(2);
const hash = createHash("sha256");
for await (const chunk of createReadStream(archive)) hash.update(chunk);
assert.equal(readFileSync(archive + ".sha256", "utf8"), `${hash.digest("hex")}  ${archive}\n`);
const path = archive.slice(0, -".tar.gz".length) + "/release.json";
const manifest = JSON.parse(execFileSync("tar", ["-xOf", archive, path], { encoding: "utf8" }));
assert.equal(manifest.tag, process.env.RELEASE_TAG);
assert.equal(manifest.source, process.env.GITHUB_SHA);
assert.equal(manifest.platform, "linux");
assert.equal(manifest.arch, arch);
assert.equal(manifest.edition, "enhanced");
assert.equal(manifest.updateVersion, desktopVersion(manifest.tag));
assert.equal(manifest.version, manifest.updateVersion.split("-")[0]);
NODE
  assets+=("$archive" "$archive.sha256")
done

sdk="bb-plugin-sdk-${RELEASE_TAG}"
assets+=("$sdk.tgz" "$sdk.tgz.sha256" "$sdk.json")
assets+=("${windows_assets[@]}")

cat > release-notes.md <<EOF
Prebuilt BB from commit ${GITHUB_SHA}.

For Linux x64 and ARM64, use Settings → Updates or bb updates app apply --when-idle to upgrade from this fork. Older packages showing npm as their source need one manual upgrade.

Both Linux archives include AGY and Cursor SDK adapters and the AGY hook, running on BB's bundled Node runtime without Bun. Install and sign in to the official agy CLI for AGY (Full access), or run bin/bb-cursor login for Cursor (Auto Review). See [optional plugins and setup](https://github.com/${GH_REPO}/blob/${RELEASE_TAG}/scripts/fork-release/enhanced/README.md).

The universal Plugin SDK npm tarball and provenance JSON come from the same commit. They are for plugin development; SDK package names and versions match the source checkout.

For Apple Silicon (macOS 13+), download the unsigned DMG and its SHA-256. This build has no Apple Developer ID or notarization. Verify the checksum, drag bb to Applications and update manually from this repository. See [Mac installation](https://github.com/${GH_REPO}/blob/${RELEASE_TAG}/docs/fork-maintenance.md#macos-on-apple-silicon).

This release also includes self-hosted Linux runtimes and a Windows x64 desktop installer. For Linux, choose linux-x64 for x86_64 or linux-arm64 for aarch64, verify the archive checksum, extract it, then run bin/bb-app or bin/bb --help. For Windows, verify the .exe checksum and run the per-user installer. Windows builds without a configured signing certificate are unsigned.

The Windows desktop uses the fork-desktop-latest update channel in this fork. Its prerelease version includes the fork date and revision; it does not update from upstream desktop feeds. Windows provenance and SHA-256 hashes are recorded in aina-fork-windows.json.

Node, the web app, server, host daemon, CLI and built-in plugins are included. No source checkout, pnpm or compilation is needed on the target machine.

Linux requires glibc 2.35 or newer (Ubuntu 22.04 or equivalent). Runtime and data migration behavior follows the upstream BB version; keep the existing data directory and stop the old instance before starting the replacement.

[Installation and release instructions](https://github.com/${GH_REPO}/blob/${RELEASE_TAG}/docs/fork-maintenance.md)
EOF

bash ../scripts/fork-release/tag.sh

verify_assets() {
    node --input-type=module - "$GITHUB_SHA" "${assets[@]}" <<'NODE'
import fs from "node:fs";
const release = JSON.parse(fs.readFileSync("release-state.json"));
const [source, ...expected] = process.argv.slice(2);
if (release.assets.length !== expected.length || !release.body.includes(`commit ${source}.`) || expected.some(name => !release.assets.some(asset => asset.name === name && asset.size > 0))) {
  throw new Error("Release does not match the source or expected assets");
}
NODE
}

if gh release view "$RELEASE_TAG" --json isDraft,body,assets > release-state.json; then
  if node --input-type=module -e 'import fs from "node:fs"; process.exit(JSON.parse(fs.readFileSync("release-state.json")).isDraft ? 1 : 0)'; then
    verify_assets
    echo "Release $RELEASE_TAG is already published; keeping its existing assets."
    cd ..
    node scripts/fork-release/publish-windows-feed.mjs release "$RELEASE_TAG" "$GITHUB_SHA"
    exit 0
  fi
  gh release edit "$RELEASE_TAG" --title "BB fork $RELEASE_TAG" --notes-file release-notes.md
else
  gh release create "$RELEASE_TAG" --verify-tag --draft --title "BB fork $RELEASE_TAG" --notes-file release-notes.md
fi

gh release upload "$RELEASE_TAG" "${assets[@]}" --clobber
gh release view "$RELEASE_TAG" --json isDraft,body,assets > release-state.json
verify_assets
gh release edit "$RELEASE_TAG" --draft=false --latest=false
gh release view "$RELEASE_TAG" --json url --jq .url
cd ..
node scripts/fork-release/publish-windows-feed.mjs release "$RELEASE_TAG" "$GITHUB_SHA"
