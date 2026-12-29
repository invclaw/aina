import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface AdapterAssets {
  entry: string;
  pluginDir: string | null;
  usageEntry: string | null;
}

const HOOK_FILES = [
  "plugin.json",
  "hooks.json",
  "steer-hook.mjs",
  "schedule-hook.mjs",
];
const SELF_ASSETS_MARKER = "/*BB_AGY_ASSETS:";

export function asarUnpackedPath(value: string): string {
  return value.replace(/([\\/])app\.asar(?=[\\/]|$)/g, "$1app.asar.unpacked");
}

function realPath(value: string): string | null {
  for (const candidate of [asarUnpackedPath(value), value]) {
    try {
      if (existsSync(candidate)) return resolve(candidate);
    } catch {}
  }
  return null;
}

function realDirectory(value: string): string | null {
  const found = realPath(value);
  if (found === null) return null;
  try {
    return statSync(found).isDirectory() ? found : null;
  } catch {
    return null;
  }
}

function isHookBundle(dir: string): boolean {
  return HOOK_FILES.every((file) => existsSync(join(dir, file)));
}

function candidateRoots(baseDir: string): string[] {
  return [
    join(baseDir, "antigravity-acp"),
    join(baseDir, "dist", "antigravity-acp"),
    join(baseDir, "..", "dist", "antigravity-acp"),
  ];
}

export function materializeEmbeddedAdapterAssets(
  files: Record<string, string>,
): AdapterAssets | null {
  const entries = validatedEntries(files);
  if (entries.length === 0) return null;
  const hash = createHash("sha256");
  for (const [relativePath, contents] of entries) {
    hash.update(relativePath);
    hash.update("\0");
    hash.update(contents);
    hash.update("\0");
  }
  const owner =
    typeof process.getuid === "function"
      ? `uid-${process.getuid()}`
      : `run-${randomUUID()}`;
  const cacheRoot = secureCacheRoot(owner);
  const target =
    cacheRoot === null
      ? mkdtempSync(join(tmpdir(), "bb-agy-adapter-"))
      : join(cacheRoot, hash.digest("hex").slice(0, 16));
  if (cacheRoot !== null) pruneCache(cacheRoot, target);
  if (isSecureMaterialization(target)) return assetsAt(target);

  const staging =
    cacheRoot === null
      ? target
      : mkdtempSync(join(tmpdir(), "bb-agy-adapter-"));
  try {
    for (const [relativePath, contents] of entries) {
      const output = join(staging, ...relativePath.split("/"));
      mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
      writeFileSync(output, Buffer.from(contents, "base64"), {
        mode: 0o600,
      });
    }
    writeFileSync(join(staging, ".complete"), "", { mode: 0o600 });
    if (cacheRoot === null) return assetsAt(staging);
    try {
      renameSync(staging, target);
      return assetsAt(target);
    } catch {
      if (isSecureMaterialization(target)) {
        rmSync(staging, { recursive: true, force: true });
        return assetsAt(target);
      }
      return assetsAt(staging);
    }
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function secureCacheRoot(owner: string): string | null {
  const root = join(tmpdir(), `bb-agy-adapter-${owner}`);
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const stats = statSync(root);
    if (!stats.isDirectory() || (stats.mode & 0o077) !== 0) return null;
    if (typeof process.getuid === "function" && stats.uid !== process.getuid())
      return null;
    return root;
  } catch {
    return null;
  }
}

function pruneCache(cacheRoot: string, keep: string): void {
  const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
  try {
    for (const entry of readdirSync(cacheRoot, { withFileTypes: true })) {
      const candidate = join(cacheRoot, entry.name);
      if (!entry.isDirectory() || candidate === keep) continue;
      try {
        if (statSync(candidate).mtimeMs < cutoff)
          rmSync(candidate, { recursive: true, force: true });
      } catch {}
    }
  } catch {}
}

function validatedEntries(files: unknown): Array<[string, string]> {
  if (typeof files !== "object" || files === null || Array.isArray(files))
    throw new Error("Invalid embedded Antigravity adapter assets");
  return Object.entries(files)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([relativePath, contents]) => {
      const parts = relativePath.split("/");
      if (
        relativePath.startsWith("/") ||
        parts.some((part) => part === "" || part === "." || part === "..") ||
        typeof contents !== "string"
      ) {
        throw new Error(
          `Invalid embedded Antigravity adapter asset: ${relativePath}`,
        );
      }
      return [relativePath, contents];
    });
}

function isSecureMaterialization(directory: string): boolean {
  try {
    const stats = statSync(directory);
    if (!stats.isDirectory() || (stats.mode & 0o077) !== 0) return false;
    if (typeof process.getuid === "function" && stats.uid !== process.getuid())
      return false;
    return existsSync(join(directory, ".complete"));
  } catch {
    return false;
  }
}

function assetsAt(root: string): AdapterAssets | null {
  const entry = realPath(join(root, "agy-entry.mjs"));
  if (entry === null) return null;
  const pluginDir = realDirectory(join(root, "plugin"));
  return {
    entry,
    pluginDir: pluginDir !== null && isHookBundle(pluginDir) ? pluginDir : null,
    usageEntry: realPath(join(root, "usage.mjs")),
  };
}

export function resolveAdapterAssets(
  baseDir: string,
  embedded: Record<string, string> = {},
): AdapterAssets | null {
  for (const root of candidateRoots(baseDir)) {
    const assets = assetsAt(root);
    if (assets !== null) return assets;
  }
  return materializeEmbeddedAdapterAssets(embedded);
}

export function readSelfEmbeddedAdapterAssets(
  moduleUrl: string,
): Record<string, string> {
  let source: string;
  try {
    source = readFileSync(fileURLToPath(moduleUrl), "utf8");
  } catch {
    return {};
  }
  const start = source.lastIndexOf(SELF_ASSETS_MARKER);
  if (start < 0) return {};
  const tail = source.slice(start).trimEnd();
  if (!tail.endsWith("*/")) return {};
  const end = source.indexOf("*/", start + SELF_ASSETS_MARKER.length);
  if (end < 0) return {};
  try {
    const parsed: unknown = JSON.parse(
      source.slice(start + SELF_ASSETS_MARKER.length, end),
    );
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      return {};
    return Object.fromEntries(validatedEntries(parsed));
  } catch {
    return {};
  }
}

export const ADAPTER_MISSING_REASON =
  "The bundled Antigravity adapter is missing from this aina installation.";
export const ADAPTER_MISSING_FIX =
  "Reinstall aina. Source checkouts can rebuild the embedded adapter with pnpm exec turbo run prepare:bundled --filter=bb-plugin-bb--provider-antigravity, then restart aina.";
