import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { describe, expect, it } from "vitest";
import {
  composerPluginI18n,
  EN_COMPOSER_MESSAGES,
  type ComposerMessages,
} from "./i18n.js";
import { COMPOSER_LOCALE_CATALOGS } from "./locales/index.js";

function extractPlaceholders(template: string): string[] {
  return [...template.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map((match) => match[1] ?? "")
    .sort();
}

describe("composer plugin i18n", () => {
  it("keeps standalone zh-CN and zh-TW catalogs in exact key and placeholder parity with EN_COMPOSER_MESSAGES", () => {
    const enKeys = Object.keys(EN_COMPOSER_MESSAGES).sort();
    expect(enKeys.length).toBeGreaterThan(0);

    for (const locale of ["zh-CN", "zh-TW"] as const) {
      const catalog = COMPOSER_LOCALE_CATALOGS[locale] as Record<
        string,
        string | undefined
      >;
      expect(catalog, `missing standalone catalog for ${locale}`).toBeDefined();

      const localeKeys = Object.keys(catalog).sort();
      expect(localeKeys, `${locale} keys must match en keys`).toEqual(enKeys);

      for (const key of enKeys) {
        const enValue =
          EN_COMPOSER_MESSAGES[key as keyof typeof EN_COMPOSER_MESSAGES];
        const localizedValue = catalog[key];
        expect(
          typeof localizedValue === "string" &&
            localizedValue.trim().length > 0,
          `${locale}.${key} must be a non-empty string`,
        ).toBe(true);
        expect(
          extractPlaceholders(localizedValue ?? ""),
          `${locale}.${key} placeholders must match en`,
        ).toEqual(extractPlaceholders(enValue));
      }
    }
  });

  it("resolves zh-CN, zh-TW, BCP-47 fallback chains, and unknown locales cleanly", () => {
    expect(composerPluginI18n.tFor("en", "send")).toBe("Send");
    expect(composerPluginI18n.tFor("zh-CN", "send")).toBe("发送");
    expect(composerPluginI18n.tFor("zh-TW", "send")).toBe("傳送");
    expect(
      composerPluginI18n.tFor("zh-CN", "projectPrefix", { label: "bb" }),
    ).toBe("项目：bb");
    expect(
      composerPluginI18n.tFor("zh-TW", "projectPrefix", { label: "bb" }),
    ).toBe("專案：bb");

    expect(composerPluginI18n.tFor("zh-HK", "send")).toBe("傳送");
    expect(composerPluginI18n.tFor("zh-HK", "threadStorage")).toBe(
      "對話儲存空間",
    );
    expect(composerPluginI18n.tFor("zh-Hans-SG", "send")).toBe("发送");
    expect(composerPluginI18n.tFor("zh-Hans-SG", "threadStorage")).toBe(
      "会话存储",
    );

    expect(composerPluginI18n.tFor("ja", "send")).toBe("Send");
    expect(
      composerPluginI18n.tFor("fr", "attachmentPrefix", { label: "spec.md" }),
    ).toBe("Attachment: spec.md");
  });

  it("falls back per-key to English when a locale catalog is partial", () => {
    const partialJa: Partial<ComposerMessages> = {
      send: "送信",
      projectPrefix: "プロジェクト：{label}",
    };
    const partialI18n = experimental_createPluginI18n({
      en: EN_COMPOSER_MESSAGES,
      ...COMPOSER_LOCALE_CATALOGS,
      ja: partialJa,
    });

    expect(partialI18n.tFor("ja", "send")).toBe("送信");
    expect(partialI18n.tFor("ja", "projectPrefix", { label: "bb" })).toBe(
      "プロジェクト：bb",
    );
    expect(partialI18n.tFor("ja", "queue")).toBe("Queue");
    expect(partialI18n.tFor("ja-JP", "send")).toBe("送信");
    expect(partialI18n.tFor("ja-JP", "queue")).toBe("Queue");
  });
});
