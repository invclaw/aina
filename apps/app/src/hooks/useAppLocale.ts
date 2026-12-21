import * as React from "react";
import { getDefaultStore } from "jotai";
import { atomWithStorage } from "jotai/utils";
import {
  DEFAULT_LOCALE,
  isAppLocalePreference,
  resolveAppLocale,
  resolveSystemLocale,
  type AppLocalePreference,
  type SupportedLocale,
} from "@bb/domain";
import {
  registerSharedLocaleSource,
  setDocumentLocale,
} from "@bb/shared-ui/lib/document-locale";
import { useQueryClient } from "@tanstack/react-query";
import { readCachedGeneralSettings } from "@/hooks/cache-owners/system-config-cache-owner";
import { useUpdateGeneralSettings } from "@/hooks/mutations/settings-mutations";
import { useSystemConfig } from "@/hooks/queries/system-queries";
import { createLocalStorageEnumStorage } from "@/lib/browser-storage";
import {
  getI18nResourceVersion,
  lookupCoreNamespaceKey,
  subscribeI18nResources,
  syncI18nextLocale,
} from "@/lib/i18n/i18next";

export const LOCALE_STORAGE_KEY = "bb.locale";

type LocaleListener = () => void;

const localePreferenceStorage =
  createLocalStorageEnumStorage<AppLocalePreference>(isAppLocalePreference);

const localePreferenceAtom = atomWithStorage<AppLocalePreference>(
  LOCALE_STORAGE_KEY,
  "system",
  localePreferenceStorage,
  { getOnInit: true },
);

function getBrowserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return typeof navigator.language === "string" ? [navigator.language] : [];
}

export function getLocalePreference(): AppLocalePreference {
  return getDefaultStore().get(localePreferenceAtom);
}

export function getSystemResolvedLocale(): SupportedLocale {
  return resolveSystemLocale(getBrowserLanguages());
}

export function getResolvedLocale(): SupportedLocale {
  return resolveAppLocale(getLocalePreference(), getBrowserLanguages());
}

let currentPreference: AppLocalePreference = "system";
let currentLocale: SupportedLocale = DEFAULT_LOCALE;
let initialized = false;
let localWriteEpoch = 0;
let pendingServerLocaleWrite: AppLocalePreference | null = null;
const preferenceSubscribers = new Set<LocaleListener>();
const localeSubscribers = new Set<LocaleListener>();

function syncHostDocumentLocale(locale: SupportedLocale): void {
  setDocumentLocale(locale);
  syncI18nextLocale(locale);
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
}

function emitLocale(): void {
  const nextPreference = getLocalePreference();
  const nextLocale = getResolvedLocale();
  syncHostDocumentLocale(nextLocale);

  const preferenceChanged = nextPreference !== currentPreference;
  const localeChanged = nextLocale !== currentLocale;
  currentPreference = nextPreference;
  currentLocale = nextLocale;

  if (preferenceChanged) {
    preferenceSubscribers.forEach((listener) => listener());
  }
  if (localeChanged) {
    localeSubscribers.forEach((listener) => listener());
  }
}

function ensureLocaleObserver(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  currentPreference = getLocalePreference();
  currentLocale = getResolvedLocale();
  setDocumentLocale(currentLocale);
  if (currentLocale !== DEFAULT_LOCALE) {
    syncI18nextLocale(currentLocale);
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = currentLocale;
  }
  getDefaultStore().sub(localePreferenceAtom, emitLocale);
  window.addEventListener("languagechange", emitLocale);
}

export function setPreferredLocale(preference: AppLocalePreference): number {
  localWriteEpoch += 1;
  getDefaultStore().set(localePreferenceAtom, preference);
  emitLocale();
  return localWriteEpoch;
}

function subscribeLocalePreference(listener: LocaleListener): () => void {
  ensureLocaleObserver();
  preferenceSubscribers.add(listener);
  return () => {
    preferenceSubscribers.delete(listener);
  };
}

function subscribeResolvedLocale(listener: LocaleListener): () => void {
  ensureLocaleObserver();
  localeSubscribers.add(listener);
  return () => {
    localeSubscribers.delete(listener);
  };
}

registerSharedLocaleSource({
  getLocale: getResolvedLocale,
  subscribe: subscribeResolvedLocale,
  translate: lookupCoreNamespaceKey,
  subscribeResources: subscribeI18nResources,
  getResourceVersion: getI18nResourceVersion,
});

export function useLocalePreference(): AppLocalePreference {
  return React.useSyncExternalStore(
    subscribeLocalePreference,
    getLocalePreference,
    () => "system",
  );
}

export function useResolvedLocale(): SupportedLocale {
  return React.useSyncExternalStore(
    subscribeResolvedLocale,
    () => {
      if (typeof window === "undefined") return DEFAULT_LOCALE;
      currentLocale = getResolvedLocale();
      return currentLocale;
    },
    () => DEFAULT_LOCALE,
  );
}

function consumePendingServerLocaleWrite(): AppLocalePreference | null {
  const pending = pendingServerLocaleWrite;
  pendingServerLocaleWrite = null;
  return pending;
}

function setPendingServerLocaleWrite(next: AppLocalePreference | null): void {
  pendingServerLocaleWrite = next;
}

export function useAppLocaleSync(): void {
  const { data } = useSystemConfig();
  const { mutate: updateGeneralSettings } = useUpdateGeneralSettings();
  const serverLocale = data?.generalSettings.locale;
  const seenEpochRef = React.useRef(localWriteEpoch);
  const previousServerLocaleRef = React.useRef<AppLocalePreference | undefined>(
    undefined,
  );

  React.useLayoutEffect(() => {
    ensureLocaleObserver();
  }, []);

  React.useEffect(() => {
    if (serverLocale === undefined) return;
    const prevServerLocale = previousServerLocaleRef.current;
    previousServerLocaleRef.current = serverLocale;
    const localChangedSinceLastSync = seenEpochRef.current !== localWriteEpoch;
    seenEpochRef.current = localWriteEpoch;
    const pending = consumePendingServerLocaleWrite();
    if (pending !== null) {
      if (pending !== serverLocale) {
        updateGeneralSettings({ locale: pending });
      }
      return;
    }
    if (prevServerLocale === serverLocale) {
      return;
    }
    if (localChangedSinceLastSync && prevServerLocale === undefined) {
      return;
    }
    if (getLocalePreference() !== serverLocale) {
      getDefaultStore().set(localePreferenceAtom, serverLocale);
      emitLocale();
    }
  }, [serverLocale, updateGeneralSettings]);
}

export function useUpdateAppLocale(): (next: AppLocalePreference) => void {
  const queryClient = useQueryClient();
  const updateSettings = useUpdateGeneralSettings();
  const { mutate } = updateSettings;

  return React.useCallback(
    (next: AppLocalePreference) => {
      const previousPreference = getLocalePreference();
      const writeEpoch = setPreferredLocale(next);
      if (readCachedGeneralSettings(queryClient) !== undefined) {
        setPendingServerLocaleWrite(null);
        mutate(
          { locale: next },
          {
            onError: () => {
              if (writeEpoch !== localWriteEpoch) return;
              const authoritative =
                readCachedGeneralSettings(queryClient)?.locale ??
                previousPreference;
              if (getLocalePreference() !== authoritative) {
                getDefaultStore().set(localePreferenceAtom, authoritative);
                emitLocale();
              }
            },
          },
        );
      } else {
        setPendingServerLocaleWrite(next);
      }
    },
    [mutate, queryClient],
  );
}

export function resetAppLocalePendingWriteForTest(): void {
  setPendingServerLocaleWrite(null);
}
