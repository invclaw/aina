import { DEFAULT_LOCALE, type SupportedLocale } from "@bb/domain";
import { loadCoreLocaleBundle, loadI18nextNamespaceLocale } from "./i18next";

export const ONBOARDING_NAMESPACE = "onboarding";
export const SETTINGS_NAMESPACE = "settings";

const ONBOARDING_SEEN_STORAGE_KEY = "bb.onboarding.seen";

export function preloadCoreLocale(
  locale: SupportedLocale | string,
): Promise<void> {
  if (locale === DEFAULT_LOCALE) return Promise.resolve();
  return loadCoreLocaleBundle(locale);
}

export function preloadOnboardingLocale(
  locale: SupportedLocale | string,
): Promise<void> {
  if (locale === DEFAULT_LOCALE) return Promise.resolve();
  return loadI18nextNamespaceLocale(ONBOARDING_NAMESPACE, locale);
}

export function preloadSettingsLocale(
  locale: SupportedLocale | string,
): Promise<void> {
  if (locale === DEFAULT_LOCALE) return Promise.resolve();
  return loadI18nextNamespaceLocale(SETTINGS_NAMESPACE, locale);
}

function hasSeenOnboarding(): boolean {
  try {
    return window.localStorage.getItem(ONBOARDING_SEEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function preloadInitialRouteLocale(
  locale: SupportedLocale | string,
): void {
  if (typeof window === "undefined" || locale === DEFAULT_LOCALE) return;
  void preloadCoreLocale(locale);
  if (!hasSeenOnboarding()) {
    void preloadOnboardingLocale(locale);
  }
  if (window.location.pathname.startsWith("/settings")) {
    void preloadSettingsLocale(locale);
  }
}
