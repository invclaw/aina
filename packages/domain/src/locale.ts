import { z } from "zod";

export const SUPPORTED_LOCALES = [
  {
    id: "en",
    nativeLabel: "English",
    matchPrefixes: ["en"],
    completeness: "complete",
  },
  {
    id: "zh-CN",
    nativeLabel: "简体中文",
    matchPrefixes: ["zh-cn", "zh-sg", "zh-hans", "zh"],
    completeness: "complete",
  },
  {
    id: "zh-TW",
    nativeLabel: "繁體中文",
    matchPrefixes: ["zh-tw", "zh-hk", "zh-mo", "zh-hant"],
    completeness: "complete",
  },
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number]["id"];

export const DEFAULT_LOCALE = "en" as const satisfies SupportedLocale;

export const SUPPORTED_LOCALE_IDS = [
  SUPPORTED_LOCALES[0].id,
  ...SUPPORTED_LOCALES.slice(1).map((entry) => entry.id),
] as [SupportedLocale, ...SupportedLocale[]];

export const supportedLocaleSchema = z.enum(SUPPORTED_LOCALE_IDS);

export const APP_LOCALE_PREFERENCES = [
  "system",
  ...SUPPORTED_LOCALE_IDS,
] as const;

export type AppLocalePreference = (typeof APP_LOCALE_PREFERENCES)[number];

export const appLocalePreferenceSchema = z.enum(APP_LOCALE_PREFERENCES);

export interface LocaleDefinition {
  readonly id: SupportedLocale;
  readonly nativeLabel: string;
  readonly matchPrefixes: readonly string[];
  readonly completeness?: "complete";
}

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return (
    typeof value === "string" &&
    SUPPORTED_LOCALES.some((entry) => entry.id === value)
  );
}

export function isAppLocalePreference(
  value: unknown,
): value is AppLocalePreference {
  return value === "system" || isSupportedLocale(value);
}

export function getLocaleDefinition(locale: SupportedLocale): LocaleDefinition {
  const found = SUPPORTED_LOCALES.find((entry) => entry.id === locale);
  return found ?? SUPPORTED_LOCALES[0];
}

const PREFIX_MATCH_TABLE: readonly {
  readonly prefix: string;
  readonly localeId: SupportedLocale;
}[] = SUPPORTED_LOCALES.flatMap((locale) => [
  { prefix: locale.id.toLowerCase(), localeId: locale.id },
  ...locale.matchPrefixes.map((prefix) => ({
    prefix: prefix.toLowerCase(),
    localeId: locale.id,
  })),
]).sort((left, right) => right.prefix.length - left.prefix.length);

const TRADITIONAL_CHINESE_SUBTAGS = new Set(["tw", "hk", "mo", "hant"]);

function extractBcp47CoreSubtags(parts: readonly string[]): readonly string[] {
  const core: string[] = [];
  for (let index = 1; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part || part.length === 1) break;
    core.push(part);
  }
  return core;
}

export function resolveSystemLocale(
  languageTags?: readonly string[] | null,
): SupportedLocale {
  if (!languageTags || languageTags.length === 0) {
    return DEFAULT_LOCALE;
  }
  for (const rawTag of languageTags) {
    const normalized = rawTag.trim().toLowerCase().replaceAll("_", "-");
    if (normalized === "") continue;
    const parts = normalized.split("-");
    if (parts[0] === "zh") {
      const subtags = extractBcp47CoreSubtags(parts);
      if (subtags.includes("hans")) {
        return "zh-CN";
      }
      return subtags.some((part) => TRADITIONAL_CHINESE_SUBTAGS.has(part))
        ? "zh-TW"
        : "zh-CN";
    }
    for (const candidate of PREFIX_MATCH_TABLE) {
      if (
        normalized === candidate.prefix ||
        normalized.startsWith(`${candidate.prefix}-`)
      ) {
        return candidate.localeId;
      }
    }
  }
  return DEFAULT_LOCALE;
}

export function resolveAppLocale(
  preference: AppLocalePreference,
  languageTags?: readonly string[] | null,
): SupportedLocale {
  return preference === "system"
    ? resolveSystemLocale(languageTags)
    : preference;
}

export function formatMessage(
  template: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  if (params === undefined) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/gu, (full, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : full,
  );
}

export interface InlineLocaleBootDefinition {
  readonly id: string;
  readonly matchPrefixes: readonly string[];
}

export function buildInlineLocaleBootScript(
  storageKey = "bb.locale",
  locales: readonly InlineLocaleBootDefinition[] = SUPPORTED_LOCALES,
): string {
  const defaultLocale = locales[0]?.id ?? DEFAULT_LOCALE;
  const supportedIds = locales.map((entry) => entry.id);
  const prefixTable = locales
    .flatMap((locale) => [
      { prefix: locale.id.toLowerCase(), localeId: locale.id },
      ...locale.matchPrefixes.map((prefix) => ({
        prefix: prefix.toLowerCase(),
        localeId: locale.id,
      })),
    ])
    .sort((left, right) => right.prefix.length - left.prefix.length);
  const traditionalSubtags = [...TRADITIONAL_CHINESE_SUBTAGS];

  return [
    `var __bbStoredLocale = null;`,
    `try { __bbStoredLocale = localStorage.getItem(${JSON.stringify(storageKey)}); } catch {}`,
    `var __bbSupportedLocales = ${JSON.stringify(supportedIds)};`,
    `var __bbLocalePrefixes = ${JSON.stringify(prefixTable)};`,
    `var __bbHantSubtags = ${JSON.stringify(traditionalSubtags)};`,
    `var __bbDefaultLocale = ${JSON.stringify(defaultLocale)};`,
    `function __bbResolveInitialBrowserLocale() {`,
    `  var tags = navigator.languages && navigator.languages.length > 0 ? navigator.languages : navigator.language ? [navigator.language] : [];`,
    `  for (var i = 0; i < tags.length; i++) {`,
    `    var raw = String(tags[i] || "").trim().toLowerCase().replace(/_/g, "-");`,
    `    if (!raw) continue;`,
    `    var parts = raw.split("-");`,
    `    if (parts[0] === "zh") {`,
    `      var isHant = false;`,
    `      for (var j = 1; j < parts.length; j++) {`,
    `        if (!parts[j] || parts[j].length === 1) break;`,
    `        if (parts[j] === "hans") return "zh-CN";`,
    `        if (__bbHantSubtags.indexOf(parts[j]) !== -1) isHant = true;`,
    `      }`,
    `      return isHant ? "zh-TW" : "zh-CN";`,
    `    }`,
    `    for (var k = 0; k < __bbLocalePrefixes.length; k++) {`,
    `      var entry = __bbLocalePrefixes[k];`,
    `      if (raw === entry.prefix || raw.indexOf(entry.prefix + "-") === 0) return entry.localeId;`,
    `    }`,
    `  }`,
    `  return __bbDefaultLocale;`,
    `}`,
    `var __bbResolvedLocale = __bbStoredLocale && __bbSupportedLocales.indexOf(__bbStoredLocale) !== -1 ? __bbStoredLocale : __bbResolveInitialBrowserLocale();`,
    `document.documentElement.lang = __bbResolvedLocale;`,
    `document.documentElement.dataset.bbLocale = __bbResolvedLocale;`,
  ].join("\n");
}
