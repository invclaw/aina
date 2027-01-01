import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  readForkMetadata,
  parseLinuxRelease,
  readLinuxFork,
} from "../src/linux-fork.js";

it("distinguishes a tag, a published update and the installed runtime", () => {
  const tag = "fork-v1.0.0-20261217.1";
  const version = "1.0.0-fork.20261217.1";
  for (const arch of ["x64", "arm64"] as const) {
    const release = {
      tag_name: tag,
      prerelease: false,
      assets: [
        {
          name: `bb-${tag}-linux-${arch}.tar.gz`,
          size: 10,
          digest: "sha256:" + "a".repeat(64),
        },
      ],
    };
    expect(parseLinuxRelease({ tag_name: tag }, arch)).toBeNull();
    expect(parseLinuxRelease({ ...release, draft: true }, arch)).toBeNull();
    expect(parseLinuxRelease({ ...release, draft: false }, arch)?.version).toBe(
      version,
    );
  }
  if (process.arch !== "x64" && process.arch !== "arm64") return;
  const root = mkdtempSync(join(tmpdir(), "bb-install-"));
  try {
    expect(readLinuxFork(root)).toBeNull();
    const source = "a".repeat(40);
    writeFileSync(
      join(root, "release.json"),
      JSON.stringify({
        tag,
        source,
        version: "1.0.0",
        updateVersion: version,
        arch: process.arch,
        platform: "linux",
      }),
    );
    expect(readLinuxFork(root)).toBeNull();
    mkdirSync(join(root, "enhanced"));
    writeFileSync(join(root, "enhanced/versions.json"), "{}");
    expect(readLinuxFork(root)?.source).toBe(source);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("selects automated Nightlies by their title only", () => {
  const tag = "fork-v1.0.0-20261231.1";
  const nightly = {
    tag_name: tag,
    draft: false,
    prerelease: true,
    target_commitish: "b".repeat(40),
    assets: [
      {
        name: `bb-${tag}-linux-x64.tar.gz`,
        size: 10,
        digest: "sha256:" + "a".repeat(64),
      },
      { name: "bb-1.0.0-fork.20261231.1-x64.exe", size: 10 },
    ],
  };
  const title = (name: string) =>
    parseLinuxRelease({ ...nightly, name }, "x64", "nightly")?.source ?? null;
  expect(title("aina Nightly " + tag)).toBe("b".repeat(40));
  expect(title("Linux Nightly " + tag)).toBeNull();
  expect(title("Beta")).toBeNull();
  expect(title("aina Nightly fork-v1.0.0-20261230.1")).toBeNull();
  expect(
    parseLinuxRelease({ ...nightly, name: "aina Nightly " + tag }, "x64"),
  ).toBeNull();
});

it("uses the signed-in GitHub CLI only for rate limits on the fork feed", async () => {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "fork-gh-"));
  const path = process.env.PATH;
  try {
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/sh
printf '"%s"' "$*"
`,
      {
        mode: 0o755,
      },
    );
    process.env.PATH = dir;
    const fetchLimited = async () =>
      new Response(null, {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      });
    const signal = AbortSignal.timeout(5000);
    await expect(readForkMetadata(null, fetchLimited, signal)).resolves.toBe(
      "api --hostname github.com /repos/invclaw/aina/releases?per_page=30",
    );
    await expect(
      readForkMetadata("fork-v1.0.0-20261217.1", fetchLimited, signal),
    ).resolves.toBe(
      "api --hostname github.com /repos/invclaw/aina/releases/tags/fork-v1.0.0-20261217.1",
    );
    await expect(
      readForkMetadata(
        null,
        async () => new Response(null, { status: 403 }),
        signal,
      ),
    ).rejects.toThrow("HTTP 403");
    await expect(
      readForkMetadata("../private", fetchLimited, signal),
    ).rejects.toThrow("Invalid release tag");
  } finally {
    if (path === undefined) delete process.env.PATH;
    else process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  }
});
