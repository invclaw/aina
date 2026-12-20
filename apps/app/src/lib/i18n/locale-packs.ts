import { DEFAULT_LOCALE } from "@bb/domain";
import { buildPluginLocaleLookupChain } from "@bb/domain/plugin-i18n";

export const CORE_BUNDLE_PACK_NAME = "core";

export type CoreLocaleBundle = Readonly<
  Record<string, Readonly<Record<string, string>>>
>;

export type CoreLocaleBundleLoader = () => Promise<{
  readonly default: CoreLocaleBundle;
}>;

export type NamespaceResourceBundle = Readonly<
  Record<string, string | undefined>
>;

export type NamespaceResourceLoader = () => Promise<{
  readonly default: NamespaceResourceBundle;
}>;

export type NamespaceLoaderMap = Readonly<
  Partial<Record<string, NamespaceResourceLoader>>
>;

interface ResolvedLoader<Loader> {
  readonly locale: string;
  readonly loader: Loader;
}

const LOCALE_PACK_PATH_PATTERN =
  /^\.\/locales\/([^/]+)\/([^/]+)\.(?:ts|json)$/u;

const discoveredPackModules = import.meta.glob<unknown>(
  "./locales/*/*.{ts,json}",
);

const discoveredCoreLoaders = new Map<
  string,
  ResolvedLoader<CoreLocaleBundleLoader>
>();
const discoveredNamespaceLoaders = new Map<
  string,
  Map<string, ResolvedLoader<NamespaceResourceLoader>>
>();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unwrapModuleDefault(mod: unknown): unknown {
  if (isPlainRecord(mod) && "default" in mod) {
    return mod.default;
  }
  return mod;
}

function parseNamespaceResourceBundle(mod: unknown): NamespaceResourceBundle {
  const raw = unwrapModuleDefault(mod);
  if (!isPlainRecord(raw)) {
    throw new TypeError(
      "Invalid locale namespace pack: expected a plain object",
    );
  }
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return result;
}

function parseCoreLocaleBundle(mod: unknown): CoreLocaleBundle {
  const raw = unwrapModuleDefault(mod);
  if (!isPlainRecord(raw)) {
    throw new TypeError("Invalid core locale bundle: expected a plain object");
  }
  const result: Record<string, Readonly<Record<string, string>>> = {};
  for (const [ns, nsValue] of Object.entries(raw)) {
    if (!isPlainRecord(nsValue)) continue;
    const messages: Record<string, string> = {};
    for (const [key, value] of Object.entries(nsValue)) {
      if (typeof value === "string") {
        messages[key] = value;
      }
    }
    result[ns] = messages;
  }
  return result;
}

for (const [modulePath, rawLoader] of Object.entries(discoveredPackModules)) {
  const match = LOCALE_PACK_PATH_PATTERN.exec(modulePath);
  if (match === null) continue;
  const locale = match[1];
  const packName = match[2];
  if (
    locale === undefined ||
    packName === undefined ||
    packName.endsWith(".test") ||
    packName.endsWith(".d")
  ) {
    continue;
  }
  const localeKey = locale.toLowerCase();
  if (packName === CORE_BUNDLE_PACK_NAME) {
    discoveredCoreLoaders.set(localeKey, {
      locale,
      loader: async () => ({
        default: parseCoreLocaleBundle(await rawLoader()),
      }),
    });
  } else {
    let byLocale = discoveredNamespaceLoaders.get(packName);
    if (byLocale === undefined) {
      byLocale = new Map();
      discoveredNamespaceLoaders.set(packName, byLocale);
    }
    byLocale.set(localeKey, {
      locale,
      loader: async () => ({
        default: parseNamespaceResourceBundle(await rawLoader()),
      }),
    });
  }
}

const coreLoaderOverrides = new Map<
  string,
  ResolvedLoader<CoreLocaleBundleLoader>
>();
const inflightCoreLoads = new Map<
  string,
  Promise<{ readonly locale: string; readonly bundle: CoreLocaleBundle }>
>();
const inflightNamespaceLoads = new Map<
  string,
  Promise<{
    readonly locale: string;
    readonly messages: NamespaceResourceBundle;
  }>
>();

function canonicalizeBcp47Tag(normalizedTag: string): string {
  const parts = normalizedTag.split("-").filter(Boolean);
  let inExtension = false;
  return parts
    .map((part, index) => {
      if (index === 0) return part.toLowerCase();
      if (part.length === 1) {
        inExtension = true;
        return part.toLowerCase();
      }
      if (inExtension) return part.toLowerCase();
      if (part.length === 4 && /^[a-z]+$/u.test(part)) {
        return part[0]!.toUpperCase() + part.slice(1).toLowerCase();
      }
      if (part.length === 2 && /^[a-z]+$/u.test(part)) {
        return part.toUpperCase();
      }
      return part.toLowerCase();
    })
    .join("-");
}

export function resolveLocalePackLookupChain(
  rawLocale: string,
): readonly string[] {
  return buildPluginLocaleLookupChain(rawLocale).map(canonicalizeBcp47Tag);
}

export function isDefaultLocaleTag(locale: string): boolean {
  return locale.trim().toLowerCase() === DEFAULT_LOCALE;
}

export function getDiscoveredNamespaceLoaders(ns: string): NamespaceLoaderMap {
  const byLocale = discoveredNamespaceLoaders.get(ns);
  if (byLocale === undefined) return {};
  const result: Record<string, NamespaceResourceLoader> = {};
  for (const entry of byLocale.values()) {
    result[entry.locale] = entry.loader;
  }
  return result;
}

export function resolveCoreBundleLoader(
  locale: string,
): ResolvedLoader<CoreLocaleBundleLoader> | null {
  if (isDefaultLocaleTag(locale)) return null;
  for (const candidate of resolveLocalePackLookupChain(locale)) {
    const key = candidate.toLowerCase();
    if (key === DEFAULT_LOCALE) break;
    const override = coreLoaderOverrides.get(key);
    if (override !== undefined) return override;
    const discovered = discoveredCoreLoaders.get(key);
    if (discovered !== undefined) return discovered;
  }
  return null;
}

function findExplicitNamespaceLoader(
  explicitLoaders: NamespaceLoaderMap | undefined,
  candidateKey: string,
): ResolvedLoader<NamespaceResourceLoader> | null {
  if (explicitLoaders === undefined) return null;
  for (const [locale, loader] of Object.entries(explicitLoaders)) {
    if (loader !== undefined && locale.toLowerCase() === candidateKey) {
      return { locale, loader };
    }
  }
  return null;
}

export function resolveNamespacePackLoader(
  ns: string,
  locale: string,
  explicitLoaders?: NamespaceLoaderMap,
): ResolvedLoader<NamespaceResourceLoader> | null {
  if (isDefaultLocaleTag(locale)) return null;
  const discoveredByLocale = discoveredNamespaceLoaders.get(ns);
  for (const candidate of resolveLocalePackLookupChain(locale)) {
    const key = candidate.toLowerCase();
    if (key === DEFAULT_LOCALE) break;
    const explicit = findExplicitNamespaceLoader(explicitLoaders, key);
    if (explicit !== null) return explicit;
    const discovered = discoveredByLocale?.get(key);
    if (discovered !== undefined) return discovered;
  }
  return null;
}

export function fetchCoreLocaleBundle(locale: string): Promise<{
  readonly locale: string;
  readonly bundle: CoreLocaleBundle;
} | null> {
  if (isDefaultLocaleTag(locale)) {
    return Promise.resolve(null);
  }
  const resolved = resolveCoreBundleLoader(locale);
  if (resolved === null) {
    return Promise.resolve(null);
  }
  const cacheKey = resolved.locale.toLowerCase();
  const existing = inflightCoreLoads.get(cacheKey);
  if (existing !== undefined) {
    return existing;
  }
  const request = resolved.loader().then(
    (mod) => {
      inflightCoreLoads.delete(cacheKey);
      return {
        locale: resolved.locale,
        bundle: parseCoreLocaleBundle(mod),
      };
    },
    (error: unknown) => {
      inflightCoreLoads.delete(cacheKey);
      throw error;
    },
  );
  inflightCoreLoads.set(cacheKey, request);
  return request;
}

export function fetchNamespacePack(
  ns: string,
  locale: string,
  explicitLoaders?: NamespaceLoaderMap,
): Promise<{
  readonly locale: string;
  readonly messages: NamespaceResourceBundle;
} | null> {
  if (isDefaultLocaleTag(locale)) {
    return Promise.resolve(null);
  }
  const resolved = resolveNamespacePackLoader(ns, locale, explicitLoaders);
  if (resolved === null) {
    return Promise.resolve(null);
  }
  const cacheKey = `${resolved.locale.toLowerCase()}:${ns}`;
  const existing = inflightNamespaceLoads.get(cacheKey);
  if (existing !== undefined) {
    return existing;
  }
  const request = resolved.loader().then(
    (mod) => {
      inflightNamespaceLoads.delete(cacheKey);
      return {
        locale: resolved.locale,
        messages: parseNamespaceResourceBundle(mod),
      };
    },
    (error: unknown) => {
      inflightNamespaceLoads.delete(cacheKey);
      throw error;
    },
  );
  inflightNamespaceLoads.set(cacheKey, request);
  return request;
}

export function setCoreLocaleBundleLoaderOverrideForTest(
  locale: string,
  loader: CoreLocaleBundleLoader | null,
): () => void {
  const key = locale.toLowerCase();
  inflightCoreLoads.delete(key);
  if (loader === null) {
    coreLoaderOverrides.delete(key);
  } else {
    coreLoaderOverrides.set(key, { locale, loader });
  }
  return () => {
    coreLoaderOverrides.delete(key);
    inflightCoreLoads.delete(key);
  };
}

export function clearCoreLocaleBundleLoaderOverridesForTest(): void {
  coreLoaderOverrides.clear();
  inflightCoreLoads.clear();
  inflightNamespaceLoads.clear();
}
