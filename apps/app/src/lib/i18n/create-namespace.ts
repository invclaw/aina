import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_LOCALE,
  type AppLocalePreference,
  type SupportedLocale,
} from "@bb/domain";
import {
  getResolvedLocale,
  setPreferredLocale,
  useLocalePreference,
  useResolvedLocale,
} from "@/hooks/useAppLocale";
import {
  appI18next,
  loadI18nextNamespaceLocale,
  registerI18nextCatalogs,
  registerI18nextNamespace,
} from "./i18next";
import { resolveLocalePackLookupChain } from "./locale-packs";

export type NonDefaultLocale = Exclude<SupportedLocale, typeof DEFAULT_LOCALE>;

export type LocalePackLoaders<Messages extends Record<string, string>> =
  Readonly<
    Partial<
      Record<
        string,
        () => Promise<{
          readonly default: Partial<Messages>;
        }>
      >
    >
  >;

export type TranslateFn<Messages extends Record<string, string>> = (
  key: keyof Messages & string,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface I18nNamespace<Messages extends Record<string, string>> {
  readonly ns: string;
  readonly defaultMessages: Messages;
  loadLocale(locale: SupportedLocale | string): Promise<Messages>;
}

const EMPTY_INTERPOLATION_PARAMS: Readonly<Record<string, never>> = {};

export function getAppI18nLocale(): string {
  return appI18next.language || getResolvedLocale();
}

export function useAppI18nLocale(): string {
  const resolvedLocale = useResolvedLocale();
  const { i18n } = useTranslation(undefined, {
    i18n: appI18next,
    useSuspense: false,
  });
  return i18n.language || resolvedLocale;
}

export function createI18nNamespace<
  const Messages extends Record<string, string>,
>(
  ns: string,
  defaultMessages: Messages,
  loaders?: LocalePackLoaders<Record<keyof Messages, string>>,
): I18nNamespace<Record<keyof Messages, string>> {
  type NormalizedMessages = Record<keyof Messages, string>;
  const normalizedDefault = defaultMessages as NormalizedMessages;

  registerI18nextNamespace(ns, normalizedDefault, loaders);

  function loadLocale(
    locale: SupportedLocale | string,
  ): Promise<NormalizedMessages> {
    if (locale === DEFAULT_LOCALE) {
      return Promise.resolve(normalizedDefault);
    }
    return loadI18nextNamespaceLocale(ns, locale).then(() => {
      for (const candidate of resolveLocalePackLookupChain(locale)) {
        if (candidate === DEFAULT_LOCALE) break;
        const bundle = appI18next.getResourceBundle(candidate, ns) as
          | Partial<NormalizedMessages>
          | undefined;
        if (bundle !== undefined) {
          return { ...normalizedDefault, ...bundle };
        }
      }
      return normalizedDefault;
    });
  }

  return {
    ns,
    defaultMessages: normalizedDefault,
    loadLocale,
  };
}

export interface UseNamespaceI18nResult<
  Messages extends Record<string, string>,
> {
  readonly locale: SupportedLocale;
  readonly preference: AppLocalePreference;
  readonly setPreference: (next: AppLocalePreference) => void;
  readonly t: TranslateFn<Messages>;
}

export function useNamespaceI18n<Messages extends Record<string, string>>(
  namespace: I18nNamespace<Messages>,
): UseNamespaceI18nResult<Messages> {
  const locale = useResolvedLocale();
  const preference = useLocalePreference();

  const { t: i18nextT, i18n } = useTranslation(namespace.ns, {
    i18n: appI18next,
    useSuspense: false,
  });

  const activeLocale = i18n.language || locale;

  React.useEffect(() => {
    if (
      activeLocale !== DEFAULT_LOCALE &&
      !appI18next.hasResourceBundle(activeLocale, namespace.ns)
    ) {
      void namespace.loadLocale(activeLocale);
    }
  }, [activeLocale, namespace]);

  const t = React.useCallback<TranslateFn<Messages>>(
    (key, params) =>
      i18nextT(key, {
        lng: activeLocale,
        replace: params ?? EMPTY_INTERPOLATION_PARAMS,
        defaultValue: namespace.defaultMessages[key] ?? key,
      }),
    [activeLocale, i18nextT, namespace.defaultMessages],
  );

  return {
    locale,
    preference,
    setPreference: setPreferredLocale,
    t,
  };
}

export type AppI18nCatalog<Messages extends Record<string, string>> = {
  readonly en: Messages;
} & {
  readonly [locale: string]:
    | Partial<Record<keyof Messages, string>>
    | undefined;
};

export interface AppI18n<Messages extends Record<string, string>> {
  readonly ns: string;
  readonly catalog: AppI18nCatalog<Record<keyof Messages, string>>;
  translate(
    locale: string,
    key: keyof Messages & string,
    params?: Readonly<Record<string, string | number>>,
  ): string;
  t(
    key: keyof Messages & string,
    params?: Readonly<Record<string, string | number>>,
  ): string;
  useTranslate(): {
    readonly locale: string;
    readonly t: TranslateFn<Messages>;
  };
}

export function createAppI18n<const Messages extends Record<string, string>>(
  ns: string,
  catalog: AppI18nCatalog<Messages>,
): AppI18n<Record<keyof Messages, string>> {
  type Normalized = Record<keyof Messages, string>;
  type Key = keyof Normalized & string;
  const normalizedCatalog = catalog as AppI18nCatalog<Normalized>;

  registerI18nextCatalogs(ns, normalizedCatalog);

  function translate(
    locale: string,
    key: Key,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return appI18next.t(key, {
      ns,
      lng: locale,
      replace: params ?? EMPTY_INTERPOLATION_PARAMS,
      defaultValue: normalizedCatalog.en[key] ?? key,
    });
  }

  function t(
    key: Key,
    params?: Readonly<Record<string, string | number>>,
  ): string {
    return translate(getAppI18nLocale(), key, params);
  }

  function useTranslate() {
    const resolvedLocale = useResolvedLocale();
    const { t: i18nextT, i18n } = useTranslation(ns, {
      i18n: appI18next,
      useSuspense: false,
    });
    const activeLocale = i18n.language || resolvedLocale;
    const boundT = React.useCallback<TranslateFn<Normalized>>(
      (key, params) =>
        i18nextT(key, {
          lng: activeLocale,
          replace: params ?? EMPTY_INTERPOLATION_PARAMS,
          defaultValue: normalizedCatalog.en[key] ?? key,
        }),
      [activeLocale, i18nextT],
    );
    return { locale: activeLocale, t: boundT };
  }

  return {
    ns,
    catalog: normalizedCatalog,
    translate,
    t,
    useTranslate,
  };
}
