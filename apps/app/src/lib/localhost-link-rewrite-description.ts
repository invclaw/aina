import { rewriteLocalhostLinkHref } from "@bb/client-core";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

const EXAMPLE_HREF = "http://localhost:3000/";

const localhostRewriteI18n = createAppI18n(
  "lib-localhost-link-rewrite-description",
  {
    en: {
      description:
        "When enabled, localhost URLs are rewritten to use the same host or IP address you use to open aina. For example: {from} → {to}",
    },
  },
);

export function localhostLinkRewriteDescription(
  currentHostname: string | undefined,
  locale: string = getAppI18nLocale(),
): string | null {
  if (currentHostname === undefined) {
    return null;
  }

  const rewrittenHref = rewriteLocalhostLinkHref({
    currentHostname,
    enabled: true,
    href: EXAMPLE_HREF,
  });
  if (rewrittenHref === undefined || rewrittenHref === EXAMPLE_HREF) {
    return null;
  }

  return localhostRewriteI18n.translate(locale, "description", {
    from: EXAMPLE_HREF,
    to: rewrittenHref,
  });
}
