import type { Plugin } from "vite";
import { buildInlineLocaleBootScript } from "@bb/domain/locale";

const INLINE_LOCALE_BOOT_PLACEHOLDER = "/* __BB_INLINE_LOCALE_BOOT__ */";

export function localeBoot(): Plugin {
  const generatedScript = buildInlineLocaleBootScript("bb.locale");
  return {
    name: "bb-locale-boot",
    transformIndexHtml(html) {
      if (!html.includes(INLINE_LOCALE_BOOT_PLACEHOLDER)) {
        throw new Error(
          `Expected ${INLINE_LOCALE_BOOT_PLACEHOLDER} placeholder in index.html`,
        );
      }
      return html.replace(INLINE_LOCALE_BOOT_PLACEHOLDER, generatedScript);
    },
  };
}
