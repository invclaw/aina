import { desktopVersion } from "./windows-desktop.mjs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function parseNpmPackFilename(rawJson) {
  const parsed = JSON.parse(rawJson);
  const entries = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object"
      ? Object.values(parsed)
      : [];
  if (entries.length !== 1 || typeof entries[0]?.filename !== "string") {
    throw new Error("Invalid npm pack result");
  }
  return entries[0].filename;
}

async function main() {
  const [repoArg, outputArg, tag] = process.argv.slice(2);
  if (
    !repoArg ||
    !outputArg ||
    !/^fork-v[0-9][A-Za-z0-9._-]*$/u.test(tag ?? "")
  ) {
    throw new Error(
      "Usage: node package-runtime.mjs <repo> <output> <fork-v...>",
    );
  }
  if (
    !["linux", "darwin"].includes(process.platform) ||
    !["x64", "arm64"].includes(process.arch)
  ) {
    throw new Error("Supported platforms: linux/darwin x64/arm64");
  }
  const repo = resolve(repoArg);
  const output = resolve(outputArg);
  const source = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  if (source !== process.env.GITHUB_SHA)
    throw new Error("Runtime checkout does not match release SHA");
  const name = `bb-${tag}-${process.platform}-${process.arch}`;
  const temp = await mkdtemp(join(tmpdir(), "bb-runtime-"));
  const runtime = join(temp, name);
  const nodeRoot = resolve(dirname(process.execPath), "..");
  function run(command, args, cwd = temp) {
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    });
  }

  try {
    await mkdir(output, { recursive: true });
    await mkdir(join(runtime, "bin"), { recursive: true });
    await writeFile(
      join(runtime, "package.json"),
      JSON.stringify({ private: true }, null, 2),
    );
    const packedFilename = parseNpmPackFilename(
      run("npm", [
        "pack",
        join(repo, "packages/bb-app"),
        "--pack-destination",
        temp,
        "--json",
      ]),
    );
    run(
      "npm",
      [
        "install",
        "--omit=dev",
        "--no-audit",
        "--no-fund",
        join(temp, packedFilename),
      ],
      runtime,
    );
    await copyFile(process.execPath, join(runtime, "bin/node"));
    await chmod(join(runtime, "bin/node"), 0o755);
    await copyFile(join(nodeRoot, "LICENSE"), join(runtime, "NODE-LICENSE"));
    await copyFile(join(repo, "LICENSE"), join(runtime, "LICENSE"));
    for (const [bin, entry] of [
      ["aina", "bb"],
      ["bb", "bb"],
      ["bb-app", "bb-app"],
      ["bb-server", "bb-server"],
      ["bb-host-daemon", "bb-host-daemon"],
    ]) {
      const wrapper = `#!/bin/sh\nset -eu\nruntime_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)\nexport PATH="$runtime_dir/bin:$PATH"\nexec "$runtime_dir/bin/node" "$runtime_dir/node_modules/bb-app/dist/${entry}.js" "$@"\n`;
      await writeFile(join(runtime, "bin", bin), wrapper, { mode: 0o755 });
    }
    const pkg = JSON.parse(
      await readFile(join(runtime, "node_modules/bb-app/package.json"), "utf8"),
    );
    const manifest = {
      tag,
      source,
      version: pkg.version,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
    };
    let setup = "";
    if (process.platform === "linux") {
      run(process.execPath, [
        join(import.meta.dirname, "enhanced/stage.mjs"),
        repo,
        runtime,
      ]);
      manifest.edition = "enhanced";
      manifest.updateVersion = desktopVersion(tag);
      if (manifest.updateVersion.split("-")[0] !== manifest.version)
        throw new Error("Linux release tag and bb-app version disagree");
      manifest.adapters = JSON.parse(
        await readFile(join(runtime, "enhanced/versions.json"), "utf8"),
      );
      setup =
        "See enhanced/README.md for AGY, Cursor SDK and optional plugins.\n";
    }
    await writeFile(
      join(runtime, "release.json"),
      JSON.stringify(manifest, null, 2) + "\n",
    );
    await writeFile(
      join(runtime, "README.txt"),
      `aina release ${tag}\nSource: ${source}\nPlatform: ${process.platform} ${process.arch}\n\nRun bin/bb-app to start aina, or bin/aina --help for the CLI (bin/bb is the same command).\nNode and production dependencies are included. No npm install is needed.\nKeep this directory intact; invoke the launchers directly instead of symlinking them.\nUser data stays in the normal BB data directory and is not included in this archive.\n${setup}\nDocumentation: https://github.com/invclaw/aina/blob/${tag}/docs/fork-maintenance.md\n`,
    );
    const archive = join(output, `${name}.tar.gz`);
    run("tar", ["-czf", archive, "-C", temp, name]);
    const digest = createHash("sha256")
      .update(await readFile(archive))
      .digest("hex");
    await writeFile(`${archive}.sha256`, `${digest}  ${name}.tar.gz\n`);
    process.stdout.write(`${archive}\n`);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await main();
}
