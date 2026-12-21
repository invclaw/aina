// @vitest-environment jsdom

import { createElement } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSharedTranslator,
  getDocumentLocale,
  isSharedUiLocale,
  pickLocaleValue,
  registerSharedLocaleSource,
  resolveBrowserFallbackLocale,
  setDocumentLocale,
  subscribeDocumentLocale,
  type SharedUiLocale,
} from "./document-locale";
import {
  formatScheduleTime,
  formatScheduleTimeZone,
  listSchedulePresets,
} from "./schedule-time";
import { SignInPanel } from "../components/ui/sign-in-panel";

afterEach(() => {
  cleanup();
  registerSharedLocaleSource(null);
  delete (globalThis as { __bbPluginRuntime?: unknown }).__bbPluginRuntime;
  delete document.documentElement.dataset.bbLocale;
  document.documentElement.lang = "en";
});

describe("resolveBrowserFallbackLocale", () => {
  it("resolves Simplified and Traditional Chinese BCP-47 variants consistently", () => {
    expect(resolveBrowserFallbackLocale(["zh-CN"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-SG"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-MY"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-Hans-CN"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-Hans-HK"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-Hans-TW"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-x-tw"])).toBe("zh-CN");
    expect(resolveBrowserFallbackLocale(["zh-TW"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-HK"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-MO"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-Hant"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-Hant-MO"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-Hant-SG"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-cmn-Hant-TW"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["zh-yue-HK"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["fr-FR", "zh-TW"])).toBe("zh-TW");
    expect(resolveBrowserFallbackLocale(["fr-FR"])).toBe("en");
  });
});

describe("document locale validation and host isolation", () => {
  it("validates dataset.bbLocale against BCP-47 tags and ignores malformed tags", () => {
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
    expect(isSharedUiLocale("123")).toBe(false);
    expect(isSharedUiLocale("en-")).toBe(false);
    expect(isSharedUiLocale(null)).toBe(false);

    document.documentElement.lang = "zh-TW";
    document.documentElement.dataset.bbLocale = "zh_FR";
    expect(getDocumentLocale()).toBe("zh-TW");

    document.documentElement.lang = "zh_FR";
    expect(getDocumentLocale()).toBe("en");

    const now = new Date(2026, 7, 25, 12, 0, 0, 0).getTime();
    const target = now + 60 * 60 * 1000;
    expect(() => formatScheduleTime(target, now)).not.toThrow();
    expect(() => formatScheduleTimeZone(target)).not.toThrow();
  });

  it("writes only dataset.bbLocale without overwriting the host html lang attribute", () => {
    document.documentElement.lang = "ja";
    setDocumentLocale("zh-CN");
    expect(document.documentElement.dataset.bbLocale).toBe("zh-CN");
    expect(document.documentElement.lang).toBe("ja");
    expect(getDocumentLocale()).toBe("zh-CN");

    setDocumentLocale("zh_FR" as SharedUiLocale);
    expect(document.documentElement.dataset.bbLocale).toBe("zh-CN");

    setDocumentLocale("ja");
    expect(document.documentElement.dataset.bbLocale).toBe("ja");
    expect(getDocumentLocale()).toBe("ja");
  });

  it("localizes schedule presets and relative date confirmation in zh-CN and zh-TW", () => {
    const now = new Date(2026, 7, 25, 12, 0, 0, 0).getTime();
    const oneHourLater = now + 60 * 60 * 1000;

    setDocumentLocale("zh-CN");
    expect(listSchedulePresets(now)[0]?.label).toBe("5 分钟后");
    expect(formatScheduleTime(oneHourLater, now)).toMatch(/^今天 /);

    setDocumentLocale("zh-TW");
    expect(listSchedulePresets(now)[0]?.label).toBe("5 分鐘後");
    expect(formatScheduleTime(oneHourLater, now)).toMatch(/^今天 /);
  });

  it("prefers registered locale source and plugin runtime over document dataset", () => {
    document.documentElement.dataset.bbLocale = "en";
    (
      globalThis as {
        __bbPluginRuntime?: {
          pluginSdkApp?: { experimental_getLocale?: () => string };
        };
      }
    ).__bbPluginRuntime = {
      pluginSdkApp: {
        experimental_getLocale: () => "zh-TW",
      },
    };
    expect(getDocumentLocale()).toBe("zh-TW");

    let current = "zh-CN";
    const listeners = new Set<() => void>();
    registerSharedLocaleSource({
      getLocale: () => current,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    });
    expect(getDocumentLocale()).toBe("zh-CN");

    let notifications = 0;
    const unsubscribe = subscribeDocumentLocale(() => {
      notifications += 1;
    });
    current = "en";
    listeners.forEach((listener) => listener());
    expect(notifications).toBe(1);
    expect(getDocumentLocale()).toBe("en");
    current = "ja-JP";
    listeners.forEach((listener) => listener());
    expect(notifications).toBe(2);
    expect(getDocumentLocale()).toBe("ja-JP");
    unsubscribe();
  });
});

describe("BCP-47 fallback chains for pickLocaleValue and createSharedTranslator", () => {
  it("resolves BCP-47 fallback chains in pickLocaleValue including explicit script subtags", () => {
    const labels = {
      en: "Cancel",
      "zh-CN": "取消（简体）",
      "zh-TW": "取消（繁體）",
      ja: "キャンセル",
    };

    expect(pickLocaleValue("ja-JP", labels)).toBe("キャンセル");
    expect(pickLocaleValue("ja", labels)).toBe("キャンセル");
    expect(pickLocaleValue("zh-HK", labels)).toBe("取消（繁體）");
    expect(pickLocaleValue("zh-MO", labels)).toBe("取消（繁體）");
    expect(pickLocaleValue("zh-Hans-HK", labels)).toBe("取消（简体）");
    expect(pickLocaleValue("zh-Hant-SG", labels)).toBe("取消（繁體）");
    expect(pickLocaleValue("fr-FR", labels)).toBe("Cancel");
    expect(pickLocaleValue("ja", { en: "Only English" })).toBe("Only English");
    expect(pickLocaleValue("ja-JP", { en: 1, ja: 0 })).toBe(0);
  });

  it("supports 1-arg and 2-arg createSharedTranslator with partial catalogs and BCP-47 fallbacks", () => {
    const legacyTranslator = createSharedTranslator({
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

    expect(
      legacyTranslator.translate("ja-JP", "greeting", { name: "BB" }),
    ).toBe("こんにちは BB");
    expect(legacyTranslator.translate("ja-JP", "cancel")).toBe("Cancel");
    expect(
      legacyTranslator.translate("zh-HK", "greeting", { name: "BB" }),
    ).toBe("哈囉 BB");
    expect(
      legacyTranslator.translate("zh-Hans-HK", "greeting", { name: "BB" }),
    ).toBe("你好 BB");
    expect(
      legacyTranslator.translate("zh-Hant-SG", "greeting", { name: "BB" }),
    ).toBe("哈囉 BB");
    expect(
      legacyTranslator.translate("fr-FR", "greeting", { name: "BB" }),
    ).toBe("Hello BB");

    const namespacedTranslator = createSharedTranslator("shared-ui-demo", {
      en: {
        title: "Title",
        subtitle: "Subtitle",
      },
      ja: {
        title: "タイトル",
      },
    });

    expect(namespacedTranslator.translate("ja-JP", "title")).toBe("タイトル");
    expect(namespacedTranslator.translate("ja-JP", "subtitle")).toBe(
      "Subtitle",
    );
    expect(namespacedTranslator.translate("de-DE", "title")).toBe("Title");
  });
});

describe("host async resource bundles and mounted component re-renders", () => {
  it("re-renders an already-mounted component when host translations arrive for the unchanged locale", () => {
    const translator = createSharedTranslator("shared-ui-async-demo", {
      en: {
        greeting: "Hello {name}",
        fallbackOnly: "English fallback",
      },
    });

    const bundles = new Map<string, Record<string, string>>();
    const resourceListeners = new Set<() => void>();
    let resourceVersion = 0;

    registerSharedLocaleSource({
      getLocale: () => "ja",
      subscribe: () => () => {},
      translate: (ns, locale, key) => bundles.get(`${locale}:${ns}`)?.[key],
      subscribeResources: (listener) => {
        resourceListeners.add(listener);
        return () => {
          resourceListeners.delete(listener);
        };
      },
      getResourceVersion: () => resourceVersion,
    });

    let parentRenders = 0;
    function Child() {
      const { locale, t } = translator.useTranslate();
      return createElement(
        "div",
        { "data-testid": "async-copy", "data-locale": locale },
        `${t("greeting", { name: "Ada" })} | ${t("fallbackOnly")}`,
      );
    }

    function Parent() {
      parentRenders += 1;
      return createElement(Child);
    }

    render(createElement(Parent));
    expect(screen.getByTestId("async-copy").textContent).toBe(
      "Hello Ada | English fallback",
    );
    expect(screen.getByTestId("async-copy").getAttribute("data-locale")).toBe(
      "ja",
    );
    expect(parentRenders).toBe(1);

    act(() => {
      bundles.set("ja:shared-ui-async-demo", {
        greeting: "こんにちは {name}",
      });
      resourceVersion += 1;
      resourceListeners.forEach((listener) => listener());
    });

    expect(screen.getByTestId("async-copy").textContent).toBe(
      "こんにちは Ada | English fallback",
    );
    expect(parentRenders).toBe(1);
  });

  it("resolves host translations through BCP-47 fallback (ja-JP -> ja) and never calls host translate when ns is omitted", () => {
    const hostTranslate = vi.fn(
      (ns: string, locale: string, key: string): string | undefined => {
        if (ns === "shared-ui-regional" && locale === "ja" && key === "label") {
          return "ラベル";
        }
        return undefined;
      },
    );

    registerSharedLocaleSource({
      getLocale: () => "ja-JP",
      subscribe: () => () => {},
      translate: hostTranslate,
    });

    const namespaced = createSharedTranslator("shared-ui-regional", {
      en: { label: "Label" },
    });
    expect(namespaced.translate("ja-JP", "label")).toBe("ラベル");

    hostTranslate.mockClear();
    const unnamespaced = createSharedTranslator({
      en: { label: "Label" },
    });
    expect(unnamespaced.translate("ja-JP", "label")).toBe("Label");
    expect(hostTranslate).not.toHaveBeenCalled();
  });

  it("lets inline ja-JP win over host ja and host en, while host ja wins over inline en", () => {
    const hostBundles: Readonly<
      Record<string, Readonly<Record<string, string>>>
    > = {
      ja: {
        specific: "JA host",
        general: "JA host general",
      },
      en: {
        specific: "EN host",
        general: "EN host general",
        fallbackOnly: "EN host fallback",
      },
    };
    const hostCalls: string[] = [];
    registerSharedLocaleSource({
      getLocale: () => "ja-JP",
      subscribe: () => () => {},
      translate: (ns, locale, key) => {
        hostCalls.push(`${ns}:${locale}:${key}`);
        return ns === "shared-ui-precedence"
          ? hostBundles[locale]?.[key]
          : undefined;
      },
    });

    const translator = createSharedTranslator("shared-ui-precedence", {
      en: {
        specific: "EN inline",
        general: "EN inline general",
        fallbackOnly: "EN inline fallback",
      },
      "ja-JP": {
        specific: "JA-JP inline",
      },
    });

    expect(translator.translate("ja-JP", "specific")).toBe("JA-JP inline");
    expect(hostCalls).toEqual(["shared-ui-precedence:ja-JP:specific"]);

    hostCalls.length = 0;
    expect(translator.translate("ja-JP", "general")).toBe("JA host general");
    expect(hostCalls).toEqual([
      "shared-ui-precedence:ja-JP:general",
      "shared-ui-precedence:ja:general",
    ]);

    expect(translator.translate("ja-JP", "fallbackOnly")).toBe(
      "EN host fallback",
    );
  });

  it("cleans up previous resource subscriptions when switching locale sources", () => {
    const translator = createSharedTranslator("shared-ui-switch-source", {
      en: { label: "Initial" },
    });

    const unsubscribeFirst = vi.fn();
    registerSharedLocaleSource({
      getLocale: () => "ja",
      subscribe: () => () => {},
      translate: () => undefined,
      subscribeResources: () => unsubscribeFirst,
      getResourceVersion: () => 0,
    });

    function View() {
      const { t } = translator.useTranslate();
      return createElement("span", { "data-testid": "label" }, t("label"));
    }

    render(createElement(View));
    expect(screen.getByTestId("label").textContent).toBe("Initial");

    const secondListeners = new Set<() => void>();
    let version = 1;
    let jaLabel: string | undefined = "第一";

    act(() => {
      registerSharedLocaleSource({
        getLocale: () => "ja",
        subscribe: () => () => {},
        translate: (ns, locale, key) =>
          ns === "shared-ui-switch-source" && locale === "ja" && key === "label"
            ? jaLabel
            : undefined,
        subscribeResources: (listener) => {
          secondListeners.add(listener);
          return () => {
            secondListeners.delete(listener);
          };
        },
        getResourceVersion: () => version,
      });
    });

    expect(unsubscribeFirst).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("label").textContent).toBe("第一");

    act(() => {
      jaLabel = "第二";
      version += 1;
      secondListeners.forEach((listener) => listener());
    });

    expect(screen.getByTestId("label").textContent).toBe("第二");
  });

  it("localizes SignInPanel via BCP-47 fallback and re-renders when host translations arrive for shared-ui-sign-in-panel", () => {
    setDocumentLocale("zh-HK");
    const { rerender } = render(
      createElement(SignInPanel, {
        variant: {
          kind: "code",
          code: "ABCD-1234",
          label: "Verification code",
          onCopyCode: () => {},
        },
      }),
    );
    expect(screen.getByRole("button", { name: "複製驗證碼" })).toBeTruthy();

    act(() => {
      setDocumentLocale("zh-Hans-HK");
    });
    expect(screen.getByRole("button", { name: "复制验证码" })).toBeTruthy();

    const bundles = new Map<string, Record<string, string>>();
    const resourceListeners = new Set<() => void>();
    let resourceVersion = 0;

    act(() => {
      registerSharedLocaleSource({
        getLocale: () => "ja",
        subscribe: () => () => {},
        translate: (ns, locale, key) => bundles.get(`${locale}:${ns}`)?.[key],
        subscribeResources: (listener) => {
          resourceListeners.add(listener);
          return () => {
            resourceListeners.delete(listener);
          };
        },
        getResourceVersion: () => resourceVersion,
      });
    });

    rerender(
      createElement(SignInPanel, {
        variant: {
          kind: "paste",
          label: "Authorization code",
          value: "tok_123",
          onChange: () => {},
          onSubmit: () => {},
        },
      }),
    );

    expect(screen.getByPlaceholderText("Paste the code here")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();

    act(() => {
      bundles.set("ja:shared-ui-sign-in-panel", {
        pasteCodePlaceholder: "ここにコードを貼り付け",
        complete: "完了",
        copyCode: "コードをコピー",
      });
      resourceVersion += 1;
      resourceListeners.forEach((listener) => listener());
    });

    expect(screen.getByPlaceholderText("ここにコードを貼り付け")).toBeTruthy();
    expect(screen.getByRole("button", { name: "完了" })).toBeTruthy();
  });
});
