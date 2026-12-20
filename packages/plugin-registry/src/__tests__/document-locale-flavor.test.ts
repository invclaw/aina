import { afterEach, describe, expect, it } from "vitest";
import {
  createSharedTranslator,
  getDocumentLocale,
  isSharedUiLocale,
  pickLocaleValue,
  resolveBrowserFallbackLocale,
} from "../../flavors/lib/document-locale.js";

afterEach(() => {
  delete (globalThis as { __bbPluginRuntime?: unknown }).__bbPluginRuntime;
});

function setPluginRuntimeLocale(locale: string): void {
  (
    globalThis as {
      __bbPluginRuntime?: {
        pluginSdkApp?: {
          experimental_getLocale?: () => string;
          experimental_useLocale?: () => string;
        };
      };
    }
  ).__bbPluginRuntime = {
    pluginSdkApp: {
      experimental_getLocale: () => locale,
      experimental_useLocale: () => locale,
    },
  };
}

describe("plugin-registry document-locale flavor", () => {
  it("accepts open BCP-47 locale tags and passes them through from plugin runtime", () => {
    expect(isSharedUiLocale("en")).toBe(true);
    expect(isSharedUiLocale("zh-CN")).toBe(true);
    expect(isSharedUiLocale("zh-TW")).toBe(true);
    expect(isSharedUiLocale("ja")).toBe(true);
    expect(isSharedUiLocale("ja-JP")).toBe(true);
    expect(isSharedUiLocale("zh-HK")).toBe(true);
    expect(isSharedUiLocale("zh-Hans-HK")).toBe(true);
    expect(isSharedUiLocale("zh-Hant-SG")).toBe(true);
    expect(isSharedUiLocale("zh-Hans-u-ca-gregory")).toBe(true);
    expect(isSharedUiLocale("zh-x-tw")).toBe(true);
    expect(isSharedUiLocale("zh_FR")).toBe(false);
    expect(isSharedUiLocale("")).toBe(false);

    setPluginRuntimeLocale("ja");
    expect(getDocumentLocale()).toBe("ja");

    setPluginRuntimeLocale("ja-JP");
    expect(getDocumentLocale()).toBe("ja-JP");

    setPluginRuntimeLocale("zh-HK");
    expect(getDocumentLocale()).toBe("zh-HK");

    setPluginRuntimeLocale("zh_TW");
    expect(getDocumentLocale()).toBe("zh-TW");
  });

  it("resolves browser fallback locales consistently", () => {
    expect(resolveBrowserFallbackLocale(["zh-Hans-HK"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-Hant-SG"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-HK"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-x-tw"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["fr-FR", "zh-TW"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["fr-FR"])).toBe("en");
  });

  it("resolves BCP-47 fallback chains in pickLocaleValue", () => {
    const labels = {
      en: "Cancel",
      "zh-CN": "取消（简体）",
      "zh-TW": "取消（繁體）",
      ja: "キャンセル",
    };

    expect(pickLocaleValue("ja-JP", labels)).toBe("キャンセル");
    expect(pickLocaleValue("zh-HK", labels)).toBe("取消（繁體）");
    expect(pickLocaleValue("zh-Hans-HK", labels)).toBe("取消（简体）");
    expect(pickLocaleValue("zh-Hant-SG", labels)).toBe("取消（繁體）");
    expect(pickLocaleValue("fr-FR", labels)).toBe("Cancel");
    expect(pickLocaleValue("ja", { en: "Only English" })).toBe("Only English");
  });

  it("supports 1-arg and 2-arg createSharedTranslator and passes through all catalog locales", () => {
    const legacy = createSharedTranslator({
      en: {
        greeting: "Hello {name}",
        cancel: "Cancel",
      },
      "zh-CN": {
        greeting: "你好 {name}",
      },
      "zh-TW": {
        greeting: "哈囉 {name}",
      },
      ja: {
        greeting: "こんにちは {name}",
      },
    });

    expect(legacy.translate("ja-JP", "greeting", { name: "BB" })).toBe(
      "こんにちは BB",
    );
    expect(legacy.translate("ja-JP", "cancel")).toBe("Cancel");
    expect(legacy.translate("zh-HK", "greeting", { name: "BB" })).toBe(
      "哈囉 BB",
    );
    expect(legacy.translate("zh-Hans-HK", "greeting", { name: "BB" })).toBe(
      "你好 BB",
    );
    expect(legacy.translate("zh-Hant-SG", "greeting", { name: "BB" })).toBe(
      "哈囉 BB",
    );
    expect(legacy.translate("fr-FR", "greeting", { name: "BB" })).toBe(
      "Hello BB",
    );

    const namespaced = createSharedTranslator("shared-ui-demo", {
      en: {
        title: "Title",
        subtitle: "Subtitle",
      },
      ja: {
        title: "タイトル",
      },
    });

    expect(namespaced.translate("ja-JP", "title")).toBe("タイトル");
    expect(namespaced.translate("ja-JP", "subtitle")).toBe("Subtitle");
    expect(namespaced.translate("de-DE", "title")).toBe("Title");
  });
});
