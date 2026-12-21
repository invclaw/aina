import assert from "node:assert/strict";
import test from "node:test";
import { parseNpmPackFilename } from "./fork-release/package-runtime.mjs";
import {
  buildReleaseNotes,
  buildReleaseSteps,
  computeNextTag,
  detectHostTarget,
  parseCliArgs,
} from "./local-release.mjs";

await test("parseNpmPackFilename supports npm 11 array and npm 12 object JSON formats", () => {
  assert.equal(
    parseNpmPackFilename(JSON.stringify([{ filename: "bb-app-0.52.0.tgz" }])),
    "bb-app-0.52.0.tgz",
  );
  assert.equal(
    parseNpmPackFilename(
      JSON.stringify({ "bb-app": { filename: "bb-app-0.52.0.tgz" } }),
    ),
    "bb-app-0.52.0.tgz",
  );
  assert.throws(() => parseNpmPackFilename("[]"), /Invalid npm pack result/);
});

await test("detectHostTarget adapts to native Linux, macOS arm64, and Windows x64 hosts", () => {
  assert.deepEqual(detectHostTarget("linux", "x64"), {
    kind: "linux-runtime",
    platform: "linux",
    arch: "x64",
    label: "linux-x64",
    defaultWithSdk: true,
    supportsInstall: true,
  });
  assert.equal(detectHostTarget("linux", "arm64").label, "linux-arm64");
  assert.equal(detectHostTarget("darwin", "arm64").kind, "macos-desktop");
  assert.equal(detectHostTarget("win32", "x64").kind, "windows-desktop");
  assert.throws(
    () => detectHostTarget("darwin", "x64"),
    /Unsupported local release host/,
  );
});

await test("computeNextTag increments dated fork revisions cleanly", () => {
  assert.equal(
    computeNextTag({
      version: "0.52.0",
      date: "20261218",
      existingTags: [
        "fork-v0.52.0-20261217.3",
        "fork-v0.52.0-20261218.1",
        "fork-v0.52.0-20261218.2",
      ],
    }),
    "fork-v0.52.0-20261218.3",
  );
  assert.equal(
    computeNextTag({
      version: "0.52.0",
      date: "20261219",
      existingTags: ["fork-v0.52.0-20261218.2"],
    }),
    "fork-v0.52.0-20261219.1",
  );
});

await test("parseCliArgs validates flags and host-specific constraints", () => {
  const linuxTarget = detectHostTarget("linux", "x64");
  const macTarget = detectHostTarget("darwin", "arm64");

  const linuxOpts = parseCliArgs(["--install", "--dry-run"], linuxTarget);
  assert.equal(linuxOpts.withSdk, true);
  assert.equal(linuxOpts.install, true);
  assert.equal(linuxOpts.repo, "invclaw/aina");
  assert.equal(
    parseCliArgs(["--publish", "--repo", "example/fork"], linuxTarget).repo,
    "example/fork",
  );

  const macOpts = parseCliArgs(["--publish", "--draft"], macTarget);
  assert.equal(macOpts.withSdk, false);
  assert.equal(macOpts.draft, true);

  assert.throws(
    () => parseCliArgs(["--install"], macTarget),
    /--install is only supported on Linux/,
  );
  assert.throws(
    () => parseCliArgs(["--draft"], linuxTarget),
    /--draft requires --publish/,
  );
  assert.throws(
    () => parseCliArgs(["--tag", "v0.52.0"], linuxTarget),
    /Invalid --tag/,
  );
});

await test("buildReleaseSteps selects native pipeline per host platform", () => {
  const base = {
    tag: "fork-v0.52.0-20261218.2",
    sourceSha: "10b21a274e516c86c68fc649169161556814be0a",
    outputDir: "/tmp/out",
    repoSlug: "invclaw/aina",
    skipMaintenanceTests: false,
    runnerTemp: "/tmp/run",
    hasWebkit16: false,
  };

  const linuxSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("linux", "x64"),
    withSdk: true,
  }).map((step) => step.id);
  assert.deepEqual(linuxSteps, [
    "verify-tag",
    "install-deps",
    "fork-maintenance",
    "launcher-check",
    "smoke-tarball",
    "check-native-modules",
    "package-runtime",
    "smoke-runtime",
    "package-and-smoke-sdk",
  ]);

  const macSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("darwin", "arm64"),
    withSdk: false,
  }).map((step) => step.id);
  assert.deepEqual(macSteps, [
    "verify-tag",
    "install-deps",
    "build-and-smoke-macos-dmg",
  ]);

  const winSteps = buildReleaseSteps({
    ...base,
    hostTarget: detectHostTarget("win32", "x64"),
    withSdk: false,
  }).map((step) => step.id);
  assert.deepEqual(winSteps, [
    "install-deps",
    "configure-windows-version",
    "build-windows-installer",
    "smoke-windows-desktop",
    "windows-version-feed",
    "stage-windows-assets",
    "verify-windows-assets",
  ]);

  const notes = buildReleaseNotes({
    repoSlug: "invclaw/aina",
    tag: base.tag,
    sourceSha: base.sourceSha,
    hostLabels: ["linux-x64"],
    withSdk: true,
  });
  assert.match(notes, /commit 10b21a274e516c86c68fc649169161556814be0a\./);
  assert.match(notes, /linux-x64/);
});
