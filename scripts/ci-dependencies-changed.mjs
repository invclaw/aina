import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const DIRECT_DEP_FILE =
  /(?:^|\/)\.npmrc$|^pnpm-(?:lock|workspace)\.yaml$|^\.pnpmfile\.cjs$|^patches\//u;

const PACKAGE_DEP_KEYS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
  "bundledDependencies",
  "bundleDependencies",
  "overrides",
  "resolutions",
  "packageManager",
  "engines",
  "pnpm",
];

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

function depSnapshot(raw) {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid package.json");
  }
  const snapshot = {};
  for (const key of PACKAGE_DEP_KEYS) {
    if (parsed[key] !== undefined) snapshot[key] = canonicalValue(parsed[key]);
  }
  return JSON.stringify(snapshot);
}

function packageDepsChanged(cwd, base, path) {
  try {
    const read = (ref) =>
      execFileSync("git", ["show", `${ref}:${path}`], {
        cwd,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    return depSnapshot(read(base)) !== depSnapshot(read("HEAD"));
  } catch {
    return true;
  }
}

export function dependenciesChanged(base, { cwd = process.cwd() } = {}) {
  if (!base) return true;
  try {
    const paths = execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"],
      { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    )
      .split("\0")
      .filter(Boolean);
    for (const path of paths) {
      if (path.startsWith("bb-box/")) continue;
      if (DIRECT_DEP_FILE.test(path)) return true;
      if (
        /(?:^|\/)package\.json$/u.test(path) &&
        packageDepsChanged(cwd, base, path)
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  process.stdout.write(`${dependenciesChanged(process.argv[2])}\n`);
}
