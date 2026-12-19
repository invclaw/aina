import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  bundleOptions,
  stageAgyLauncher,
  stageAgyUsage,
} from "./stage-usage.mjs";
import versions from "./versions.json" with { type: "json" };

const [repoArg, runtimeArg] = process.argv.slice(2);
const repo = resolve(repoArg);
const runtime = resolve(runtimeArg);
const root = join(runtime, "enhanced");
const source = import.meta.dirname;
const tmp = mkdtempSync(join(tmpdir(), "bb-enhanced-"));
const run = (cmd, args, cwd = tmp) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
function checkout(owner, project, sha) {
  const path = join(tmp, project);
  mkdirSync(path);
  run("curl", [
    "--retry",
    "3",
    "-fsSL",
    `https://codeload.github.com/${owner}/${project}/tar.gz/${sha}`,
    "-o",
    project + ".tgz",
  ]);
  run("tar", ["-xzf", project + ".tgz", "--strip-components=1", "-C", path]);
  return path;
}
function install(dir) {
  run("npm", ["ci", "--no-fund", "--no-audit", "--ignore-scripts"], dir);
}

try {
  mkdirSync(root);
  for (const file of [
    "versions.json",
    "cursor.mjs",
    "package.json",
    "package-lock.json",
    "README.md",
  ])
    copyFileSync(join(source, file), join(root, file));
  install(root);
  const modules = join(root, "node_modules");
  const bun = join(
    modules,
    process.arch === "arm64"
      ? "@oven/bun-linux-aarch64"
      : "@oven/bun-linux-x64-baseline",
  );
  copyFileSync(join(bun, "bin/bun"), join(root, "bun"));
  chmodSync(join(root, "bun"), 0o755);
  rmSync(join(bun, "bin"), { recursive: true });
  const cursor = checkout("hxy91819", "cursor-acp", versions.cursor);
  const { build } = await import(join(modules, "esbuild/lib/main.js"));
  const { buildAntigravityAcp } = await import(
    pathToFileURL(resolve(repo, "packages/antigravity-acp/scripts/build.mjs"))
      .href
  );
  const agySource = resolve(repo, "packages/antigravity-acp");
  const agyOut = join(root, "antigravity-acp");
  await buildAntigravityAcp({
    outDir: agyOut,
    sourceDir: agySource,
    esbuildBuild: build,
  });
  copyFileSync(join(agyOut, "LICENSE"), join(root, "ANTIGRAVITY-ACP-LICENSE"));
  copyFileSync(join(agyOut, "NOTICE"), join(root, "ANTIGRAVITY-ACP-NOTICE"));
  copyFileSync(
    join(agyOut, "BB-PLUGINS-LICENSE"),
    join(root, "BB-PLUGINS-LICENSE"),
  );
  const bundle = (entry, name, opts = {}) =>
    build({
      entryPoints: [entry],
      outfile: join(root, name + ".mjs"),
      ...bundleOptions,
      ...opts,
    });
  await bundle(join(cursor, "src/index.ts"), "cursor-agent", {
    packages: "external",
  });
  await bundle(join(cursor, "src/auth.ts"), "auth", { packages: "external" });
  for (const file of ["LICENSE", "NOTICE"])
    copyFileSync(join(cursor, file), join(root, "CURSOR-ACP-" + file));
  copyFileSync(
    join(cursor, "scripts/patch-cursor-sdk-attribution.mjs"),
    join(root, "patch.mjs"),
  );
  run(process.execPath, ["patch.mjs"], root);
  rmSync(join(root, "patch.mjs"));
  await stageAgyLauncher(repo, root, build);
  await stageAgyUsage(repo, root, build);
  for (const name of ["agy", "cursor"]) {
    const path = join(runtime, "bin", "bb-" + name);
    writeFileSync(
      path,
      `#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec "$root/bin/node" "$root/enhanced/${name}.mjs" "$@"
`,
      { mode: 0o755 },
    );
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
