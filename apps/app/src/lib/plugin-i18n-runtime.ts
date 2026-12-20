import { createPluginCatalogTranslator } from "@bb/domain/plugin-i18n";
import type {
  ExperimentalPluginI18n,
  ExperimentalPluginI18nCatalogs,
  ExperimentalPluginI18nMessages,
  ExperimentalPluginI18nTranslate,
} from "@get-bb/plugin-sdk";
import { getResolvedLocale, useResolvedLocale } from "@/hooks/useAppLocale";

export function hostCreatePluginI18n<
  Messages extends ExperimentalPluginI18nMessages,
>(
  catalogs: ExperimentalPluginI18nCatalogs<Messages>,
): ExperimentalPluginI18n<Messages> {
  const { tFor, translatorFor } = createPluginCatalogTranslator(catalogs);

  function useLocale(): string {
    return useResolvedLocale();
  }

  function getLocale(): string {
    return getResolvedLocale();
  }

  function useT(): ExperimentalPluginI18nTranslate<Messages> {
    return translatorFor(useResolvedLocale());
  }

  function useI18n(): {
    locale: string;
    t: ExperimentalPluginI18nTranslate<Messages>;
  } {
    const locale = useResolvedLocale();
    return { locale, t: translatorFor(locale) };
  }

  const t: ExperimentalPluginI18nTranslate<Messages> = (key, params) =>
    tFor(getResolvedLocale(), key, params);

  return {
    useLocale,
    getLocale,
    useT,
    useI18n,
    t,
    tFor,
  };
}
