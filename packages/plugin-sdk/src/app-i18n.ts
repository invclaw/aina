import { createPluginCatalogTranslator } from "@bb/domain/plugin-i18n";
import type {
  ExperimentalPluginI18n,
  ExperimentalPluginI18nCatalogs,
  ExperimentalPluginI18nMessages,
  ExperimentalPluginI18nTranslate,
} from "./app-contract.js";

export function createPluginI18nWithRuntime(
  useLocaleRuntime: () => string,
  getLocaleRuntime: () => string,
): <Messages extends ExperimentalPluginI18nMessages>(
  catalogs: ExperimentalPluginI18nCatalogs<Messages>,
) => ExperimentalPluginI18n<Messages> {
  return function createPluginI18n<
    Messages extends ExperimentalPluginI18nMessages,
  >(
    catalogs: ExperimentalPluginI18nCatalogs<Messages>,
  ): ExperimentalPluginI18n<Messages> {
    const { tFor, translatorFor } = createPluginCatalogTranslator(catalogs);

    function useLocale(): string {
      return useLocaleRuntime();
    }

    function getLocale(): string {
      return getLocaleRuntime();
    }

    function useT(): ExperimentalPluginI18nTranslate<Messages> {
      return translatorFor(useLocaleRuntime());
    }

    function useI18n(): {
      locale: string;
      t: ExperimentalPluginI18nTranslate<Messages>;
    } {
      const locale = useLocaleRuntime();
      return { locale, t: translatorFor(locale) };
    }

    const t: ExperimentalPluginI18nTranslate<Messages> = (key, params) =>
      tFor(getLocaleRuntime(), key, params);

    return {
      useLocale,
      getLocale,
      useT,
      useI18n,
      t,
      tFor,
    };
  };
}
