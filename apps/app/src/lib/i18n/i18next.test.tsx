// @vitest-environment jsdom

import { ProviderCliBanner } from "@/components/promptbox/banner/ProviderCliBanner";
import { createDeferredPromise } from "@bb/test-helpers";
import type { AppLocalePreference } from "@bb/domain";
import { createSharedTranslator } from "@bb/shared-ui/lib/document-locale";
import { ThreadUnarchiveButton } from "@bb/shared-ui/thread-unarchive-button";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPreferredLocale } from "@/hooks/useAppLocale";
import {
  getLocalizedBrowseArchetypes,
  getLocalizedPluginCreateTemplates,
  getLocalizedUtilityExamples,
  localizePluginShelfOrCategory,
  PLUGINS_ARCHETYPES_NS,
  PLUGINS_CATEGORIES_NS,
  PLUGINS_UTILITIES_NS,
} from "@/components/plugin/plugins-i18n";
import {
  localizeAppCommandDescription,
  localizeAppCommandGroupLabel,
  localizeAppCommandLabel,
  PALETTE_COMMAND_DESCRIPTIONS_NS,
  PALETTE_COMMAND_LABELS_NS,
  PALETTE_GROUPS_NS,
} from "@/lib/command-palette/palette-i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { threadTimelineTextI18n } from "@/components/thread/timeline/thread-timeline-text-i18n";
import { settleLazyModules } from "@/test/lazy-modules";
import {
  createAppI18n,
  createI18nNamespace,
  useNamespaceI18n,
} from "./create-namespace";
import {
  appI18next,
  getI18nResourceVersion,
  loadCoreLocaleBundle,
  resetCoreLocaleBundleStateForTest,
  subscribeI18nResources,
  syncI18nextLocale,
  translateCoreNamespaceKey,
} from "./i18next";
import {
  clearCoreLocaleBundleLoaderOverridesForTest,
  setCoreLocaleBundleLoaderOverrideForTest,
  type CoreLocaleBundle,
} from "./locale-packs";
import { preloadInitialRouteLocale } from "./preload-locale";

const hadInlineZhCnAtBoot = {
  paletteGroups: appI18next.hasResourceBundle("zh-CN", PALETTE_GROUPS_NS),
  pluginsCategories: appI18next.hasResourceBundle(
    "zh-CN",
    PLUGINS_CATEGORIES_NS,
  ),
  relativeTime: appI18next.hasResourceBundle("zh-CN", "relative-time"),
};

describe("i18next async locale chunk failure and recovery", () => {
  afterEach(async () => {
    cleanup();
    clearCoreLocaleBundleLoaderOverridesForTest();
    resetCoreLocaleBundleStateForTest();
    appI18next.removeResourceBundle("zh-CN", "retry-recovery-test");
    appI18next.removeResourceBundle("zh-TW", "retry-recovery-test");
    setPreferredLocale("en");
    syncI18nextLocale("en");
    await appI18next.changeLanguage("en");
  });

  it("falls back cleanly to English when the first locale chunk fetch rejects and recovers on retry", async () => {
    let attempts = 0;
    const zhCnLoader = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Simulated chunk network failure");
      }
      return {
        default: {
          heading: "恢复成功",
          subtitle: "异步语言包已重新加载",
        },
      };
    });

    const testNamespace = createI18nNamespace(
      "retry-recovery-test",
      {
        heading: "Recovered heading",
        subtitle: "Async bundle reloaded",
      },
      {
        "zh-CN": zhCnLoader,
        "zh-TW": async () => ({
          default: {
            heading: "復原成功",
            subtitle: "非同步語言包已重新載入",
          },
        }),
      },
    );

    function Probe() {
      const { t } = useNamespaceI18n(testNamespace);
      return (
        <div>
          <span data-testid="heading">{t("heading")}</span>
          <span data-testid="subtitle">{t("subtitle")}</span>
        </div>
      );
    }

    await act(async () => {
      setPreferredLocale("zh-CN");
    });

    render(<Probe />);

    await vi.waitFor(() => {
      expect(zhCnLoader).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(appI18next.hasResourceBundle("zh-CN", "retry-recovery-test")).toBe(
      false,
    );
    expect(screen.getByTestId("heading").textContent).toBe("Recovered heading");
    expect(screen.getByTestId("subtitle").textContent).toBe(
      "Async bundle reloaded",
    );

    await act(async () => {
      await testNamespace.loadLocale("zh-CN");
    });

    expect(zhCnLoader).toHaveBeenCalledTimes(2);
    expect(appI18next.hasResourceBundle("zh-CN", "retry-recovery-test")).toBe(
      true,
    );
    expect(screen.getByTestId("heading").textContent).toBe("恢复成功");
    expect(screen.getByTestId("subtitle").textContent).toBe(
      "异步语言包已重新加载",
    );
  });

  it("lazily loads and re-renders a mounted namespace when switching from en to zh-CN", async () => {
    const zhCnLoader = vi.fn(async () => ({
      default: {
        title: "连接编程 Agent",
      },
    }));

    const dynamicNs = createI18nNamespace(
      "dynamic-switch-test",
      {
        title: "Connect a coding agent",
      },
      {
        "zh-CN": zhCnLoader,
        "zh-TW": async () => ({ default: { title: "連接程式設計 Agent" } }),
      },
    );

    function SwitchProbe() {
      const { t } = useNamespaceI18n(dynamicNs);
      return <h1 data-testid="title">{t("title")}</h1>;
    }

    try {
      setPreferredLocale("en");
      render(<SwitchProbe />);
      expect(screen.getByTestId("title").textContent).toBe(
        "Connect a coding agent",
      );
      expect(zhCnLoader).not.toHaveBeenCalled();

      await act(async () => {
        setPreferredLocale("zh-CN");
      });

      await vi.waitFor(() => {
        expect(screen.getByTestId("title").textContent).toBe("连接编程 Agent");
      });
      expect(zhCnLoader).toHaveBeenCalledTimes(1);
    } finally {
      appI18next.removeResourceBundle("zh-CN", "dynamic-switch-test");
      appI18next.removeResourceBundle("zh-TW", "dynamic-switch-test");
    }
  });
});

describe("core locale bundle loading, batching, race protection, and fallback", () => {
  const registeredTestNamespaces: Array<{ locale: string; ns: string }> = [];

  afterEach(async () => {
    cleanup();
    clearCoreLocaleBundleLoaderOverridesForTest();
    resetCoreLocaleBundleStateForTest();
    for (const { locale, ns } of registeredTestNamespaces.splice(0)) {
      appI18next.removeResourceBundle(locale, ns);
    }
    setPreferredLocale("en");
    syncI18nextLocale("en");
    await appI18next.changeLanguage("en");
  });

  it("automatically re-renders an already-mounted createAppI18n component when a late core bundle arrives without toggling locale", async () => {
    const deferred = createDeferredPromise<{
      readonly default: CoreLocaleBundle;
    }>();
    const jaLoader = vi.fn(() => deferred.promise);
    setCoreLocaleBundleLoaderOverrideForTest("ja", jaLoader);

    const lateNs = createAppI18n("core-late-arrival-test", {
      en: {
        "panel.title": "Settings",
        fallbackOnly: "Always English",
      },
    });
    registeredTestNamespaces.push({
      locale: "ja",
      ns: "core-late-arrival-test",
    });

    function Probe() {
      const { t } = lateNs.useTranslate();
      return (
        <div>
          <span data-testid="title">{t("panel.title")}</span>
          <span data-testid="fallback">{t("fallbackOnly")}</span>
        </div>
      );
    }

    const resourceListener = vi.fn();
    const unsubscribe = subscribeI18nResources(resourceListener);
    const versionBefore = getI18nResourceVersion();

    try {
      render(<Probe />);
      expect(screen.getByTestId("title").textContent).toBe("Settings");
      expect(screen.getByTestId("fallback").textContent).toBe("Always English");

      act(() => {
        syncI18nextLocale("ja");
      });

      expect(jaLoader).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("title").textContent).toBe("Settings");

      await act(async () => {
        deferred.resolve({
          default: {
            "core-late-arrival-test": {
              "panel.title": "設定",
            },
          },
        });
        await deferred.promise;
      });

      expect(screen.getByTestId("title").textContent).toBe("設定");
      expect(screen.getByTestId("fallback").textContent).toBe("Always English");
      expect(resourceListener).toHaveBeenCalledTimes(1);
      expect(getI18nResourceVersion()).toBe(versionBefore + 1);
    } finally {
      unsubscribe();
    }
  });

  it("batches multi-namespace core bundle registration into a single re-render and resource notification", async () => {
    const deferred = createDeferredPromise<{
      readonly default: CoreLocaleBundle;
    }>();
    setCoreLocaleBundleLoaderOverrideForTest("ja", () => deferred.promise);

    const batchNs = createAppI18n("core-batch-test-0", {
      en: { label: "Initial" },
    });

    const bundle: Record<string, Record<string, string>> = {};
    for (let i = 0; i < 20; i += 1) {
      const ns = `core-batch-test-${i}`;
      bundle[ns] = { label: `翻訳 ${i}` };
      registeredTestNamespaces.push({ locale: "ja", ns });
    }

    let renderCount = 0;
    function BatchProbe() {
      renderCount += 1;
      const { t } = batchNs.useTranslate();
      return <span data-testid="label">{t("label")}</span>;
    }

    const resourceListener = vi.fn();
    const unsubscribe = subscribeI18nResources(resourceListener);

    try {
      act(() => {
        syncI18nextLocale("ja");
      });
      render(<BatchProbe />);
      expect(screen.getByTestId("label").textContent).toBe("Initial");
      const rendersBeforeResolve = renderCount;
      const versionBeforeResolve = getI18nResourceVersion();

      await act(async () => {
        deferred.resolve({ default: bundle });
        await deferred.promise;
      });

      expect(screen.getByTestId("label").textContent).toBe("翻訳 0");
      expect(renderCount - rendersBeforeResolve).toBe(1);
      expect(resourceListener).toHaveBeenCalledTimes(1);
      expect(getI18nResourceVersion() - versionBeforeResolve).toBe(1);
    } finally {
      unsubscribe();
    }
  });

  it("prevents a late-arriving ja bundle from overwriting en after rapid ja -> en switching", async () => {
    const jaDeferred = createDeferredPromise<{
      readonly default: CoreLocaleBundle;
    }>();
    setCoreLocaleBundleLoaderOverrideForTest("ja", () => jaDeferred.promise);

    const raceNs = createAppI18n("core-race-test", {
      en: { greeting: "Hello" },
    });
    registeredTestNamespaces.push({ locale: "ja", ns: "core-race-test" });

    function RaceProbe() {
      const { locale, t } = raceNs.useTranslate();
      return (
        <div>
          <span data-testid="locale">{locale}</span>
          <span data-testid="greeting">{t("greeting")}</span>
        </div>
      );
    }

    render(<RaceProbe />);
    expect(screen.getByTestId("greeting").textContent).toBe("Hello");

    act(() => {
      syncI18nextLocale("ja");
      syncI18nextLocale("en");
    });

    expect(screen.getByTestId("locale").textContent).toBe("en");
    expect(screen.getByTestId("greeting").textContent).toBe("Hello");

    await act(async () => {
      jaDeferred.resolve({
        default: {
          "core-race-test": { greeting: "こんにちは" },
        },
      });
      await jaDeferred.promise;
    });

    expect(appI18next.language).toBe("en");
    expect(screen.getByTestId("locale").textContent).toBe("en");
    expect(screen.getByTestId("greeting").textContent).toBe("Hello");
  });

  it("falls back to English when core bundle fetch fails and recovers on retry", async () => {
    let attempts = 0;
    const jaLoader = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Simulated core bundle network error");
      }
      return {
        default: {
          "core-retry-test": { status: "接続済み" },
        },
      };
    });
    setCoreLocaleBundleLoaderOverrideForTest("ja", jaLoader);

    const retryNs = createAppI18n("core-retry-test", {
      en: { status: "Connected" },
    });
    registeredTestNamespaces.push({ locale: "ja", ns: "core-retry-test" });

    function RetryProbe() {
      const { t } = retryNs.useTranslate();
      return <span data-testid="status">{t("status")}</span>;
    }

    render(<RetryProbe />);

    await act(async () => {
      syncI18nextLocale("ja");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(jaLoader).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("status").textContent).toBe("Connected");

    await act(async () => {
      await loadCoreLocaleBundle("ja");
    });

    expect(jaLoader).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("status").textContent).toBe("接続済み");
  });

  it("performs zero async locale fetches for English startup and preload", async () => {
    const enLoader = vi.fn(async () => ({ default: {} }));
    const zhCnLoader = vi.fn(async () => ({ default: {} }));
    setCoreLocaleBundleLoaderOverrideForTest("en", enLoader);
    setCoreLocaleBundleLoaderOverrideForTest("zh-CN", zhCnLoader);

    syncI18nextLocale("en");
    preloadInitialRouteLocale("en");
    await loadCoreLocaleBundle("en");

    expect(enLoader).not.toHaveBeenCalled();
    expect(zhCnLoader).not.toHaveBeenCalled();
  });

  it("resolves BCP-47 fallback chains and preserves flat dot-keys and placeholders via translateCoreNamespaceKey", async () => {
    setCoreLocaleBundleLoaderOverrideForTest("ja", async () => ({
      default: {
        "core-bcp47-test": {
          "nested.key": "{count} 件の結果",
        },
      },
    }));
    registeredTestNamespaces.push({ locale: "ja", ns: "core-bcp47-test" });

    const bcpNs = createAppI18n("core-bcp47-test", {
      en: {
        "nested.key": "{count} results",
        untranslated: "English fallback",
      },
    });

    await loadCoreLocaleBundle("ja-JP");

    expect(bcpNs.translate("ja-JP", "nested.key", { count: 3 })).toBe(
      "3 件の結果",
    );
    expect(bcpNs.translate("ja-JP", "untranslated")).toBe("English fallback");
    expect(bcpNs.translate("fr-FR", "nested.key", { count: 3 })).toBe(
      "3 results",
    );
    expect(
      translateCoreNamespaceKey("core-bcp47-test", "ja-JP", "nested.key"),
    ).toBe("{count} 件の結果");
    expect(
      translateCoreNamespaceKey("core-bcp47-test", "fr-FR", "nested.key"),
    ).toBe("{count} results");
  });

  it("loads relative-time, palette-i18n, and plugins-i18n from externalized core bundles and falls back to English for missing keys or new locales", async () => {
    const now = Date.UTC(2026, 5, 1, 12, 0, 0);

    expect(hadInlineZhCnAtBoot).toEqual({
      paletteGroups: false,
      pluginsCategories: false,
      relativeTime: false,
    });

    await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
    await settleLazyModules(loadCoreLocaleBundle("zh-TW"));

    expect(
      formatRelativeTime({ timestamp: now - 5_000, now, locale: "zh-CN" }),
    ).toBe("刚刚");
    expect(
      formatRelativeTime({ timestamp: now - 5_000, now, locale: "zh-TW" }),
    ).toBe("剛剛");
    expect(
      formatRelativeTime({ timestamp: now - 5_000, now, locale: "ja" }),
    ).toBe("just now");
    expect(
      formatRelativeTime({ timestamp: now - 5 * 60_000, now, locale: "ja" }),
    ).toContain("5");

    expect(localizeAppCommandGroupLabel("Threads", "zh-CN")).toBe("会话");
    expect(localizeAppCommandGroupLabel("Threads", "zh-TW")).toBe("對話");
    expect(localizeAppCommandGroupLabel("Threads", "ja")).toBe("Threads");
    expect(threadTimelineTextI18n.translate("zh-CN", "turn.workedFor")).toBe(
      "工作了",
    );
    expect(threadTimelineTextI18n.translate("zh-TW", "turn.workedFor")).toBe(
      "工作了",
    );
    expect(threadTimelineTextI18n.translate("ja", "turn.workedFor")).toBe(
      "Worked for",
    );
    expect(localizeAppCommandLabel("thread.new", "New thread", "zh-CN")).toBe(
      "新建会话",
    );
    expect(localizeAppCommandLabel("thread.new", "New thread", "zh-TW")).toBe(
      "新增對話",
    );
    expect(localizeAppCommandLabel("thread.new", "New thread", "ja")).toBe(
      "New thread",
    );
    expect(
      localizeAppCommandDescription(
        "thread.new",
        "Start a new thread in the current project.",
        "zh-CN",
      ),
    ).toBe("在当前项目中开始一个新会话。");
    expect(
      localizeAppCommandDescription(
        "thread.new",
        "Start a new thread in the current project.",
        "ja",
      ),
    ).toBe("Start a new thread in the current project.");

    expect(
      localizePluginShelfOrCategory(
        "category:bb-official",
        "aina Official",
        undefined,
        "zh-CN",
      ),
    ).toEqual({ label: "aina 官方", description: undefined });
    expect(
      localizePluginShelfOrCategory(
        "category:themes-and-appearance",
        "Themes & appearance",
        "Original description",
        "zh-TW",
      ),
    ).toEqual({
      label: "主題與外觀",
      description: "個人化自訂 aina 的視覺主題與介面體驗。",
    });
    expect(
      localizePluginShelfOrCategory(
        "category:themes-and-appearance",
        "Themes & appearance",
        "Original description",
        "ja",
      ),
    ).toEqual({
      label: "Themes & appearance",
      description: "Original description",
    });

    const zhCnArchetypes = getLocalizedBrowseArchetypes("zh-CN");
    const kanban = zhCnArchetypes.find((item) => item.id === "kanban-board");
    expect(kanban?.title).toBe("看板面板");
    expect(kanban?.hook).toBe("智能体在推进任务时自动在看板列之间流转卡片。");

    const zhTwUtilities = getLocalizedUtilityExamples("zh-TW");
    const panelUtility = zhTwUtilities.find((item) => item.id === "panel");
    expect(panelUtility?.label).toBe("側欄面板");
    expect(
      panelUtility && "displayBrief" in panelUtility
        ? panelUtility.displayBrief
        : undefined,
    ).toBe("新增導覽面板，列出常用提示詞並點擊一鍵插入輸入框");

    const zhCnTemplates = getLocalizedPluginCreateTemplates("zh-CN");
    expect(zhCnTemplates.groups[0]?.label).toBe("示例模板");
    expect(zhCnTemplates.groups[1]?.label).toBe("插件能力");

    setCoreLocaleBundleLoaderOverrideForTest("ja", async () => ({
      default: {
        "relative-time": { justNow: "たった今" },
        [PALETTE_COMMAND_LABELS_NS]: { "thread.new": "新しいスレッド" },
        [PALETTE_COMMAND_DESCRIPTIONS_NS]: {
          "thread.new": "現在のプロジェクトで新しいスレッドを開始します。",
        },
        [PLUGINS_CATEGORIES_NS]: { "bb-official.label": "BB 公式" },
        [PLUGINS_ARCHETYPES_NS]: { "kanban-board.title": "かんばんボード" },
        [PLUGINS_UTILITIES_NS]: { "panel.label": "サイドパネル" },
      },
    }));
    registeredTestNamespaces.push(
      { locale: "ja", ns: "relative-time" },
      { locale: "ja", ns: PALETTE_COMMAND_LABELS_NS },
      { locale: "ja", ns: PALETTE_COMMAND_DESCRIPTIONS_NS },
      { locale: "ja", ns: PLUGINS_CATEGORIES_NS },
      { locale: "ja", ns: PLUGINS_ARCHETYPES_NS },
      { locale: "ja", ns: PLUGINS_UTILITIES_NS },
    );

    await loadCoreLocaleBundle("ja");

    expect(
      formatRelativeTime({ timestamp: now - 5_000, now, locale: "ja" }),
    ).toBe("たった今");
    expect(localizeAppCommandLabel("thread.new", "New thread", "ja")).toBe(
      "新しいスレッド",
    );
    expect(
      localizePluginShelfOrCategory(
        "category:bb-official",
        "aina Official",
        undefined,
        "ja",
      ),
    ).toEqual({ label: "BB 公式", description: undefined });
    expect(
      getLocalizedBrowseArchetypes("ja").find(
        (item) => item.id === "kanban-board",
      )?.title,
    ).toBe("かんばんボード");
    expect(
      getLocalizedUtilityExamples("ja").find((item) => item.id === "panel")
        ?.label,
    ).toBe("サイドパネル");
  });

  it("re-renders already-mounted Core and shared-ui components together when a pending locale bundle resolves without toggling locale or forcing a parent re-render", async () => {
    const deferred = createDeferredPromise<{
      readonly default: CoreLocaleBundle;
    }>();
    const jaLoader = vi.fn(() => deferred.promise);
    setCoreLocaleBundleLoaderOverrideForTest("ja", jaLoader);

    const coreNs = createAppI18n("core-shared-ui-sync-test", {
      en: {
        heading: "Archived threads",
        fallbackCopy: "Keep English fallback",
      },
    });
    registeredTestNamespaces.push(
      { locale: "ja", ns: "core-shared-ui-sync-test" },
      { locale: "ja", ns: "shared-ui-thread-unarchive-button" },
    );

    let parentRenders = 0;

    function CoreProbe() {
      const { t } = coreNs.useTranslate();
      return (
        <div>
          <span data-testid="core-heading">{t("heading")}</span>
          <span data-testid="core-fallback">{t("fallbackCopy")}</span>
        </div>
      );
    }

    function StaticParent() {
      parentRenders += 1;
      return (
        <div>
          <CoreProbe />
          <ThreadUnarchiveButton variant="secondary" onUnarchive={() => {}} />
        </div>
      );
    }

    render(<StaticParent />);
    expect(screen.getByTestId("core-heading").textContent).toBe(
      "Archived threads",
    );
    expect(screen.getByTestId("core-fallback").textContent).toBe(
      "Keep English fallback",
    );
    expect(
      screen.getByRole("button", { name: "Unarchive thread" }).textContent,
    ).toBe("Unarchive");

    act(() => {
      setPreferredLocale("ja" as AppLocalePreference);
    });

    expect(jaLoader).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("core-heading").textContent).toBe(
      "Archived threads",
    );
    expect(
      screen.getByRole("button", { name: "Unarchive thread" }).textContent,
    ).toBe("Unarchive");
    const parentRendersBeforeResolve = parentRenders;

    await act(async () => {
      deferred.resolve({
        default: {
          "core-shared-ui-sync-test": {
            heading: "アーカイブ済みスレッド",
          },
          "shared-ui-thread-unarchive-button": {
            ariaLabel: "スレッドのアーカイブを解除",
            unarchive: "アーカイブ解除",
          },
        },
      });
      await deferred.promise;
    });

    expect(parentRenders).toBe(parentRendersBeforeResolve);
    expect(screen.getByTestId("core-heading").textContent).toBe(
      "アーカイブ済みスレッド",
    );
    expect(screen.getByTestId("core-fallback").textContent).toBe(
      "Keep English fallback",
    );
    expect(
      screen.getByRole("button", { name: "スレッドのアーカイブを解除" })
        .textContent,
    ).toBe("アーカイブ解除");
  });

  it("uses exact per-candidate host lookup so inline ja-JP wins over host ja/en while host ja wins over inline en", () => {
    const ns = "shared-ui-host-precedence-test";
    const enOnlyHostNs = "shared-ui-host-en-only-test";
    appI18next.addResourceBundle(
      "ja",
      ns,
      {
        specific: "JA host",
        general: "JA host general",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "en",
      ns,
      {
        specific: "EN host",
        general: "EN host general",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "en",
      enOnlyHostNs,
      { label: "EN host" },
      true,
      true,
    );
    registeredTestNamespaces.push(
      { locale: "ja", ns },
      { locale: "en", ns },
      { locale: "en", ns: enOnlyHostNs },
    );

    const translator = createSharedTranslator(ns, {
      en: {
        specific: "EN inline",
        general: "EN inline general",
      },
      "ja-JP": {
        specific: "JA-JP inline",
      },
    });

    expect(translator.translate("ja-JP", "specific")).toBe("JA-JP inline");
    expect(translator.translate("ja-JP", "general")).toBe("JA host general");

    const enOnlyTranslator = createSharedTranslator(enOnlyHostNs, {
      en: { label: "EN inline" },
      ja: { label: "JA inline" },
    });
    expect(enOnlyTranslator.translate("ja-JP", "label")).toBe("JA inline");
  });

  it("converges appI18next.language to en when syncI18nextLocale('en') fires while changeLanguage('ja') is still pending", async () => {
    await appI18next.changeLanguage("en");
    expect(appI18next.language).toBe("en");

    const jaDeferred = createDeferredPromise<void>();
    const originalChangeLanguage = appI18next.changeLanguage.bind(appI18next);
    const spy = vi
      .spyOn(appI18next, "changeLanguage")
      .mockImplementation((lng, callback) => {
        if (lng === "ja") {
          return jaDeferred.promise.then(() =>
            originalChangeLanguage(lng, callback),
          );
        }
        return originalChangeLanguage(lng, callback);
      });

    try {
      syncI18nextLocale("ja");
      expect(appI18next.language).toBe("en");

      syncI18nextLocale("en");

      jaDeferred.resolve();
      await vi.waitFor(() => {
        expect(appI18next.language).toBe("en");
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(appI18next.language).toBe("en");
    } finally {
      spy.mockRestore();
    }
  });

  it("throws on cross-kind runtime namespace collisions between createI18nNamespace and createAppI18n", () => {
    createI18nNamespace("cross-kind-collision-route-first", {
      title: "Route title",
    });
    expect(() =>
      createAppI18n("cross-kind-collision-route-first", {
        en: { title: "App title" },
      }),
    ).toThrow(/cross-kind-collision-route-first/);

    createAppI18n("cross-kind-collision-app-first", {
      en: { title: "App title" },
    });
    expect(() =>
      createI18nNamespace("cross-kind-collision-app-first", {
        title: "Route title",
      }),
    ).toThrow(/cross-kind-collision-app-first/);
  });
});

it("updates the mounted provider requirement when the app language changes", async () => {
  setPreferredLocale("en");
  await settleLazyModules(loadCoreLocaleBundle("zh-CN"));
  await settleLazyModules(loadCoreLocaleBundle("zh-TW"));
  const view = render(
    <ProviderCliBanner
      displayName="Codex"
      installed={false}
      currentVersion={null}
      minimumSupportedVersion={null}
      canRunAction={false}
      actionRunning={false}
      onAction={vi.fn()}
    />,
  );
  try {
    const banner = screen.getByRole("alert");
    expect(banner.textContent).toContain(
      "Install Codex before starting a thread.",
    );
    await act(async () => {
      setPreferredLocale("zh-CN");
    });
    expect(banner.textContent).toContain("请先安装 Codex，再开始会话。");
    await act(async () => {
      setPreferredLocale("zh-TW");
    });
    expect(banner.textContent).toContain("請先安裝 Codex，再開始對話。");
  } finally {
    view.unmount();
    setPreferredLocale("en");
  }
});
