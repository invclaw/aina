import { describe, expect, it } from "vitest";
import {
  SUPPORTED_LOCALES,
  appLocalePreferenceSchema,
  buildInlineLocaleBootScript,
  formatMessage,
  getLocaleDefinition,
  isAppLocalePreference,
  isSupportedLocale,
  resolveAppLocale,
  resolveSystemLocale,
  type LocaleDefinition,
} from "../src/locale.js";

describe("locale registry and resolution", () => {
  it("resolves Simplified and Traditional Chinese and English system tags accurately", () => {
    expect(resolveSystemLocale(["zh-CN", "en-US"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-Hans-HK"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-Hans-TW"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-SG"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-MY"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-x-tw"])).toBe("zh-CN");
    expect(resolveSystemLocale(["zh-TW", "zh-CN"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-HK"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-MO"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-Hant-HK"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-Hant-MO"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-Hant-SG"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-cmn-Hant-TW"])).toBe("zh-TW");
    expect(resolveSystemLocale(["zh-yue-HK"])).toBe("zh-TW");
    expect(resolveSystemLocale(["en-GB"])).toBe("en");
    expect(resolveSystemLocale(["fr-FR", "zh-TW"])).toBe("zh-TW");
    expect(resolveSystemLocale(["fr-FR"])).toBe("en");
    expect(resolveSystemLocale([])).toBe("en");
    expect(resolveSystemLocale(undefined)).toBe("en");
  });

  it("resolves explicit preferences directly and system preference dynamically", () => {
    expect(resolveAppLocale("zh-CN", ["en-US"])).toBe("zh-CN");
    expect(resolveAppLocale("zh-TW", ["en-US"])).toBe("zh-TW");
    expect(resolveAppLocale("en", ["zh-CN"])).toBe("en");
    expect(resolveAppLocale("system", ["zh-TW"])).toBe("zh-TW");
    expect(resolveAppLocale("system", ["zh-CN"])).toBe("zh-CN");
    expect(resolveAppLocale("system", ["en-US"])).toBe("en");
  });

  it("validates locale ids and preferences from the central registry", () => {
    for (const entry of SUPPORTED_LOCALES) {
      expect(isSupportedLocale(entry.id)).toBe(true);
      expect(isAppLocalePreference(entry.id)).toBe(true);
      expect(appLocalePreferenceSchema.safeParse(entry.id).success).toBe(true);
    }
    expect(isAppLocalePreference("system")).toBe(true);
    expect(isSupportedLocale("system")).toBe(false);
    expect(isAppLocalePreference("invalid-locale")).toBe(false);
  });

  it("marks built-in locales as complete and keeps completeness optional on LocaleDefinition", () => {
    expect(getLocaleDefinition("en").completeness).toBe("complete");
    expect(getLocaleDefinition("zh-CN").completeness).toBe("complete");
    expect(getLocaleDefinition("zh-TW").completeness).toBe("complete");

    const omittedCompleteness: LocaleDefinition = {
      id: "en",
      nativeLabel: "English",
      matchPrefixes: ["en"],
    };
    expect(omittedCompleteness.completeness).toBeUndefined();

    const _invalidPartial: LocaleDefinition = {
      id: "en",
      nativeLabel: "English",
      matchPrefixes: ["en"],
      // @ts-expect-error completeness only accepts "complete" or omission
      completeness: "partial",
    };
    expect(_invalidPartial.id).toBe("en");
  });

  it("interpolates named placeholders and leaves unknown placeholders intact", () => {
    expect(formatMessage("Import {count} projects", { count: 3 })).toBe(
      "Import 3 projects",
    );
    expect(formatMessage("On {machine}", { machine: "MacBook" })).toBe(
      "On MacBook",
    );
    expect(formatMessage("Keep {missing}", {})).toBe("Keep {missing}");
  });

  it("generates an inline boot script with exact parity to resolveAppLocale", () => {
    const script = buildInlineLocaleBootScript();
    const runBoot = (args: {
      stored?: string | null;
      storageThrows?: boolean;
      languages?: readonly string[];
      language?: string;
    }) => {
      const documentElement = {
        lang: "",
        dataset: {} as Record<string, string>,
      };
      const runScript = new Function(
        "document",
        "navigator",
        "localStorage",
        script,
      ) as (
        document: { documentElement: typeof documentElement },
        navigator: { languages?: readonly string[]; language?: string },
        localStorage: { getItem: () => string | null },
      ) => void;
      runScript(
        { documentElement },
        {
          languages: args.languages,
          language: args.language,
        },
        {
          getItem: () => {
            if (args.storageThrows) throw new Error("blocked");
            return args.stored ?? null;
          },
        },
      );
      return {
        lang: documentElement.lang,
        bbLocale: documentElement.dataset.bbLocale,
      };
    };

    const browserCases: readonly (readonly string[])[] = [
      ["zh-CN", "en-US"],
      ["zh-Hans-CN"],
      ["zh-Hans-HK"],
      ["zh-Hans-TW"],
      ["zh-SG"],
      ["zh-MY"],
      ["zh"],
      ["zh-x-tw"],
      ["zh-TW", "zh-CN"],
      ["zh-HK"],
      ["zh-MO"],
      ["zh-Hant-HK"],
      ["zh-Hant-MO"],
      ["zh-Hant-SG"],
      ["zh-cmn-Hant-TW"],
      ["zh-yue-HK"],
      ["en-GB"],
      ["fr-FR", "zh-TW"],
      ["fr-FR"],
      [],
    ];

    for (const languages of browserCases) {
      const expected = resolveAppLocale("system", languages);
      expect(runBoot({ stored: "system", languages })).toEqual({
        lang: expected,
        bbLocale: expected,
      });
    }

    expect(runBoot({ stored: "zh-TW", languages: ["en-US"] })).toEqual({
      lang: "zh-TW",
      bbLocale: "zh-TW",
    });
    expect(runBoot({ stored: "invalid-tag", languages: ["zh-HK"] })).toEqual({
      lang: "zh-TW",
      bbLocale: "zh-TW",
    });
    expect(runBoot({ storageThrows: true, language: "zh_CN" })).toEqual({
      lang: "zh-CN",
      bbLocale: "zh-CN",
    });

    const scriptWithJa = buildInlineLocaleBootScript("bb.locale", [
      ...SUPPORTED_LOCALES,
      { id: "ja", matchPrefixes: ["ja"] },
    ]);
    const jaDoc = { lang: "", dataset: {} as Record<string, string> };
    const runJaScript = new Function(
      "document",
      "navigator",
      "localStorage",
      scriptWithJa,
    ) as (
      document: { documentElement: typeof jaDoc },
      navigator: { languages: readonly string[] },
      localStorage: { getItem: () => string },
    ) => void;
    runJaScript(
      { documentElement: jaDoc },
      { languages: ["ja-JP", "en-US"] },
      { getItem: () => "system" },
    );
    expect(jaDoc).toEqual({ lang: "ja", dataset: { bbLocale: "ja" } });
  });
});
