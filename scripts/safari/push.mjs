import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { checkMappings } from "../lib/ci-paths.mjs";

import { relatedTests } from "./related.mjs";
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 16777216,
  }).trimEnd();
const files = new Set();
for (const line of readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const [, sha, ref, remote] = line.split(" ");
  if (!ref.startsWith("refs/heads/") || /^0+$/u.test(sha)) continue;
  if (sha !== git("rev-parse", "HEAD"))
    throw new Error("Check out the outgoing branch before pushing");
  const base = git(
    "merge-base",
    /^0+$/u.test(remote) ? "origin/main" : remote,
    sha,
  );
  try {
    checkMappings({ base, head: sha });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  for (const path of git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    base,
    sha,
    "--",
  )
    .split("\0")
    .filter(Boolean))
    files.add(path);
}
const owners = new Map();
const commands = [];
function owner(dir) {
  if (!owners.has(dir)) {
    const manifest = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    );
    owners.set(dir, { manifest, paths: [], allTests: false });
  }
  return owners.get(dir);
}
for (const file of files) {
  if (file === "docs/lifecycle-diagrams.md")
    owner("packages/domain").paths.push("test/lifecycle-diagram.test.ts");
  if (file === "docs/provider-plugin-api.md")
    owner("packages/plugin-sdk").paths.push(
      "src/__tests__/provider-plugin-doc.test.ts",
    );
  if (file === "docs/api_to_audit.md")
    owner("packages/plugin-sdk").paths.push(
      "src/__tests__/api-audit-registry.test.ts",
      "src/__tests__/provider-bridge-scheduled-removals.test.ts",
    );
  if (/^(?:scripts\/|\.github\/workflows\/|turbo\.json$)/u.test(file))
    owner("packages/scripts").allTests = true;
  const match = /^((?:apps|packages|plugins|tests)\/[^/]+)\/(.+)$/u.exec(file);
  if (!match || !existsSync(match[1] + "/package.json")) continue;
  const [, dir, path] = match;
  owner(dir).paths.push(path);
}
const types = [];
for (const [dir, { manifest, paths, allTests }] of owners) {
  const tests = allTests ? [] : relatedTests(dir, paths);
  const filter = "--filter=" + manifest.name;
  if (manifest.scripts?.typecheck) types.push(filter);
  if (manifest.scripts?.test)
    commands.push([
      "test",
      filter,
      ...(tests.length && manifest.scripts.test.includes("vitest run")
        ? ["--", ...tests]
        : []),
    ]);
}
if (types.length) commands.unshift(["typecheck", ...types]);
const checkI18n = [...files].some((file) =>
  /^(?:(?:apps\/app\/src|packages\/(?:shared-ui|thread-view)\/src|plugins)\/.+\.(?:[jt]sx?|json)|packages\/domain\/src\/locale\.ts|scripts\/(?:check-i18n(?:\.test)?\.mjs|i18n-baseline\.json))$/u.test(
    file,
  ),
);
console.log(JSON.stringify({ files: [...files], commands, checkI18n }));
function shellJoin(argv) {
  return argv
    .map((arg) =>
      /^[A-Za-z0-9_./:=@%+-]+$/u.test(arg)
        ? arg
        : `'${arg.replaceAll("'", "'\\''")}'`,
    )
    .join(" ");
}
if ((checkI18n || commands.length) && !process.argv.includes("--dry-run")) {
  if (git("status", "--porcelain"))
    throw new Error("Push checks require a clean checkout");
  if (checkI18n)
    execFileSync(process.execPath, ["scripts/check-i18n.mjs"], {
      stdio: "inherit",
    });
  if (!commands.length) process.exit(0);
  if (process.platform === "linux") {
    const script = commands
      .map((args) => shellJoin(["pnpm", "exec", "turbo", "run", ...args]))
      .join(" && ");
    execFileSync(
      "scripts/run-resource-isolated",
      ["--", "bash", "-c", script],
      {
        stdio: "inherit",
      },
    );
  } else {
    for (const args of commands)
      execFileSync("pnpm", ["exec", "turbo", "run", ...args], {
        stdio: "inherit",
      });
  }
}
