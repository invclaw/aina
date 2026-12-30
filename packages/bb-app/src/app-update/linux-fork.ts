import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import {
  readForkMetadata,
  type AppUpdateTarget,
  parseLinuxRelease,
  readLinuxFork,
  runningLinuxFork,
} from "@bb/config/app-update";
import { forkReleaseDownloadUrl } from "@bb/config/fork-release";
import {
  formatNpmRevisionInstallDir,
  formatNpmRevisionPackageRoot,
  isUsableNpmRevision,
  type InstallNpmRevisionArgs,
} from "./npm-revision.js";
import { runCheckedCommand } from "./run-command.js";

export function forkRuntimeRoot(packageRoot: string) {
  return resolve(packageRoot, "../..");
}

export async function installLinuxFork(
  args: InstallNpmRevisionArgs &
    Pick<Extract<AppUpdateTarget, { kind: "npm" }>, "fork">,
  fetchImpl: typeof fetch = fetch,
) {
  const { arch } = process;
  if (arch !== "x64" && arch !== "arm64")
    throw new Error(`Unsupported Linux architecture: ${arch}`);
  const match = /^(\d+\.\d+\.\d+)-fork\.(\d{8})\.(\d+)$/u.exec(args.version);
  if (!match) throw new Error("Invalid Linux fork target");
  const tag = "fork-v" + match[1] + "-" + match[2] + "." + match[3];
  const signal = AbortSignal.any([
    AbortSignal.timeout(600000),
    ...(args.signal ? [args.signal] : []),
  ]);
  args.onStep("Checking GitHub release " + tag);
  const metadata = await readForkMetadata(tag, fetchImpl, signal);
  const release = parseLinuxRelease(metadata, arch, args.fork?.channel);
  if (
    release?.version !== args.version ||
    (args.fork && args.fork.source !== release.source)
  )
    throw new Error(`Missing or mismatched Linux ${arch} release`);
  const sameVersion = args.version === runningLinuxFork?.updateVersion;
  if (
    sameVersion &&
    (!release.source || runningLinuxFork?.source === release.source)
  )
    throw new Error("Invalid Linux fork target");
  const directory = sameVersion
    ? args.version + "+" + release.source
    : args.version;
  const dir = formatNpmRevisionInstallDir(args.dataDir, directory);
  const revision = {
    kind: "npm" as const,
    packageRoot: formatNpmRevisionPackageRoot(args.dataDir, directory),
    version: args.version,
    ...(release.source ? { forkSource: release.source } : {}),
  };
  await mkdir(resolve(dir, ".."), { recursive: true });
  const temp = await mkdtemp(resolve(dir, "../.staging-"));
  try {
    args.onStep("Downloading " + release.archive);
    const response = await fetchImpl(
      forkReleaseDownloadUrl + "/" + tag + "/" + release.archive,
      { signal },
    );
    if (!response.ok || !response.body)
      throw new Error("Linux package download failed: HTTP " + response.status);
    const archive = join(temp, release.archive);
    const hash = createHash("sha256");
    let size = 0;
    await pipeline(
      response.body,
      async function* (chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > release.size)
            throw new Error("Linux archive exceeds the published size");
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(archive),
      { signal },
    );
    if (size !== release.size || hash.digest("hex") !== release.sha256)
      throw new Error("Linux archive checksum mismatch");
    args.onStep("Verifying " + tag);
    await runCheckedCommand(args.runner, "Extract Linux runtime", {
      command: "tar",
      args: ["-xzf", archive],
      cwd: temp,
      signal,
      onLine: args.onLine,
      timeoutMs: 120000,
    });
    const root = join(temp, basename(release.archive, ".tar.gz"));
    const pkg = join(root, "node_modules/bb-app");
    if (
      readLinuxFork(root)?.tag !== tag ||
      !isUsableNpmRevision({ ...revision, packageRoot: pkg }, true) ||
      !["bb", "bb-app", "bb-agy", "bb-cursor"].every((name) =>
        existsSync(join(root, "bin", name)),
      )
    )
      throw new Error("Incomplete or mismatched Linux runtime");
    const check = await runCheckedCommand(args.runner, "Check Linux runtime", {
      command: join(root, "bin/node"),
      args: [
        "-e",
        "require('better-sqlite3')(':memory:').close();require('node-pty')",
      ],
      cwd: pkg,
      signal,
      onLine: args.onLine,
      timeoutMs: 60000,
    });
    if (check.signal !== null) throw new Error("Runtime check interrupted");
    signal.throwIfAborted();
    await rm(dir, { recursive: true, force: true });
    await rename(root, dir);
    return revision;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
