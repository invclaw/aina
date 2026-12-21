export type PluginI18nMessages = Readonly<Record<string, string>>;

export type PluginI18nCatalogs<Messages extends PluginI18nMessages> = {
  readonly en: Messages;
} & {
  readonly [locale: string]: Partial<Messages> | undefined;
};

export type PluginI18nParams = Readonly<Record<string, string | number>>;

export type PluginI18nTranslate<Messages extends PluginI18nMessages> = <
  Key extends keyof Messages & string,
>(
  key: Key,
  params?: PluginI18nParams,
) => string;

export interface PluginCatalogTranslator<Messages extends PluginI18nMessages> {
  tFor: <Key extends keyof Messages & string>(
    locale: string,
    key: Key,
    params?: PluginI18nParams,
  ) => string;
  translatorFor: (locale: string) => PluginI18nTranslate<Messages>;
}

const DEFAULT_LOCALE = "en";
const TRADITIONAL_CHINESE_SUBTAGS = new Set(["hant", "tw", "hk", "mo"]);
const PLACEHOLDER_PATTERN = /\{([a-zA-Z0-9_]+)\}/g;

function normalizeLocaleKey(raw: string): string {
  return raw.trim().replaceAll("_", "-").toLowerCase();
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

export function buildPluginLocaleLookupChain(
  rawLocale: string,
): readonly string[] {
  const normalized = normalizeLocaleKey(rawLocale);
  if (!normalized || normalized === DEFAULT_LOCALE) {
    return [DEFAULT_LOCALE];
  }
  const parts = normalized.split("-").filter(Boolean);
  const primary = parts[0] ?? DEFAULT_LOCALE;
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
      coreSubtags.some((subtag) => TRADITIONAL_CHINESE_SUBTAGS.has(subtag));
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

  push(DEFAULT_LOCALE);
  return candidates;
}

export function interpolatePluginMessage(
  template: string,
  params?: PluginI18nParams,
): string {
  if (!params) return template;
  return template.replace(PLACEHOLDER_PATTERN, (match, token: string) => {
    const value = params[token];
    return value === undefined ? match : String(value);
  });
}

export function createPluginCatalogTranslator<
  Messages extends PluginI18nMessages,
>(catalogs: PluginI18nCatalogs<Messages>): PluginCatalogTranslator<Messages> {
  const catalogMap = new Map<string, Partial<Messages>>();
  for (const [localeKey, messages] of Object.entries(catalogs)) {
    if (messages !== undefined) {
      catalogMap.set(normalizeLocaleKey(localeKey), messages);
    }
  }

  const chainCache = new Map<string, readonly string[]>();
  const translatorCache = new Map<string, PluginI18nTranslate<Messages>>();

  function chainFor(rawLocale: string): readonly string[] {
    const key = normalizeLocaleKey(rawLocale) || DEFAULT_LOCALE;
    let chain = chainCache.get(key);
    if (chain === undefined) {
      chain = buildPluginLocaleLookupChain(key);
      chainCache.set(key, chain);
    }
    return chain;
  }

  function tFor<Key extends keyof Messages & string>(
    rawLocale: string,
    key: Key,
    params?: PluginI18nParams,
  ): string {
    const chain = chainFor(rawLocale);
    for (const candidate of chain) {
      const value = catalogMap.get(candidate)?.[key];
      if (typeof value === "string" && value.length > 0) {
        return interpolatePluginMessage(value, params);
      }
    }
    return interpolatePluginMessage(catalogs.en[key], params);
  }

  function translatorFor(rawLocale: string): PluginI18nTranslate<Messages> {
    const key = normalizeLocaleKey(rawLocale) || DEFAULT_LOCALE;
    let translator = translatorCache.get(key);
    if (translator === undefined) {
      translator = (messageKey, params) => tFor(key, messageKey, params);
      translatorCache.set(key, translator);
    }
    return translator;
  }

  return {
    tFor,
    translatorFor,
  };
}
