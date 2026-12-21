import i18next, { type i18n as I18nInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { DEFAULT_LOCALE, type SupportedLocale } from "@bb/domain";
import {
  fetchCoreLocaleBundle,
  fetchNamespacePack,
  getDiscoveredNamespaceLoaders,
  isDefaultLocaleTag,
  resolveCoreBundleLoader,
  resolveLocalePackLookupChain,
  resolveNamespacePackLoader,
  type NamespaceLoaderMap,
  type NamespaceResourceLoader,
} from "./locale-packs";

export type { NamespaceLoaderMap, NamespaceResourceLoader };

const namespaceLoaders = new Map<string, NamespaceLoaderMap>();
const registeredNamespaceKinds = new Map<string, "namespace" | "catalog">();
const loadedCoreLocales = new Set<string>();
const resourceListeners = new Set<() => void>();

let resourceVersion = 0;
let latestRequestedLocale: string = DEFAULT_LOCALE;
let localeSyncEpoch = 0;
let pendingLanguageChanges = 0;

function notifyI18nResourceListeners(): void {
  resourceVersion += 1;
  resourceListeners.forEach((listener) => listener());
}

export const appI18next: I18nInstance = i18next.createInstance();

void appI18next.use(initReactI18next).init({
  lng: DEFAULT_LOCALE,
  fallbackLng: (code: string) => [...resolveLocalePackLookupChain(code)],
  load: "currentOnly",
  ns: [],
  defaultNS: "common",
  partialBundledLanguages: true,
  keySeparator: false,
  nsSeparator: false,
  interpolation: {
    escapeValue: false,
    prefix: "{",
    suffix: "}",
  },
  react: {
    useSuspense: false,
    bindI18n: "languageChanged loaded",
    bindI18nStore: "added removed",
  },
  initAsync: false,
});

appI18next.store.on("added", notifyI18nResourceListeners);
appI18next.store.on("removed", (lng: unknown) => {
  if (typeof lng === "string") {
    loadedCoreLocales.delete(lng.toLowerCase());
  }
  notifyI18nResourceListeners();
});

function isLocaleRelevantToActiveLanguage(targetLocale: string): boolean {
  const activeLocale = appI18next.language || latestRequestedLocale;
  const targetKey = targetLocale.toLowerCase();
  return resolveLocalePackLookupChain(activeLocale).some(
    (candidate) => candidate.toLowerCase() === targetKey,
  );
}

export function getI18nResourceVersion(): number {
  return resourceVersion;
}

export function subscribeI18nResources(listener: () => void): () => void {
  resourceListeners.add(listener);
  return () => {
    resourceListeners.delete(listener);
  };
}

function isResourceRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function lookupCoreNamespaceKey(
  ns: string,
  locale: string,
  key: string,
): string | undefined {
  const bundle: unknown = appI18next.getResourceBundle(locale, ns);
  if (isResourceRecord(bundle) && Object.hasOwn(bundle, key)) {
    const value = bundle[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

export function translateCoreNamespaceKey(
  ns: string,
  locale: string,
  key: string,
): string | undefined {
  for (const candidate of resolveLocalePackLookupChain(locale)) {
    const value = lookupCoreNamespaceKey(ns, candidate, key);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function assertCompatibleNamespaceKind(
  ns: string,
  kind: "namespace" | "catalog",
): void {
  const existing = registeredNamespaceKinds.get(ns);
  if (existing !== undefined && existing !== kind) {
    throw new Error(
      `Duplicate i18n namespace "${ns}": already registered as "${existing}", cannot re-register as "${kind}"`,
    );
  }
  registeredNamespaceKinds.set(ns, kind);
}

export function registerI18nextNamespace(
  ns: string,
  defaultMessages: Record<string, string>,
  loaders?: NamespaceLoaderMap,
): void {
  assertCompatibleNamespaceKind(ns, "namespace");
  const discovered = getDiscoveredNamespaceLoaders(ns);
  const merged: NamespaceLoaderMap =
    loaders !== undefined ? { ...discovered, ...loaders } : discovered;
  namespaceLoaders.set(ns, merged);
  appI18next.addResourceBundle(DEFAULT_LOCALE, ns, defaultMessages, true, true);
}

export function registerI18nextCatalogs(
  ns: string,
  catalogs: Readonly<
    Record<string, Readonly<Record<string, string | undefined>> | undefined>
  >,
): void {
  assertCompatibleNamespaceKind(ns, "catalog");
  for (const [locale, messages] of Object.entries(catalogs)) {
    if (messages !== undefined) {
      appI18next.addResourceBundle(locale, ns, messages, true, true);
    }
  }
}

export function loadI18nextNamespaceLocale(
  ns: string,
  locale: SupportedLocale | string,
): Promise<void> {
  if (isDefaultLocaleTag(locale)) {
    return Promise.resolve();
  }
  const registeredLoaders = namespaceLoaders.get(ns);
  const resolved = resolveNamespacePackLoader(ns, locale, registeredLoaders);
  if (resolved === null) {
    return Promise.resolve();
  }
  if (appI18next.hasResourceBundle(resolved.locale, ns)) {
    return Promise.resolve();
  }
  return fetchNamespacePack(ns, locale, registeredLoaders)
    .then((result) => {
      if (result === null) return;
      const silent = !isLocaleRelevantToActiveLanguage(result.locale);
      appI18next.addResourceBundle(
        result.locale,
        ns,
        result.messages,
        true,
        true,
        { silent },
      );
    })
    .catch(() => {});
}

export function loadCoreLocaleBundle(
  locale: SupportedLocale | string,
): Promise<void> {
  if (isDefaultLocaleTag(locale)) {
    return Promise.resolve();
  }
  const resolved = resolveCoreBundleLoader(locale);
  if (resolved === null) {
    return Promise.resolve();
  }
  const canonicalKey = resolved.locale.toLowerCase();
  if (loadedCoreLocales.has(canonicalKey)) {
    return Promise.resolve();
  }
  return fetchCoreLocaleBundle(resolved.locale)
    .then((result) => {
      if (result === null) return;
      const entries = Object.entries(result.bundle);
      loadedCoreLocales.add(result.locale.toLowerCase());
      if (entries.length === 0) return;

      const shouldNotify = isLocaleRelevantToActiveLanguage(result.locale);
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (entry === undefined) continue;
        const [ns, messages] = entry;
        const isLast = index === entries.length - 1;
        appI18next.addResourceBundle(result.locale, ns, messages, true, true, {
          silent: !shouldNotify || !isLast,
        });
      }
    })
    .catch(() => {});
}

function runI18nextLanguageChange(targetLocale: string, epoch: number): void {
  pendingLanguageChanges += 1;
  const onSettled = () => {
    pendingLanguageChanges = Math.max(0, pendingLanguageChanges - 1);
    if (
      pendingLanguageChanges === 0 &&
      appI18next.language !== latestRequestedLocale &&
      (targetLocale !== latestRequestedLocale || epoch !== localeSyncEpoch)
    ) {
      runI18nextLanguageChange(latestRequestedLocale, localeSyncEpoch);
    }
  };
  void appI18next.changeLanguage(targetLocale).then(onSettled, onSettled);
}

export function syncI18nextLocale(locale: string): void {
  localeSyncEpoch += 1;
  const epoch = localeSyncEpoch;
  latestRequestedLocale = locale;

  if (appI18next.language !== locale || pendingLanguageChanges > 0) {
    runI18nextLanguageChange(locale, epoch);
  }
  if (typeof document !== "undefined") {
    document.documentElement.dir = appI18next.dir(locale);
  }
  if (!isDefaultLocaleTag(locale)) {
    void loadCoreLocaleBundle(locale);
  }
}

export function resetCoreLocaleBundleStateForTest(locale?: string): void {
  if (locale === undefined) {
    loadedCoreLocales.clear();
  } else {
    loadedCoreLocales.delete(locale.toLowerCase());
  }
}
