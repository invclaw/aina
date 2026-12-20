import {
  experimental_createPluginI18n,
  experimental_getLocale,
  experimental_useLocale,
} from "@get-bb/plugin-sdk/app";

export const SHARED_UI_LOCALES = ["en", "zh-CN", "zh-TW"] as const;

export type SharedUiLocale = string;

export const DEFAULT_SHARED_LOCALE = "en" as const;

const BCP47_LOCALE_TAG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/u;
const TRADITIONAL_CHINESE_SUBTAGS = new Set(["tw", "hk", "mo", "hant"]);

export function isSharedUiLocale(value: unknown): value is SharedUiLocale {
  return typeof value === "string" && BCP47_LOCALE_TAG_PATTERN.test(value);
}

function extractBcp47CoreSubtags(parts: readonly string[]): readonly string[] {
  const core: string[] = [];
  for (let index = 1; index < parts.length; index += 1) {
    const part = parts[index];
    if (!part || part.length === 1) break;
    core.push(part);
  }
  return core;
}

function normalizeLookupKey(raw: string): string {
  return raw.trim().replaceAll("_", "-").toLowerCase();
}

function buildLocaleLookupChain(rawLocale: string): readonly string[] {
  const normalized = normalizeLookupKey(rawLocale);
  if (!normalized || normalized === DEFAULT_SHARED_LOCALE) {
    return [DEFAULT_SHARED_LOCALE];
  }
  const parts = normalized.split("-").filter(Boolean);
  const primary = parts[0] ?? DEFAULT_SHARED_LOCALE;
  const candidates: string[] = [];
  const push = (tag: string) => {
    if (tag && !candidates.includes(tag)) {
      candidates.push(tag);
    }
  };

  push(normalized);

  if (primary === "zh") {
    const coreSubtags = extractBcp47CoreSubtags(parts);
    const isTraditional =
      !coreSubtags.includes("hans") &&
      coreSubtags.some((part) => TRADITIONAL_CHINESE_SUBTAGS.has(part));
    if (isTraditional) {
      push("zh-tw");
      push("zh-hant");
    } else {
      push("zh-cn");
      push("zh-hans");
    }
    push("zh");
  } else {
    for (let length = parts.length - 1; length >= 1; length -= 1) {
      push(parts.slice(0, length).join("-"));
    }
  }

  push(DEFAULT_SHARED_LOCALE);
  return candidates;
}

export function resolveBrowserFallbackLocale(
  languages: readonly string[],
): SharedUiLocale {
  for (const raw of languages) {
    const normalized = raw.trim().toLowerCase();
    if (!normalized) continue;
    const parts = normalized.split(/[-_]/u);
    const primary = parts[0];
    if (primary === "zh") {
      const subtags = extractBcp47CoreSubtags(parts);
      if (subtags.includes("hans")) {
        return "zh-CN";
      }
      return subtags.some((part) => TRADITIONAL_CHINESE_SUBTAGS.has(part))
        ? "zh-TW"
        : "zh-CN";
    }
    if (primary === "en") {
      return "en";
    }
  }
  return DEFAULT_SHARED_LOCALE;
}

function toSharedUiLocale(raw: string): SharedUiLocale {
  const trimmed = raw.trim();
  return isSharedUiLocale(trimmed)
    ? trimmed
    : resolveBrowserFallbackLocale([trimmed]);
}

export function getDocumentLocale(): SharedUiLocale {
  return toSharedUiLocale(experimental_getLocale());
}

export function useDocumentLocale(): SharedUiLocale {
  return toSharedUiLocale(experimental_useLocale());
}

export function pickLocaleValue<T>(
  locale: SharedUiLocale,
  values: {
    readonly en: T;
    readonly [locale: string]: T | undefined;
  },
): T {
  if (Object.hasOwn(values, locale)) {
    const direct = values[locale];
    if (direct !== undefined) {
      return direct;
    }
  }
  const normalizedMap = new Map<string, T>();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      normalizedMap.set(normalizeLookupKey(key), value);
    }
  }
  for (const candidate of buildLocaleLookupChain(locale)) {
    const hit = normalizedMap.get(candidate);
    if (hit !== undefined) {
      return hit;
    }
  }
  return values[DEFAULT_SHARED_LOCALE];
}

export type SharedLocaleCatalog<Messages extends Record<string, string>> = {
  readonly en: Messages;
} & {
  readonly [locale: string]:
    | Partial<Record<keyof Messages, string>>
    | undefined;
};

export interface SharedTranslator<Messages extends Record<string, string>> {
  readonly namespace?: string;
  readonly catalog: SharedLocaleCatalog<Record<keyof Messages, string>>;
  translate(
    locale: SharedUiLocale,
    key: keyof Messages & string,
    params?: Readonly<Record<string, string | number>>,
  ): string;
  useTranslate(): {
    readonly locale: SharedUiLocale;
    readonly t: (
      key: keyof Messages & string,
      params?: Readonly<Record<string, string | number>>,
    ) => string;
  };
}

export function createSharedTranslator<
  const Messages extends Record<string, string>,
>(
  ns: string,
  catalog: SharedLocaleCatalog<Messages>,
): SharedTranslator<Record<keyof Messages, string>>;
export function createSharedTranslator<
  const Messages extends Record<string, string>,
>(
  catalog: SharedLocaleCatalog<Messages>,
): SharedTranslator<Record<keyof Messages, string>>;
export function createSharedTranslator<
  const Messages extends Record<string, string>,
>(
  nsOrCatalog: string | SharedLocaleCatalog<Messages>,
  maybeCatalog?: SharedLocaleCatalog<Messages>,
): SharedTranslator<Record<keyof Messages, string>> {
  type Normalized = Record<keyof Messages, string>;
  type Key = keyof Normalized & string;
  const namespace =
    typeof nsOrCatalog === "string"
      ? nsOrCatalog.trim() || undefined
      : undefined;
  const normalizedCatalog = (
    typeof nsOrCatalog === "string" ? maybeCatalog : nsOrCatalog
  ) as SharedLocaleCatalog<Normalized>;
  const catalogMap = new Map<string, Partial<Record<Key, string>>>();
  for (const [localeKey, messages] of Object.entries(normalizedCatalog)) {
    if (messages !== undefined) {
      catalogMap.set(normalizeLookupKey(localeKey), messages);
    }
  }
  const pluginI18n =
    experimental_createPluginI18n<Normalized>(normalizedCatalog);

  function resolvePluginLookupLocale(locale: SharedUiLocale, key: Key): string {
    for (const candidate of buildLocaleLookupChain(locale)) {
      const value = catalogMap.get(candidate)?.[key];
      if (typeof value === "string" && value.length > 0) {
        return candidate;
      }
    }
    return DEFAULT_SHARED_LOCALE;
  }

  function translate(
    locale: SharedUiLocale,
    key: Key,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return pluginI18n.tFor(resolvePluginLookupLocale(locale, key), key, params);
  }

  const translatorCache = new Map<
    string,
    (key: Key, params?: Readonly<Record<string, string | number>>) => string
  >();

  function translatorFor(locale: SharedUiLocale) {
    let cached = translatorCache.get(locale);
    if (cached === undefined) {
      cached = (key, params) => translate(locale, key, params);
      translatorCache.set(locale, cached);
    }
    return cached;
  }

  function useTranslate() {
    const locale = toSharedUiLocale(experimental_useLocale());
    return {
      locale,
      t: translatorFor(locale),
    };
  }

  return {
    ...(namespace !== undefined ? { namespace } : {}),
    catalog: normalizedCatalog,
    translate,
    useTranslate,
  };
}
