import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { DiscoveredModel } from "./process";
import { probeAgyModels, probeAgyVersion, resolveAgyAccountPaths } from "./cli";

export const AGY_EFFORT_ORDER = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type AgyEffortLevel = (typeof AGY_EFFORT_ORDER)[number];

const EFFORT_INDEX = new Map<string, number>(
  AGY_EFFORT_ORDER.map((level, index) => [level, index]),
);

const EFFORT_LABELS: Readonly<Record<AgyEffortLevel, string>> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
  max: "Max",
};

const EFFORT_SUFFIX_RE = /-(none|low|medium|high|xhigh|max)$/i;

const AUTH_ERROR_RE =
  /please sign in|not logged in|not logged into|please log in|authentication required|unauthenticated|(?:session|token).{0,30}expired|re-authenticate|run .*agy login/i;

const ACCOUNT_AUTH_ENV_KEYS = [
  "AGY_CONFIG_DIR",
  "AGY_CONVERSATIONS_DIR",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_CLOUD_PROJECT",
] as const;

const ACCOUNT_STATE_RELATIVE_PATHS = [
  path.join(".gemini", "antigravity-cli", "antigravity-oauth-token"),
  path.join(".gemini", "google_accounts.json"),
  path.join(".gemini", "oauth_creds.json"),
  path.join(".gemini", "antigravity-cli", "settings.json"),
] as const;

const SCOPED_CACHE_VERSION = 2;
const MAX_CACHED_CONTEXTS = 8;

export interface AgyModelContext {
  contextKey: string;
  binary: string;
  cliVersion: string | null;
  accountHome: string;
  accountFingerprint: string;
}

export interface ScopedModelCacheEntry {
  contextKey: string;
  binary: string;
  cliVersion: string | null;
  accountHome: string;
  accountFingerprint: string;
  updatedAt: number;
  models: DiscoveredModel[];
}

interface ScopedModelCacheFile {
  version: 2;
  entries: Record<string, ScopedModelCacheEntry>;
}

export interface AgyModelEffortOption {
  value: AgyEffortLevel;
  name: string;
  concreteModelId: string;
}

export interface AgyModelFamily {
  id: string;
  name: string;
  concreteId: string;
  efforts: AgyModelEffortOption[];
  defaultEffort: AgyEffortLevel | null;
  variantsByEffort: ReadonlyMap<AgyEffortLevel, string>;
}

export interface AgyModelCatalog {
  rawModels: readonly DiscoveredModel[];
  families: readonly AgyModelFamily[];
  byFamilyId: ReadonlyMap<string, AgyModelFamily>;
  byConcreteId: ReadonlyMap<
    string,
    { family: AgyModelFamily; effort: AgyEffortLevel | null }
  >;
}

export type AgyModelSelectionResolution =
  | {
      ok: true;
      family: AgyModelFamily;
      displayModelId: string;
      effort: AgyEffortLevel | null;
      concreteModelId: string;
    }
  | {
      ok: false;
      reason:
        | "unavailable_model"
        | "effort_not_supported"
        | "unsupported_effort";
      message: string;
    };

export type AgyModelLoadResult =
  | {
      ok: true;
      source: "live" | "cache";
      models: DiscoveredModel[];
      catalog: AgyModelCatalog;
      context: AgyModelContext;
    }
  | {
      ok: false;
      kind: "unauthenticated" | "unavailable";
      reason: string;
      models: [];
      catalog: AgyModelCatalog;
      context: AgyModelContext;
    };

export function isAgyAuthError(text: string | null | undefined): boolean {
  return typeof text === "string" && AUTH_ERROR_RE.test(text);
}

export function computeAgyAccountFingerprint(
  accountHome: string,
  env: NodeJS.ProcessEnv,
): string {
  const hash = createHash("sha256");
  hash.update(`home:${accountHome}\0`);
  for (const key of ACCOUNT_AUTH_ENV_KEYS) {
    const value = env[key];
    hash.update(`env:${key}=${typeof value === "string" ? value : ""}\0`);
  }
  for (const relPath of ACCOUNT_STATE_RELATIVE_PATHS) {
    const fullPath = path.join(accountHome, relPath);
    hash.update(`file:${relPath}:`);
    try {
      const content = fs.readFileSync(fullPath);
      hash.update("present:");
      hash.update(content);
    } catch {
      hash.update("missing");
    }
    hash.update("\0");
  }
  return hash.digest("hex");
}

export async function resolveAgyModelContext(
  binary: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AgyModelContext> {
  const { accountHome } = resolveAgyAccountPaths(env);
  const versionProbe = binary
    ? await probeAgyVersion(binary, { env })
    : { ok: false, installedVersion: null };
  const cliVersion = versionProbe.installedVersion;
  const accountFingerprint = computeAgyAccountFingerprint(accountHome, env);
  const contextKey = createHash("sha256")
    .update(
      JSON.stringify({
        binary,
        cliVersion,
        accountHome,
        accountFingerprint,
      }),
    )
    .digest("hex");
  return {
    contextKey,
    binary,
    cliVersion,
    accountHome,
    accountFingerprint,
  };
}

function isValidDiscoveredModel(item: unknown): item is DiscoveredModel {
  if (typeof item !== "object" || item === null) return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate.value === "string" &&
    typeof candidate.name === "string" &&
    /^[a-z0-9][a-z0-9._-]+$/i.test(candidate.value)
  );
}

function readScopedCacheFile(cacheFile: string): ScopedModelCacheFile {
  try {
    if (!fs.existsSync(cacheFile)) {
      return { version: SCOPED_CACHE_VERSION, entries: {} };
    }
    const raw: unknown = JSON.parse(fs.readFileSync(cacheFile, "utf-8"));
    if (
      typeof raw !== "object" ||
      raw === null ||
      Array.isArray(raw) ||
      (raw as Record<string, unknown>).version !== SCOPED_CACHE_VERSION
    ) {
      return { version: SCOPED_CACHE_VERSION, entries: {} };
    }
    const entriesObj = (raw as Record<string, unknown>).entries;
    if (
      typeof entriesObj !== "object" ||
      entriesObj === null ||
      Array.isArray(entriesObj)
    ) {
      return { version: SCOPED_CACHE_VERSION, entries: {} };
    }
    const entries: Record<string, ScopedModelCacheEntry> = {};
    for (const [key, value] of Object.entries(
      entriesObj as Record<string, unknown>,
    )) {
      if (typeof value !== "object" || value === null) continue;
      const entry = value as Record<string, unknown>;
      if (
        typeof entry.contextKey === "string" &&
        entry.contextKey === key &&
        typeof entry.binary === "string" &&
        (typeof entry.cliVersion === "string" || entry.cliVersion === null) &&
        typeof entry.accountHome === "string" &&
        typeof entry.accountFingerprint === "string" &&
        typeof entry.updatedAt === "number" &&
        Array.isArray(entry.models)
      ) {
        const models = entry.models.filter(isValidDiscoveredModel);
        if (models.length > 0) {
          entries[key] = {
            contextKey: entry.contextKey,
            binary: entry.binary,
            cliVersion: entry.cliVersion,
            accountHome: entry.accountHome,
            accountFingerprint: entry.accountFingerprint,
            updatedAt: entry.updatedAt,
            models,
          };
        }
      }
    }
    return { version: SCOPED_CACHE_VERSION, entries };
  } catch {
    return { version: SCOPED_CACHE_VERSION, entries: {} };
  }
}

function writeScopedCacheFile(
  stateDir: string,
  cacheFile: string,
  file: ScopedModelCacheFile,
): void {
  try {
    const trimmedEntries = Object.values(file.entries)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_CACHED_CONTEXTS);
    const nextFile: ScopedModelCacheFile = {
      version: SCOPED_CACHE_VERSION,
      entries: Object.fromEntries(
        trimmedEntries.map((entry) => [entry.contextKey, entry]),
      ),
    };
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const tmpFile = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(nextFile), { mode: 0o600 });
    fs.renameSync(tmpFile, cacheFile);
  } catch {}
}

export function readScopedModelCache(
  cacheFile: string,
  contextKey: string,
): ScopedModelCacheEntry | null {
  const file = readScopedCacheFile(cacheFile);
  return file.entries[contextKey] ?? null;
}

export function writeScopedModelCache(
  stateDir: string,
  cacheFile: string,
  context: AgyModelContext,
  models: DiscoveredModel[],
): void {
  if (models.length === 0) return;
  const file = readScopedCacheFile(cacheFile);
  file.entries[context.contextKey] = {
    ...context,
    updatedAt: Date.now(),
    models,
  };
  writeScopedCacheFile(stateDir, cacheFile, file);
}

export function deleteScopedModelCacheEntry(
  stateDir: string,
  cacheFile: string,
  contextKey: string,
): void {
  const file = readScopedCacheFile(cacheFile);
  if (!(contextKey in file.entries)) return;
  delete file.entries[contextKey];
  writeScopedCacheFile(stateDir, cacheFile, file);
}

function stripEffortDisplaySuffix(displayName: string): string {
  return displayName
    .replace(
      /\s*\((?:None|Low|Medium|High|XHigh|Extra(?:\s+High)?|Max)\)\s*$/i,
      "",
    )
    .trim();
}

export function buildAgyModelCatalog(
  rawModels: readonly DiscoveredModel[],
): AgyModelCatalog {
  interface CandidateEntry {
    raw: DiscoveredModel;
    familyKey: string;
    effort: AgyEffortLevel | null;
  }

  const parsed: CandidateEntry[] = rawModels.map((raw) => {
    const match = EFFORT_SUFFIX_RE.exec(raw.value);
    if (!match || !match[1]) {
      return { raw, familyKey: raw.value, effort: null };
    }
    const effort = match[1].toLowerCase() as AgyEffortLevel;
    const familyKey = raw.value.slice(0, -match[0].length);
    if (!familyKey) {
      return { raw, familyKey: raw.value, effort: null };
    }
    return { raw, familyKey, effort };
  });

  const groupedByFamily = new Map<string, CandidateEntry[]>();
  const familyOrder: string[] = [];
  for (const entry of parsed) {
    const bucketKey =
      entry.effort !== null
        ? `effort:${entry.familyKey}`
        : `single:${entry.raw.value}`;
    let bucket = groupedByFamily.get(bucketKey);
    if (!bucket) {
      bucket = [];
      groupedByFamily.set(bucketKey, bucket);
      familyOrder.push(bucketKey);
    }
    bucket.push(entry);
  }

  const families: AgyModelFamily[] = [];
  const byFamilyId = new Map<string, AgyModelFamily>();
  const byConcreteId = new Map<
    string,
    { family: AgyModelFamily; effort: AgyEffortLevel | null }
  >();

  for (const bucketKey of familyOrder) {
    const entries = groupedByFamily.get(bucketKey)!;
    const distinctEfforts = new Map<AgyEffortLevel, CandidateEntry>();
    for (const entry of entries) {
      if (entry.effort !== null && !distinctEfforts.has(entry.effort)) {
        distinctEfforts.set(entry.effort, entry);
      }
    }

    if (distinctEfforts.size >= 2) {
      const first = entries[0]!;
      const familyId = first.familyKey;
      const efforts: AgyModelEffortOption[] = [...distinctEfforts.entries()]
        .sort(
          ([a], [b]) =>
            (EFFORT_INDEX.get(a) ?? Number.MAX_SAFE_INTEGER) -
            (EFFORT_INDEX.get(b) ?? Number.MAX_SAFE_INTEGER),
        )
        .map(([effort, entry]) => ({
          value: effort,
          name: EFFORT_LABELS[effort],
          concreteModelId: entry.raw.value,
        }));
      const variantsByEffort = new Map<AgyEffortLevel, string>(
        efforts.map((opt) => [opt.value, opt.concreteModelId]),
      );
      const firstEffort = first.effort!;
      const defaultEffort: AgyEffortLevel =
        firstEffort === "low" && variantsByEffort.has("medium")
          ? "medium"
          : firstEffort;
      const concreteId = variantsByEffort.get(defaultEffort) ?? first.raw.value;
      const familyName = stripEffortDisplaySuffix(first.raw.name) || familyId;

      const family: AgyModelFamily = {
        id: familyId,
        name: familyName,
        concreteId,
        efforts,
        defaultEffort,
        variantsByEffort,
      };
      families.push(family);
      byFamilyId.set(family.id, family);
      for (const opt of efforts) {
        byConcreteId.set(opt.concreteModelId, { family, effort: opt.value });
      }
    } else {
      for (const entry of entries) {
        if (byFamilyId.has(entry.raw.value)) continue;
        const family: AgyModelFamily = {
          id: entry.raw.value,
          name: entry.raw.name,
          concreteId: entry.raw.value,
          efforts: [],
          defaultEffort: null,
          variantsByEffort: new Map(),
        };
        families.push(family);
        byFamilyId.set(family.id, family);
        byConcreteId.set(entry.raw.value, { family, effort: null });
      }
    }
  }

  return {
    rawModels: [...rawModels],
    families,
    byFamilyId,
    byConcreteId,
  };
}

export function resolveModelSelection(
  catalog: AgyModelCatalog,
  requestedModelId: string,
  requestedEffort?: string | null,
): AgyModelSelectionResolution {
  const normalizedEffort =
    typeof requestedEffort === "string" && requestedEffort.trim().length > 0
      ? (requestedEffort.trim().toLowerCase() as AgyEffortLevel)
      : null;

  const byFamily = catalog.byFamilyId.get(requestedModelId);
  if (byFamily) {
    if (byFamily.efforts.length === 0) {
      if (normalizedEffort !== null) {
        return {
          ok: false,
          reason: "effort_not_supported",
          message: `Model "${byFamily.id}" does not support reasoning level controls (thought_level).`,
        };
      }
      return {
        ok: true,
        family: byFamily,
        displayModelId: byFamily.id,
        effort: null,
        concreteModelId: byFamily.concreteId,
      };
    }

    const targetEffort = normalizedEffort ?? byFamily.defaultEffort!;
    const concreteModelId = byFamily.variantsByEffort.get(targetEffort);
    if (!concreteModelId) {
      const supported = byFamily.efforts.map((e) => e.value).join(", ");
      return {
        ok: false,
        reason: "unsupported_effort",
        message: `Reasoning level "${targetEffort}" is not supported for model "${byFamily.id}" (supported: ${supported}).`,
      };
    }
    return {
      ok: true,
      family: byFamily,
      displayModelId: byFamily.id,
      effort: targetEffort,
      concreteModelId,
    };
  }

  const byConcrete = catalog.byConcreteId.get(requestedModelId);
  if (byConcrete) {
    const { family, effort: concreteEffort } = byConcrete;
    if (normalizedEffort !== null) {
      if (family.efforts.length === 0) {
        return {
          ok: false,
          reason: "effort_not_supported",
          message: `Model "${requestedModelId}" does not support reasoning level controls (thought_level).`,
        };
      }
      const concreteModelId = family.variantsByEffort.get(normalizedEffort);
      if (!concreteModelId) {
        const supported = family.efforts.map((e) => e.value).join(", ");
        return {
          ok: false,
          reason: "unsupported_effort",
          message: `Reasoning level "${normalizedEffort}" is not supported for model "${family.id}" (supported: ${supported}).`,
        };
      }
      return {
        ok: true,
        family,
        displayModelId: requestedModelId,
        effort: normalizedEffort,
        concreteModelId,
      };
    }
    return {
      ok: true,
      family,
      displayModelId: requestedModelId,
      effort: concreteEffort,
      concreteModelId: requestedModelId,
    };
  }

  return {
    ok: false,
    reason: "unavailable_model",
    message: `Model "${requestedModelId}" is not available for the active Antigravity CLI and account.`,
  };
}

export async function loadScopedAgyModels(options: {
  binary: string;
  stateDir: string;
  cacheFile: string;
  env?: NodeJS.ProcessEnv;
}): Promise<AgyModelLoadResult> {
  const env = options.env ?? process.env;
  const context = await resolveAgyModelContext(options.binary, env);

  if (!options.binary) {
    return {
      ok: false,
      kind: "unavailable",
      reason: "AGY CLI executable is not configured.",
      models: [],
      catalog: buildAgyModelCatalog([]),
      context,
    };
  }

  const probed = await probeAgyModels(options.binary, { env });
  if (probed.ok && probed.models.length > 0) {
    writeScopedModelCache(
      options.stateDir,
      options.cacheFile,
      context,
      probed.models,
    );
    return {
      ok: true,
      source: "live",
      models: probed.models,
      catalog: buildAgyModelCatalog(probed.models),
      context,
    };
  }

  if (isAgyAuthError(probed.reason)) {
    deleteScopedModelCacheEntry(
      options.stateDir,
      options.cacheFile,
      context.contextKey,
    );
    return {
      ok: false,
      kind: "unauthenticated",
      reason: probed.reason ?? "Antigravity CLI is not authenticated.",
      models: [],
      catalog: buildAgyModelCatalog([]),
      context,
    };
  }

  const cached = readScopedModelCache(options.cacheFile, context.contextKey);
  if (cached && cached.models.length > 0) {
    return {
      ok: true,
      source: "cache",
      models: cached.models,
      catalog: buildAgyModelCatalog(cached.models),
      context,
    };
  }

  return {
    ok: false,
    kind: "unavailable",
    reason: probed.reason ?? "agy did not return a usable model catalog",
    models: [],
    catalog: buildAgyModelCatalog([]),
    context,
  };
}
