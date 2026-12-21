import * as React from "react";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

export const CHILD_THREAD_NOUN = "child thread";

const childThreadCopyI18n = createAppI18n("child-thread-copy", {
  en: {
    singularNoun: CHILD_THREAD_NOUN,
    pluralNoun: `${CHILD_THREAD_NOUN}s`,
    countSingular: "{count} child thread",
    countPlural: "{count} child threads",
    andCount: "and {countLabel}",
  },
});

export function childThreadNoun(
  count: number,
  locale: string = getAppI18nLocale(),
): string {
  return childThreadCopyI18n.translate(
    locale,
    count === 1 ? "singularNoun" : "pluralNoun",
  );
}

export function formatChildThreadCount(
  count: number,
  locale: string = getAppI18nLocale(),
): string {
  return childThreadCopyI18n.translate(
    locale,
    count === 1 ? "countSingular" : "countPlural",
    { count },
  );
}

export function formatAndChildThreadCount(
  count: number,
  locale: string = getAppI18nLocale(),
): string {
  return childThreadCopyI18n.translate(locale, "andCount", {
    countLabel: formatChildThreadCount(count, locale),
  });
}

export function useFormatChildThreadCount(): (count: number) => string {
  const { t } = childThreadCopyI18n.useTranslate();
  return React.useCallback(
    (count: number) =>
      t(count === 1 ? "countSingular" : "countPlural", { count }),
    [t],
  );
}
