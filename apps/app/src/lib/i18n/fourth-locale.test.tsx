// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDeferredPromise } from "@bb/test-helpers";
import type {
  AppLocalePreference,
  PluginLocaleCatalog,
  Thread,
} from "@bb/domain";
import { createPluginCatalogTranslator } from "@bb/domain/plugin-i18n";
import { Dialog, DialogContent } from "@bb/shared-ui/dialog";
import { createSharedTranslator } from "@bb/shared-ui/lib/document-locale";
import { SignInPanel } from "@bb/shared-ui/sign-in-panel";
import { ThreadUnarchiveButton } from "@bb/shared-ui/thread-unarchive-button";
import { ThreadArchiveDialogContent } from "@/components/dialogs/ThreadArchiveDialog";
import {
  PALETTE_COMMAND_LABELS_NS,
  PALETTE_GROUPS_NS,
  localizeAppCommandGroupLabel,
  localizeAppCommandLabel,
} from "@/lib/command-palette/palette-i18n";
import {
  createAppI18n,
  createI18nNamespace,
  useNamespaceI18n,
} from "@/lib/i18n/create-namespace";
import {
  appI18next,
  loadCoreLocaleBundle,
  resetCoreLocaleBundleStateForTest,
  syncI18nextLocale,
} from "@/lib/i18n/i18next";
import {
  clearCoreLocaleBundleLoaderOverridesForTest,
  setCoreLocaleBundleLoaderOverrideForTest,
  type CoreLocaleBundle,
} from "@/lib/i18n/locale-packs";
import { onboardingI18n } from "@/lib/i18n/onboarding-messages";
import {
  localizePluginCommandTitle,
  localizePluginDisplayName,
  localizePluginNavPanelTitle,
  resetPluginLocalesForTest,
  setPluginLocalesForTest,
} from "@/lib/plugin-locales";
import {
  localizeReasoningDisplayLabel,
  localizeServiceTierLabel,
} from "@/lib/reasoning-labels";
import { setPreferredLocale } from "@/hooks/useAppLocale";

function OnboardingProbe() {
  const { t } = useNamespaceI18n(onboardingI18n);
  return (
    <div>
      <span data-testid="translated">{t("step.agent.title")}</span>
      <span data-testid="fallback">{t("button.continue")}</span>
    </div>
  );
}

const TEST_CLEANUP_NAMESPACES = [
  "onboarding",
  "command-palette",
  PALETTE_GROUPS_NS,
  PALETTE_COMMAND_LABELS_NS,
  "reasoning-labels",
  "child-thread-copy",
  "thread-archive-dialog",
  "shared-ui-thread-unarchive-button",
  "shared-ui-sign-in-panel",
  "fourth-locale-route-probe",
  "fourth-locale-bcp47-probe",
] as const;

afterEach(async () => {
  cleanup();
  clearCoreLocaleBundleLoaderOverridesForTest();
  resetCoreLocaleBundleStateForTest();
  resetPluginLocalesForTest();
  for (const locale of ["ja", "ja-JP", "fr-FR"]) {
    for (const ns of TEST_CLEANUP_NAMESPACES) {
      appI18next.removeResourceBundle(locale, ns);
    }
  }
  for (const locale of ["zh-CN", "zh-TW"]) {
    appI18next.removeResourceBundle(locale, "fourth-locale-bcp47-probe");
  }
  setPreferredLocale("en");
  syncI18nextLocale("en");
  await appI18next.changeLanguage("en");
});

describe("narrow unit test: direct i18next bundle injection (not a substitute for real registration)", () => {
  it("renders injected Japanese bundles across Core i18next namespaces and dialogs with per-key English fallback", async () => {
    appI18next.addResourceBundle(
      "ja",
      "onboarding",
      {
        "step.agent.title": "コーディングエージェントを接続",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      "command-palette",
      {
        openThreadN: "{index} 番目のスレッドを開く",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      PALETTE_GROUPS_NS,
      {
        Threads: "スレッド",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      PALETTE_COMMAND_LABELS_NS,
      {
        "thread.new": "新しいスレッド",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      "reasoning-labels",
      {
        off: "オフ",
        high: "高",
        tierFast: "高速",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      "child-thread-copy",
      {
        countPlural: "{count} 件の子スレッド",
      },
      true,
      true,
    );
    appI18next.addResourceBundle(
      "ja",
      "thread-archive-dialog",
      {
        archiveOneTitle: "スレッドをアーカイブしますか？",
        childThreadsSingle: "{childThreads} も一緒にアーカイブされます。",
        archive: "アーカイブ",
      },
      true,
      true,
    );

    await act(async () => {
      await appI18next.changeLanguage("ja");
    });

    render(<OnboardingProbe />);
    expect(screen.getByTestId("translated").textContent).toBe(
      "コーディングエージェントを接続",
    );
    expect(screen.getByTestId("fallback").textContent).toBe("Continue");

    expect(localizeAppCommandGroupLabel("Threads", "ja")).toBe("スレッド");
    expect(localizeAppCommandGroupLabel("Browser", "ja")).toBe("Browser");
    expect(localizeAppCommandLabel("thread.new", "New thread", "ja")).toBe(
      "新しいスレッド",
    );
    expect(
      localizeAppCommandLabel("thread.jump.3", "Open thread 3", "ja"),
    ).toBe("3 番目のスレッドを開く");
    expect(
      localizeAppCommandLabel("window.reload", "Reload window", "ja"),
    ).toBe("Reload window");

    expect(localizeReasoningDisplayLabel("none", "Off", "ja")).toBe("オフ");
    expect(localizeReasoningDisplayLabel("high", "High", "ja")).toBe("高");
    expect(localizeReasoningDisplayLabel("low", "Low", "ja")).toBe("Low");
    expect(localizeServiceTierLabel("fast", "Fast", "ja")).toBe("高速");
    expect(localizeServiceTierLabel("ultrafast", "Ultrafast", "ja")).toBe(
      "Ultrafast",
    );

    cleanup();
    render(
      <Dialog open>
        <DialogContent>
          <ThreadArchiveDialogContent
            target={{
              threads: [{ id: "t1" } as Thread],
              childThreadCount: 2,
              stopsRunningWork: false,
            }}
            pending={false}
            onOpenChange={() => {}}
            onArchive={() => {}}
          />
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByText("スレッドをアーカイブしますか？")).toBeTruthy();
    expect(screen.getByText("2 件の子スレッド")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "アーカイブ" })).toBeTruthy();
  });
});

describe("loader-boundary integration: 4th locale (ja) across Core, shared-ui, and plugins", () => {
  it("loads ja core.json and route namespace packs asynchronously and re-renders mounted Core and shared-ui components with per-key English fallback", async () => {
    const deferredCore = createDeferredPromise<{
      readonly default: CoreLocaleBundle;
    }>();
    const deferredRoute = createDeferredPromise<{
      readonly default: Partial<{
        readonly heading: string;
        readonly untranslatedHint: string;
      }>;
    }>();

    setCoreLocaleBundleLoaderOverrideForTest("ja", () => deferredCore.promise);

    const routeNamespace = createI18nNamespace(
      "fourth-locale-route-probe",
      {
        heading: "Workspace settings",
        untranslatedHint: "Defaults apply to new threads.",
      },
      {
        ja: () => deferredRoute.promise,
      },
    );

    function RouteProbe() {
      const { t } = useNamespaceI18n(routeNamespace);
      return (
        <div>
          <h2 data-testid="route-heading">{t("heading")}</h2>
          <p data-testid="route-fallback">{t("untranslatedHint")}</p>
        </div>
      );
    }

    render(
      <div>
        <RouteProbe />
        <ThreadUnarchiveButton variant="secondary" onUnarchive={() => {}} />
        <SignInPanel
          variant={{
            kind: "paste",
            label: "Authorization code",
            value: "code-123",
            onChange: () => {},
            onSubmit: () => {},
          }}
        />
        <Dialog open modal={false}>
          <DialogContent>
            <ThreadArchiveDialogContent
              target={{
                threads: [{ id: "t1" } as Thread],
                childThreadCount: 2,
                stopsRunningWork: false,
              }}
              pending={false}
              onOpenChange={() => {}}
              onArchive={() => {}}
            />
          </DialogContent>
        </Dialog>
      </div>,
    );

    expect(screen.getByTestId("route-heading").textContent).toBe(
      "Workspace settings",
    );
    expect(
      screen.getByRole("button", { name: "Unarchive thread" }),
    ).toBeTruthy();
    expect(screen.getByPlaceholderText("Paste the code here")).toBeTruthy();
    expect(screen.getByText("Archive thread?")).toBeTruthy();

    await act(async () => {
      setPreferredLocale("ja" as AppLocalePreference);
    });

    expect(screen.getByTestId("route-heading").textContent).toBe(
      "Workspace settings",
    );
    expect(screen.getByText("Archive thread?")).toBeTruthy();

    await act(async () => {
      deferredCore.resolve({
        default: {
          "thread-archive-dialog": {
            archiveOneTitle: "スレッドをアーカイブしますか？",
            archive: "アーカイブ",
          },
          "child-thread-copy": {
            countPlural: "{count} 件の子スレッド",
          },
          "shared-ui-thread-unarchive-button": {
            ariaLabel: "スレッドのアーカイブを解除",
            unarchive: "アーカイブ解除",
          },
          "shared-ui-sign-in-panel": {
            pasteCodePlaceholder: "ここに認証コードを貼り付け",
          },
        },
      });
      deferredRoute.resolve({
        default: {
          heading: "ワークスペース設定",
        },
      });
      await Promise.all([deferredCore.promise, deferredRoute.promise]);
    });

    await vi.waitFor(() => {
      expect(screen.getByTestId("route-heading").textContent).toBe(
        "ワークスペース設定",
      );
      expect(screen.getByTestId("route-fallback").textContent).toBe(
        "Defaults apply to new threads.",
      );

      expect(screen.getByText("スレッドをアーカイブしますか？")).toBeTruthy();
      expect(screen.getByText("2 件の子スレッド")).toBeTruthy();
      expect(screen.getByRole("button", { name: "アーカイブ" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

      const unarchiveBtn = screen.getByRole("button", {
        name: "スレッドのアーカイブを解除",
      });
      expect(unarchiveBtn.textContent).toBe("アーカイブ解除");

      expect(
        screen.getByPlaceholderText("ここに認証コードを貼り付け"),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();
    });
  });

  it("resolves BCP-47 fallback chains identically across Core, shared-ui, and plugin translators", async () => {
    setCoreLocaleBundleLoaderOverrideForTest("ja", async () => ({
      default: {
        "fourth-locale-bcp47-probe": {
          title: "日本語タイトル",
        },
      },
    }));
    setCoreLocaleBundleLoaderOverrideForTest("zh-CN", async () => ({
      default: {
        "fourth-locale-bcp47-probe": {
          title: "简体中文标题",
        },
      },
    }));
    setCoreLocaleBundleLoaderOverrideForTest("zh-TW", async () => ({
      default: {
        "fourth-locale-bcp47-probe": {
          title: "繁體中文標題",
        },
      },
    }));

    const coreI18n = createAppI18n("fourth-locale-bcp47-probe", {
      en: {
        title: "English title",
        onlyEn: "English fallback",
      },
    });
    const sharedI18n = createSharedTranslator("fourth-locale-bcp47-probe", {
      en: {
        title: "English title",
        onlyEn: "English fallback",
      },
    });
    const pluginI18n = createPluginCatalogTranslator({
      en: {
        title: "English title",
        onlyEn: "English fallback",
      },
      ja: {
        title: "日本語タイトル",
      },
      "zh-CN": {
        title: "简体中文标题",
      },
      "zh-TW": {
        title: "繁體中文標題",
      },
    });

    await Promise.all([
      loadCoreLocaleBundle("ja-JP"),
      loadCoreLocaleBundle("zh-HK"),
      loadCoreLocaleBundle("zh-Hans-HK"),
      loadCoreLocaleBundle("zh-Hant-SG"),
      loadCoreLocaleBundle("fr-FR"),
    ]);

    const cases = [
      { locale: "ja-JP", expectedTitle: "日本語タイトル" },
      { locale: "zh-HK", expectedTitle: "繁體中文標題" },
      { locale: "zh-Hans-HK", expectedTitle: "简体中文标题" },
      { locale: "zh-Hant-SG", expectedTitle: "繁體中文標題" },
      { locale: "fr-FR", expectedTitle: "English title" },
    ] as const;

    for (const { locale, expectedTitle } of cases) {
      expect(
        coreI18n.translate(locale, "title"),
        `core title (${locale})`,
      ).toBe(expectedTitle);
      expect(
        sharedI18n.translate(locale, "title"),
        `shared-ui title (${locale})`,
      ).toBe(expectedTitle);
      expect(pluginI18n.tFor(locale, "title"), `plugin title (${locale})`).toBe(
        expectedTitle,
      );

      expect(
        coreI18n.translate(locale, "onlyEn"),
        `core fallback (${locale})`,
      ).toBe("English fallback");
      expect(
        sharedI18n.translate(locale, "onlyEn"),
        `shared-ui fallback (${locale})`,
      ).toBe("English fallback");
      expect(
        pluginI18n.tFor(locale, "onlyEn"),
        `plugin fallback (${locale})`,
      ).toBe("English fallback");
    }
  });

  it("localizes plugin L1/L2 metadata and L3 UI for ja while keeping untranslated plugins in English", () => {
    const jaPluginCatalogs: Readonly<Record<string, PluginLocaleCatalog>> = {
      "bb/workflows": {
        manifest: {
          name: "ワークフロー",
          description: "永続的なエージェントワークフローを実行します。",
        },
        commands: {
          "workflows.open": { title: "ワークフローを開く" },
        },
        navPanels: {
          main: { title: "ワークフロー" },
        },
      },
    };
    setPluginLocalesForTest(jaPluginCatalogs);

    expect(localizePluginDisplayName("bb/workflows", "Workflows")).toBe(
      "ワークフロー",
    );
    expect(
      localizePluginCommandTitle(
        "bb/workflows",
        "workflows.open",
        "Open workflows",
      ),
    ).toBe("ワークフローを開く");
    expect(
      localizePluginNavPanelTitle("bb/workflows", "main", "Workflows"),
    ).toBe("ワークフロー");

    expect(localizePluginDisplayName("bb/bookmarks", "Bookmarks")).toBe(
      "Bookmarks",
    );
    expect(
      localizePluginCommandTitle(
        "bb/bookmarks",
        "bookmarks.open",
        "Open bookmarks",
      ),
    ).toBe("Open bookmarks");

    const translatedPluginL3 = createPluginCatalogTranslator({
      en: {
        title: "Automations",
        empty: "No automations yet",
      },
      "zh-CN": {
        title: "自动化",
        empty: "暂无自动化",
      },
      ja: {
        title: "オートメーション",
      },
    });
    const untranslatedPluginL3 = createPluginCatalogTranslator({
      en: {
        title: "Bookmarks",
        empty: "No bookmarks saved",
      },
    });

    expect(translatedPluginL3.tFor("ja-JP", "title")).toBe("オートメーション");
    expect(translatedPluginL3.tFor("ja-JP", "empty")).toBe(
      "No automations yet",
    );
    expect(untranslatedPluginL3.tFor("ja-JP", "title")).toBe("Bookmarks");
    expect(untranslatedPluginL3.tFor("ja-JP", "empty")).toBe(
      "No bookmarks saved",
    );
  });
});
