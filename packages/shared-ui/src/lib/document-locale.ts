import { useCallback, useSyncExternalStore } from "react";
import { resolveSystemLocale } from "@bb/domain/locale";
import { buildPluginLocaleLookupChain } from "@bb/domain/plugin-i18n";

export const SHARED_UI_LOCALES = ["en", "zh-CN", "zh-TW"] as const;

export type SharedUiLocale = string;

export const DEFAULT_SHARED_LOCALE = "en" as const;
export const DOCUMENT_LOCALE_EVENT = "bb:locale-change";

const BCP47_LOCALE_TAG_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/u;

function normalizeLookupKey(raw: string): string {
  return raw.trim().replaceAll("_", "-").toLowerCase();
}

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

export function isSharedUiLocale(value: unknown): value is SharedUiLocale {
  return typeof value === "string" && BCP47_LOCALE_TAG_PATTERN.test(value);
}

function browserLanguageTags(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return typeof navigator.language === "string" ? [navigator.language] : [];
}

export function resolveBrowserFallbackLocale(
  languages: readonly string[],
): SharedUiLocale {
  return resolveSystemLocale(languages);
}

export interface SharedLocaleSource {
  readonly getLocale: () => string;
  readonly subscribe: (listener: () => void) => () => void;
  readonly translate?: (
    ns: string,
    locale: string,
    key: string,
  ) => string | undefined;
  readonly subscribeResources?: (listener: () => void) => () => void;
  readonly getResourceVersion?: () => number;
}

interface PluginRuntimeLocaleBridge {
  readonly experimental_getLocale?: () => string;
}

let registeredLocaleSource: SharedLocaleSource | null = null;
const sourceRegistrationListeners = new Set<() => void>();
let sourceRegistrationEpoch = 0;
let resourceUpdateTick = 0;
const resourceListeners = new Set<() => void>();
let unsubscribeSourceResources: (() => void) | null = null;

function notifyResourceListeners(): void {
  resourceUpdateTick += 1;
  resourceListeners.forEach((listener) => listener());
}

function syncSourceResourceSubscription(): void {
  unsubscribeSourceResources?.();
  unsubscribeSourceResources = null;
  if (
    resourceListeners.size > 0 &&
    registeredLocaleSource?.subscribeResources !== undefined
  ) {
    unsubscribeSourceResources = registeredLocaleSource.subscribeResources(
      notifyResourceListeners,
    );
  }
}

function subscribeSharedLocaleResources(listener: () => void): () => void {
  const wasEmpty = resourceListeners.size === 0;
  resourceListeners.add(listener);
  if (wasEmpty) {
    syncSourceResourceSubscription();
  }
  return () => {
    resourceListeners.delete(listener);
    if (resourceListeners.size === 0) {
      syncSourceResourceSubscription();
    }
  };
}

function getSharedLocaleResourceSnapshot(): string {
  const hostVersion = registeredLocaleSource?.getResourceVersion?.() ?? 0;
  return `${sourceRegistrationEpoch}:${resourceUpdateTick}:${hostVersion}`;
}

function noopSubscribe(): () => void {
  return () => {};
}

function defaultResourceSnapshot(): string {
  return "0:0:0";
}

function useSharedLocaleResourceVersion(enabled: boolean): string {
  return useSyncExternalStore(
    enabled ? subscribeSharedLocaleResources : noopSubscribe,
    enabled ? getSharedLocaleResourceSnapshot : defaultResourceSnapshot,
    defaultResourceSnapshot,
  );
}

export function registerSharedLocaleSource(
  source: SharedLocaleSource | null,
): void {
  registeredLocaleSource = source;
  sourceRegistrationEpoch += 1;
  syncSourceResourceSubscription();
  sourceRegistrationListeners.forEach((listener) => listener());
  resourceListeners.forEach((listener) => listener());
}

function normalizeSharedUiLocale(
  raw: string | null | undefined,
): SharedUiLocale | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (isSharedUiLocale(trimmed)) return trimmed;
  return resolveBrowserFallbackLocale([trimmed]);
}

function readPluginRuntimeLocale(): SharedUiLocale | null {
  const host = globalThis as {
    __bbPluginRuntime?: { pluginSdkApp?: PluginRuntimeLocaleBridge };
  };
  const getter = host.__bbPluginRuntime?.pluginSdkApp?.experimental_getLocale;
  if (typeof getter !== "function") return null;
  return normalizeSharedUiLocale(getter());
}

function readExplicitDocumentLocaleTag(): SharedUiLocale | null {
  if (typeof document === "undefined") return null;
  const datasetLocale = document.documentElement.dataset.bbLocale?.trim();
  if (isSharedUiLocale(datasetLocale)) {
    return datasetLocale;
  }
  const htmlLang = document.documentElement.lang?.trim();
  if (isSharedUiLocale(htmlLang)) {
    return htmlLang;
  }
  return null;
}

export function getDocumentLocale(): SharedUiLocale {
  if (registeredLocaleSource !== null) {
    return (
      normalizeSharedUiLocale(registeredLocaleSource.getLocale()) ??
      DEFAULT_SHARED_LOCALE
    );
  }
  return (
    readPluginRuntimeLocale() ??
    readExplicitDocumentLocaleTag() ??
    resolveBrowserFallbackLocale(browserLanguageTags())
  );
}

export function setDocumentLocale(locale: SharedUiLocale): void {
  if (typeof document === "undefined" || !isSharedUiLocale(locale)) return;
  const previous = document.documentElement.dataset.bbLocale;
  document.documentElement.dataset.bbLocale = locale;
  if (previous !== locale && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(DOCUMENT_LOCALE_EVENT, { detail: { locale } }),
    );
  }
}

export function subscribeDocumentLocale(listener: () => void): () => void {
  let unsubscribeRegistered: (() => void) | null = null;

  const bindRegistered = () => {
    unsubscribeRegistered?.();
    unsubscribeRegistered =
      registeredLocaleSource !== null
        ? registeredLocaleSource.subscribe(listener)
        : null;
  };

  bindRegistered();

  const onSourceChange = () => {
    bindRegistered();
    listener();
  };
  sourceRegistrationListeners.add(onSourceChange);

  if (typeof window !== "undefined") {
    window.addEventListener(DOCUMENT_LOCALE_EVENT, listener);
  }

  return () => {
    sourceRegistrationListeners.delete(onSourceChange);
    unsubscribeRegistered?.();
    if (typeof window !== "undefined") {
      window.removeEventListener(DOCUMENT_LOCALE_EVENT, listener);
    }
  };
}

export function useDocumentLocale(): SharedUiLocale {
  return useSyncExternalStore(
    subscribeDocumentLocale,
    getDocumentLocale,
    () => DEFAULT_SHARED_LOCALE,
  );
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
  for (const candidate of buildPluginLocaleLookupChain(locale)) {
    const hit = normalizedMap.get(candidate);
    if (hit !== undefined) {
      return hit;
    }
  }
  return values[DEFAULT_SHARED_LOCALE];
}

function interpolateTemplate(
  template: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/gu, (full, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key)
      ? String(params[key])
      : full,
  );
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

  function translate(
    locale: SharedUiLocale,
    key: Key,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    const hostTranslate =
      namespace !== undefined ? registeredLocaleSource?.translate : undefined;
    for (const candidate of buildPluginLocaleLookupChain(locale)) {
      if (hostTranslate !== undefined && namespace !== undefined) {
        const hostValue = hostTranslate(
          namespace,
          canonicalizeBcp47Tag(candidate),
          key,
        );
        if (typeof hostValue === "string" && hostValue.length > 0) {
          return interpolateTemplate(hostValue, params);
        }
      }
      const value = catalogMap.get(candidate)?.[key];
      if (typeof value === "string" && value.length > 0) {
        return interpolateTemplate(value, params);
      }
    }
    const fallback = normalizedCatalog.en[key] ?? key;
    return interpolateTemplate(fallback, params);
  }

  function translateForVersion(
    locale: SharedUiLocale,
    key: Key,
    params: Readonly<Record<string, string | number>> | undefined,
    _resourceVersion: string,
  ): string {
    return translate(locale, key, params);
  }

  function useTranslate() {
    const locale = useDocumentLocale();
    const resourceVersion = useSharedLocaleResourceVersion(
      namespace !== undefined,
    );
    const t = useCallback(
      (key: Key, params?: Readonly<Record<string, string | number>>) =>
        translateForVersion(locale, key, params, resourceVersion),
      [locale, resourceVersion],
    );
    return { locale, t };
  }

  return {
    ...(namespace !== undefined ? { namespace } : {}),
    catalog: normalizedCatalog,
    translate,
    useTranslate,
  };
}
