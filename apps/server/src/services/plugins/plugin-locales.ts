import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  MAX_PLUGIN_LOCALE_BYTES,
  mergePluginLocaleCatalogs,
  normalizePluginLocaleTag,
  pluginLocaleCatalogSchema,
  resolvePluginLocaleCandidates,
  type PluginLocaleCatalog,
} from "@bb/domain";
import { isPathWithinDirectory } from "@bb/process-utils";

const LOCALES_DIR_NAME = "locales";

async function listSafeLocaleFiles(
  rootDir: string,
): Promise<ReadonlyMap<string, string>> {
  let realRoot: string;
  try {
    realRoot = await realpath(rootDir);
  } catch {
    return new Map();
  }
  const localesDir = path.join(realRoot, LOCALES_DIR_NAME);
  let realLocalesDir: string;
  try {
    realLocalesDir = await realpath(localesDir);
  } catch {
    return new Map();
  }
  if (!isPathWithinDirectory(realRoot, realLocalesDir)) {
    return new Map();
  }
  let entries: string[];
  try {
    entries = await readdir(realLocalesDir);
  } catch {
    return new Map();
  }
  const files = new Map<string, string>();
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith(".json")) continue;
    const stem = entry.slice(0, -".json".length);
    const normalizedTag = normalizePluginLocaleTag(stem);
    if (normalizedTag === null) continue;
    const candidatePath = path.join(realLocalesDir, entry);
    try {
      const realFile = await realpath(candidatePath);
      if (!isPathWithinDirectory(realLocalesDir, realFile)) continue;
      const fileStat = await stat(realFile);
      if (!fileStat.isFile() || fileStat.size > MAX_PLUGIN_LOCALE_BYTES) {
        continue;
      }
      files.set(normalizedTag.toLowerCase(), realFile);
    } catch {
      continue;
    }
  }
  return files;
}

export async function readPluginLocaleCatalog(
  rootDir: string,
  rawLocale: string,
): Promise<PluginLocaleCatalog | null> {
  const candidates = resolvePluginLocaleCandidates(rawLocale);
  if (candidates.length === 0) return null;
  const files = await listSafeLocaleFiles(rootDir);
  if (files.size === 0) return null;

  let merged: PluginLocaleCatalog | undefined;
  for (const candidate of candidates) {
    const filePath = files.get(candidate.toLowerCase());
    if (filePath === undefined) continue;
    try {
      const raw = await readFile(filePath, "utf8");
      const parsedJson: unknown = JSON.parse(raw);
      const parsed = pluginLocaleCatalogSchema.safeParse(parsedJson);
      if (!parsed.success) continue;
      merged = mergePluginLocaleCatalogs(merged, parsed.data);
    } catch {
      continue;
    }
  }
  return merged ?? null;
}
