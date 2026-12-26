#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = dirname(SCRIPT_DIR);

const WORKTREE_PARENT = join(
  process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
  "bb-verify-locale",
);
const TURBO_CONCURRENCY = "--concurrency=1";

const JA_SENTINELS = {
  coreDialogTitle: "スレッドをアーカイブしますか？",
  coreChildThreads: "{count} 件の子スレッド",
  coreArchiveButton: "アーカイブ",
  sharedUnarchiveAria: "スレッドのアーカイブを解除",
  sharedUnarchiveLabel: "アーカイブ解除",
  sharedSignInPlaceholder: "ここに認証コードを貼り付け",
  settingsSectionTitle: "言語",
  settingsLabel: "表示言語",
  settingsSystem: "システム設定に従う（{language}）",
  onboardingLanguageRowTitle: "表示言語 · Language",
  onboardingAgentTitle: "コーディングエージェントを接続",
  composerManifestName: "コンポーザー",
  composerManifestDescription:
    "リッチテキスト、@メンション、スラッシュコマンド、音声入力、添付ファイルに対応した bb のコア入力欄。",
  composerPlaceholder:
    "タスクを入力するか、@ でファイル・フォルダ・セクションを参照",
  composerSend: "送信",
  composerSkills: "スキル",
  workflowsManifestName: "ワークフロー",
  workflowsManifestDescription:
    "プロバイダーに依存しない永続的なエージェントワークフローを実行します。",
  workflowsCommandTitle: "ワークフローを開く",
  workflowsNavPanelTitle: "ワークフロー",
};

const EXPECTED_MODIFIED_FILES = [
  "packages/domain/src/locale.ts",
  "plugins/composer/src/locales/index.ts",
].sort();

const EXPECTED_ADDED_FILES = [
  "apps/app/src/lib/i18n/locales/ja/core.json",
  "apps/app/src/lib/i18n/locales/ja/onboarding.ts",
  "apps/app/src/lib/i18n/locales/ja/settings.ts",
  "plugins/composer/locales/ja.json",
  "plugins/composer/src/locales/ja.json",
  "plugins/workflows/locales/ja.json",
].sort();

function toPosix(p) {
  return p.split(sep).join("/");
}

function run(command, args, options = {}) {
  const { cwd = REPO_ROOT, allowFailure = false, env = process.env } = options;
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    if (allowFailure) return result;
    throw result.error;
  }
  if (result.status !== 0 && !allowFailure) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join("\n");
    throw new Error(
      `Command failed (${result.status}): ${command} ${args.join(" ")}\n${detail}`,
    );
  }
  return result;
}

function toAsciiUnicodeEscapes(text) {
  return [...text]
    .map((ch) => {
      const code = ch.charCodeAt(0);
      return code > 0x7f ? `\\u${code.toString(16).padStart(4, "0")}` : ch;
    })
    .join("");
}

function bundleContainsText(source, text) {
  if (source.includes(text)) return true;
  const escaped = toAsciiUnicodeEscapes(text);
  return source.toLowerCase().includes(escaped.toLowerCase());
}

function walkFiles(dirPath) {
  if (!existsSync(dirPath)) return [];
  const files = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function patchDomainLocaleRegistry(worktreeDir) {
  const localePath = join(
    worktreeDir,
    "packages",
    "domain",
    "src",
    "locale.ts",
  );
  const source = readFileSync(localePath, "utf8");
  const anchor = `    completeness: "complete",
  },
] as const;`;
  if (!source.includes(anchor)) {
    throw new Error(
      "Could not find SUPPORTED_LOCALES closing anchor in packages/domain/src/locale.ts",
    );
  }
  const replacement = `    completeness: "complete",
  },
  {
    id: "ja",
    nativeLabel: "日本語",
    matchPrefixes: ["ja"],
  },
] as const;`;
  writeFileSync(localePath, source.replace(anchor, replacement), "utf8");
}

function patchComposerLocaleIndex(worktreeDir) {
  const indexPath = join(
    worktreeDir,
    "plugins",
    "composer",
    "src",
    "locales",
    "index.ts",
  );
  const source = readFileSync(indexPath, "utf8");
  const importAnchor = 'import zhTW from "./zh-TW.json";';
  const entryAnchor = '  "zh-TW": zhTW,';
  if (!source.includes(importAnchor) || !source.includes(entryAnchor)) {
    throw new Error(
      "Could not find expected anchors in plugins/composer/src/locales/index.ts",
    );
  }
  const updated = source
    .replace(importAnchor, `${importAnchor}\nimport ja from "./ja.json";`)
    .replace(entryAnchor, `${entryAnchor}\n  ja,`);
  writeFileSync(indexPath, updated, "utf8");
}

function writeStandaloneJaPacks(worktreeDir) {
  const appJaDir = join(
    worktreeDir,
    "apps",
    "app",
    "src",
    "lib",
    "i18n",
    "locales",
    "ja",
  );
  mkdirSync(appJaDir, { recursive: true });

  const coreJson = {
    "child-thread-copy": {
      countPlural: JA_SENTINELS.coreChildThreads,
    },
    "command-palette": {
      openThreadN: "{index} 番目のスレッドを開く",
    },
    "palette-command-labels": {
      "thread.new": "新しいスレッド",
    },
    "palette-groups": {
      Threads: "スレッド",
    },
    "plugins-categories": {
      "bb-official.label": "BB 公式",
    },
    "relative-time": {
      justNow: "たった今",
    },
    "shared-ui-sign-in-panel": {
      pasteCodePlaceholder: JA_SENTINELS.sharedSignInPlaceholder,
    },
    "shared-ui-thread-unarchive-button": {
      ariaLabel: JA_SENTINELS.sharedUnarchiveAria,
      unarchive: JA_SENTINELS.sharedUnarchiveLabel,
    },
    "thread-archive-dialog": {
      archive: JA_SENTINELS.coreArchiveButton,
      archiveOneTitle: JA_SENTINELS.coreDialogTitle,
    },
  };
  writeFileSync(
    join(appJaDir, "core.json"),
    `${JSON.stringify(coreJson, null, 2)}\n`,
    "utf8",
  );

  const settingsTs = `import type { SettingsMessages } from "../../settings-messages";

const jaSettingsMessages: Partial<SettingsMessages> = {
  "language.sectionTitle": ${JSON.stringify(JA_SENTINELS.settingsSectionTitle)},
  "language.label": ${JSON.stringify(JA_SENTINELS.settingsLabel)},
  "language.system": ${JSON.stringify(JA_SENTINELS.settingsSystem)},
};

export default jaSettingsMessages;
`;
  writeFileSync(join(appJaDir, "settings.ts"), settingsTs, "utf8");

  const onboardingTs = `import type { OnboardingMessages } from "../../onboarding-messages";

const jaOnboardingMessages: Partial<OnboardingMessages> = {
  "language.rowTitle": ${JSON.stringify(JA_SENTINELS.onboardingLanguageRowTitle)},
  "step.agent.title": ${JSON.stringify(JA_SENTINELS.onboardingAgentTitle)},
};

export default jaOnboardingMessages;
`;
  writeFileSync(join(appJaDir, "onboarding.ts"), onboardingTs, "utf8");

  const composerLocalesDir = join(
    worktreeDir,
    "plugins",
    "composer",
    "locales",
  );
  mkdirSync(composerLocalesDir, { recursive: true });
  writeFileSync(
    join(composerLocalesDir, "ja.json"),
    `${JSON.stringify(
      {
        manifest: {
          name: JA_SENTINELS.composerManifestName,
          description: JA_SENTINELS.composerManifestDescription,
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const composerSrcLocalesDir = join(
    worktreeDir,
    "plugins",
    "composer",
    "src",
    "locales",
  );
  mkdirSync(composerSrcLocalesDir, { recursive: true });
  writeFileSync(
    join(composerSrcLocalesDir, "ja.json"),
    `${JSON.stringify(
      {
        defaultPlaceholder: JA_SENTINELS.composerPlaceholder,
        send: JA_SENTINELS.composerSend,
        skills: JA_SENTINELS.composerSkills,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const workflowsLocalesDir = join(
    worktreeDir,
    "plugins",
    "workflows",
    "locales",
  );
  mkdirSync(workflowsLocalesDir, { recursive: true });
  writeFileSync(
    join(workflowsLocalesDir, "ja.json"),
    `${JSON.stringify(
      {
        manifest: {
          name: JA_SENTINELS.workflowsManifestName,
          description: JA_SENTINELS.workflowsManifestDescription,
        },
        commands: {
          "workflows.open": {
            title: JA_SENTINELS.workflowsCommandTitle,
          },
        },
        navPanels: {
          main: {
            title: JA_SENTINELS.workflowsNavPanelTitle,
          },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

function assertStrictDiffBoundary(worktreeDir) {
  const statusOut = run(
    "git",
    ["status", "--porcelain", "--untracked-files=all"],
    { cwd: worktreeDir },
  ).stdout;

  const modified = [];
  const added = [];
  const unexpected = [];

  for (const line of statusOut.split("\n")) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2);
    const filePath = line.slice(3).trim();
    if (code === " M" || code === "M ") {
      modified.push(filePath);
    } else if (code === "??") {
      added.push(filePath);
    } else {
      unexpected.push(`${code} ${filePath}`);
    }
  }

  modified.sort();
  added.sort();

  const matches =
    unexpected.length === 0 &&
    JSON.stringify(modified) === JSON.stringify(EXPECTED_MODIFIED_FILES) &&
    JSON.stringify(added) === JSON.stringify(EXPECTED_ADDED_FILES);

  if (!matches) {
    throw new Error(
      [
        "Strict diff boundary assertion failed!",
        `Expected modified: ${JSON.stringify(EXPECTED_MODIFIED_FILES)}`,
        `Actual modified:   ${JSON.stringify(modified)}`,
        `Expected added:    ${JSON.stringify(EXPECTED_ADDED_FILES)}`,
        `Actual added:      ${JSON.stringify(added)}`,
        `Unexpected status: ${JSON.stringify(unexpected)}`,
      ].join("\n"),
    );
  }

  return { modified, added };
}

function inspectAppBuildChunks(worktreeDir) {
  const distDir = join(worktreeDir, "apps", "app", "dist");
  const indexHtmlPath = join(distDir, "index.html");
  if (!existsSync(indexHtmlPath)) {
    throw new Error(`Missing built index.html at ${indexHtmlPath}`);
  }
  const indexHtml = readFileSync(indexHtmlPath, "utf8");
  const initialAssetPaths = new Set();
  for (const match of indexHtml.matchAll(
    /(?:src|href)="\.?\/?(assets\/[^"]+\.js)"/gu,
  )) {
    if (match[1]) initialAssetPaths.add(match[1]);
  }
  if (initialAssetPaths.size === 0) {
    throw new Error("Could not find any initial JS assets in dist/index.html");
  }

  const forbiddenInInitial = [
    JA_SENTINELS.coreDialogTitle,
    JA_SENTINELS.sharedSignInPlaceholder,
    JA_SENTINELS.settingsLabel,
    JA_SENTINELS.onboardingAgentTitle,
  ];

  for (const relAsset of initialAssetPaths) {
    const content = readFileSync(join(distDir, relAsset), "utf8");
    for (const needle of forbiddenInInitial) {
      if (bundleContainsText(content, needle)) {
        throw new Error(
          `Initial English entry asset ${relAsset} leaked ja string "${needle}"!`,
        );
      }
    }
  }

  const assetsDir = join(distDir, "assets");
  const jsFiles = walkFiles(assetsDir).filter((file) => file.endsWith(".js"));
  const jaCoreChunks = [];
  const jaSettingsChunks = [];
  const jaOnboardingChunks = [];

  for (const fullPath of jsFiles) {
    const rel = toPosix(relative(distDir, fullPath));
    const content = readFileSync(fullPath, "utf8");
    const bytes = statSync(fullPath).size;
    if (bundleContainsText(content, JA_SENTINELS.coreDialogTitle)) {
      jaCoreChunks.push({ file: rel, bytes });
    }
    if (bundleContainsText(content, JA_SENTINELS.settingsLabel)) {
      jaSettingsChunks.push({ file: rel, bytes });
    }
    if (bundleContainsText(content, JA_SENTINELS.onboardingAgentTitle)) {
      jaOnboardingChunks.push({ file: rel, bytes });
    }
  }

  if (jaCoreChunks.length === 0) {
    throw new Error("No separate lazy ja core.json chunk found in dist/assets");
  }
  if (jaSettingsChunks.length === 0) {
    throw new Error("No separate lazy ja settings chunk found in dist/assets");
  }
  if (jaOnboardingChunks.length === 0) {
    throw new Error(
      "No separate lazy ja onboarding chunk found in dist/assets",
    );
  }

  for (const chunk of [
    ...jaCoreChunks,
    ...jaSettingsChunks,
    ...jaOnboardingChunks,
  ]) {
    if (initialAssetPaths.has(chunk.file)) {
      throw new Error(
        `ja locale chunk ${chunk.file} was eagerly included in index.html initial assets!`,
      );
    }
  }

  return {
    initialAssetPaths: [...initialAssetPaths].sort(),
    jaCoreChunks,
    jaSettingsChunks,
    jaOnboardingChunks,
  };
}

function inspectComposerPluginBundle(worktreeDir) {
  const bundledDir = join(
    worktreeDir,
    "plugins",
    "composer",
    ".bundled-runtime",
  );
  if (!existsSync(bundledDir)) {
    throw new Error(
      `Expected composer bundled runtime directory at ${bundledDir}`,
    );
  }
  const bundledJaSidecar = join(bundledDir, "locales", "ja.json");
  if (!existsSync(bundledJaSidecar)) {
    throw new Error(`Missing bundled L1/L2 ja sidecar at ${bundledJaSidecar}`);
  }
  const sidecarJson = JSON.parse(readFileSync(bundledJaSidecar, "utf8"));
  if (sidecarJson?.manifest?.name !== JA_SENTINELS.composerManifestName) {
    throw new Error(
      `Bundled composer locales/ja.json manifest.name mismatch: ${JSON.stringify(sidecarJson)}`,
    );
  }

  const jsBundles = walkFiles(bundledDir).filter(
    (file) => file.endsWith(".js") || file.endsWith(".mjs"),
  );
  const matchingL3 = jsBundles.filter((file) =>
    bundleContainsText(
      readFileSync(file, "utf8"),
      JA_SENTINELS.composerPlaceholder,
    ),
  );
  if (matchingL3.length === 0) {
    throw new Error(
      `Bundled composer plugin runtime did not include L3 ja translation "${JA_SENTINELS.composerPlaceholder}"`,
    );
  }

  return {
    bundledSidecar: toPosix(relative(worktreeDir, bundledJaSidecar)),
    bundledL3Files: matchingL3.map((file) =>
      toPosix(relative(worktreeDir, file)),
    ),
  };
}

function writeTemporaryDrillTests(worktreeDir) {
  const pluginCatalogsTransferPath = join(
    worktreeDir,
    "apps",
    "app",
    "src",
    "lib",
    "i18n",
    "__verify-ja-plugin-catalogs__.json",
  );
  const appDrillPath = join(
    worktreeDir,
    "apps",
    "app",
    "src",
    "lib",
    "i18n",
    "__verify-ja-drill__.test.tsx",
  );
  writeFileSync(
    appDrillPath,
    `// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SUPPORTED_LOCALES,
  type PluginLocaleCatalog,
  type Thread,
} from "@bb/domain";
import { Dialog, DialogContent } from "@bb/shared-ui/dialog";
import { SignInPanel } from "@bb/shared-ui/sign-in-panel";
import { ThreadUnarchiveButton } from "@bb/shared-ui/thread-unarchive-button";
import { ThreadArchiveDialogContent } from "@/components/dialogs/ThreadArchiveDialog";
import {
  getResolvedLocale,
  LOCALE_STORAGE_KEY,
  setPreferredLocale,
  useResolvedLocale,
} from "@/hooks/useAppLocale";
import { useNamespaceI18n } from "@/lib/i18n/create-namespace";
import {
  appI18next,
  resetCoreLocaleBundleStateForTest,
  syncI18nextLocale,
} from "@/lib/i18n/i18next";
import { onboardingI18n } from "@/lib/i18n/onboarding-messages";
import { preloadInitialRouteLocale } from "@/lib/i18n/preload-locale";
import {
  localizePluginCommandTitle,
  localizePluginDisplayName,
  localizePluginNavPanelTitle,
  resetPluginLocalesForTest,
  usePluginLocalesMap,
  usePluginLocalesSync,
} from "@/lib/plugin-locales";
import { GeneralSettingsSection } from "@/views/SettingsView";
import { composerPluginI18n } from "../../../../../plugins/composer/src/i18n";

const REAL_JA_PLUGIN_CATALOGS = JSON.parse(
  readFileSync(${JSON.stringify(pluginCatalogsTransferPath)}, "utf8"),
) as Readonly<Record<string, PluginLocaleCatalog>>;

function PluginLocalesSyncProbe() {
  usePluginLocalesSync();
  return null;
}

function PluginMetadataProbe() {
  const catalogs = usePluginLocalesMap();
  return (
    <div>
      <span data-testid="plugin-composer-name">
        {localizePluginDisplayName("composer", "Composer", catalogs)}
      </span>
      <span data-testid="plugin-workflows-name">
        {localizePluginDisplayName("workflows", "Workflows", catalogs)}
      </span>
      <span data-testid="plugin-workflows-command">
        {localizePluginCommandTitle(
          "workflows",
          "workflows.open",
          "Open Workflows",
          catalogs,
        )}
      </span>
      <span data-testid="plugin-workflows-nav">
        {localizePluginNavPanelTitle("workflows", "main", "Workflows", catalogs)}
      </span>
      <span data-testid="plugin-bookmarks-name">
        {localizePluginDisplayName("bookmarks", "Bookmarks", catalogs)}
      </span>
    </div>
  );
}

function ComposerL3UiProbe() {
  const { locale, t } = composerPluginI18n.useI18n();
  return (
    <div data-testid="composer-l3-locale" data-locale={locale}>
      <span data-testid="composer-l3-placeholder">
        {t("defaultPlaceholder")}
      </span>
      <span data-testid="composer-l3-send">{t("send")}</span>
      <span data-testid="composer-l3-skills">{t("skills")}</span>
      <span data-testid="composer-l3-fallback-plan">{t("plan")}</span>
    </div>
  );
}

function renderSettingsWithProbes() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PluginLocalesSyncProbe />
      <GeneralSettingsSection
        resumeThreadsAfterRestart={false}
        onResumeThreadsAfterRestartChange={vi.fn()}
        confirmDesktopQuit={true}
        desktopQuitConfirmationAvailable={true}
        onConfirmDesktopQuitChange={vi.fn()}
        confirmThreadArchive={true}
        onConfirmThreadArchiveChange={vi.fn()}
        keepHistoryAfterContextClear={false}
        onKeepHistoryAfterContextClearChange={vi.fn()}
        summarizeShellCommands={true}
        onSummarizeShellCommandsChange={vi.fn()}
        desktopBrowserAvailable={false}
        generalSettingsDisabled={false}
        terminalCopyOnSelect={true}
        onTerminalCopyOnSelectChange={vi.fn()}
        managedBranchPrefix="bb/"
        navigateToThreadAfterCreate={false}
        onManagedBranchPrefixChange={vi.fn()}
        onNavigateToThreadAfterCreateChange={vi.fn()}
        onOpenLinksInAppBrowserChange={vi.fn()}
        onRewriteLocalhostLinksChange={vi.fn()}
        onSteerActiveThreadOnEnterChange={vi.fn()}
        openLinksInAppBrowser={false}
        rewriteLocalhostLinks={false}
        steerActiveThreadOnEnter={false}
      />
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
      <PluginMetadataProbe />
      <ComposerL3UiProbe />
    </QueryClientProvider>,
  );
}

function OnboardingProbe() {
  const { t } = useNamespaceI18n(onboardingI18n);
  return (
    <div>
      <span data-testid="onboarding-title">{t("step.agent.title")}</span>
      <span data-testid="onboarding-fallback">{t("button.continue")}</span>
    </div>
  );
}

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  delete (globalThis as { __bbPluginRuntime?: unknown }).__bbPluginRuntime;
  resetPluginLocalesForTest();
  window.localStorage.clear();
  resetCoreLocaleBundleStateForTest();
  setPreferredLocale("en");
  syncI18nextLocale("en");
  await appI18next.changeLanguage("en");
});

describe("real-registration ja verification drill (app)", () => {
  it("renders 日本語 in SettingsView and visibly translates Core, shared-ui, Plugin L1/L2, and live Composer L3 UI with English fallback and ja -> en switchback", async () => {
    expect(SUPPORTED_LOCALES.some((entry) => entry.id === "ja")).toBe(true);
    expect(REAL_JA_PLUGIN_CATALOGS.composer?.manifest?.name).toBe(
      ${JSON.stringify(JA_SENTINELS.composerManifestName)},
    );
    expect(REAL_JA_PLUGIN_CATALOGS.bookmarks).toBeUndefined();

    (
      globalThis as {
        __bbPluginRuntime?: {
          pluginSdkApp?: {
            experimental_useLocale?: () => string;
            experimental_getLocale?: () => string;
          };
        };
      }
    ).__bbPluginRuntime = {
      pluginSdkApp: {
        experimental_useLocale: useResolvedLocale,
        experimental_getLocale: getResolvedLocale,
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const rawUrl = typeof input === "string" ? input : input.toString();
        const url = new URL(rawUrl, "http://localhost");
        const locale = url.searchParams.get("locale") ?? "en";
        const plugins = locale === "ja" ? REAL_JA_PLUGIN_CATALOGS : {};
        return Response.json({ locale, plugins });
      }),
    );

    setPreferredLocale("en");

    renderSettingsWithProbes();

    // Baseline English assertions before switching.
    expect(screen.getByTestId("plugin-composer-name").textContent).toBe(
      "Composer",
    );
    expect(screen.getByTestId("plugin-workflows-name").textContent).toBe(
      "Workflows",
    );
    expect(screen.getByTestId("plugin-workflows-command").textContent).toBe(
      "Open Workflows",
    );
    expect(screen.getByTestId("plugin-bookmarks-name").textContent).toBe(
      "Bookmarks",
    );
    expect(screen.getByTestId("composer-l3-send").textContent).toBe("Send");

    const trigger = screen.getByRole("button", { name: "Display language" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    const jaOption = await screen.findByRole("menuitem", { name: "日本語" });
    fireEvent.click(jaOption);

    await waitFor(() => {
      // Settings route pack + English fallback for omitted keys.
      expect(document.documentElement.lang).toBe("ja");
      expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("ja");
      expect(screen.getByText(${JSON.stringify(JA_SENTINELS.settingsSectionTitle)})).toBeTruthy();
      expect(screen.getByRole("button", { name: ${JSON.stringify(JA_SENTINELS.settingsLabel)} })).toBeTruthy();
      expect(screen.getByText("Threads")).toBeTruthy();
      expect(
        screen.getByText(
          "Choose the language used across the aina interface.",
        ),
      ).toBeTruthy();

      // Core UI + omitted English fallback.
      expect(
        screen.getByText(${JSON.stringify(JA_SENTINELS.coreDialogTitle)}),
      ).toBeTruthy();
      expect(screen.getByText("2 件の子スレッド")).toBeTruthy();
      expect(
        screen.getByRole("button", {
          name: ${JSON.stringify(JA_SENTINELS.coreArchiveButton)},
        }),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

      // shared-ui + omitted English fallback.
      const unarchiveBtn = screen.getByRole("button", {
        name: ${JSON.stringify(JA_SENTINELS.sharedUnarchiveAria)},
      });
      expect(unarchiveBtn.textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.sharedUnarchiveLabel)},
      );
      expect(
        screen.getByPlaceholderText(
          ${JSON.stringify(JA_SENTINELS.sharedSignInPlaceholder)},
        ),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();

      // Plugin L1/L2 (composer + workflows translated; untouched bookmarks stays English).
      expect(screen.getByTestId("plugin-composer-name").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.composerManifestName)},
      );
      expect(screen.getByTestId("plugin-workflows-name").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsManifestName)},
      );
      expect(screen.getByTestId("plugin-workflows-command").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsCommandTitle)},
      );
      expect(screen.getByTestId("plugin-workflows-nav").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsNavPanelTitle)},
      );
      expect(screen.getByTestId("plugin-bookmarks-name").textContent).toBe(
        "Bookmarks",
      );

      // Live Composer L3 UI via host plugin runtime + omitted English fallback.
      expect(
        screen.getByTestId("composer-l3-locale").getAttribute("data-locale"),
      ).toBe("ja");
      expect(screen.getByTestId("composer-l3-placeholder").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.composerPlaceholder)},
      );
      expect(screen.getByTestId("composer-l3-send").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.composerSend)},
      );
      expect(screen.getByTestId("composer-l3-skills").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.composerSkills)},
      );
      expect(screen.getByTestId("composer-l3-fallback-plan").textContent).toBe(
        "Plan",
      );
    });

    // Switch back ja -> en via SettingsView and verify all 4 surfaces return to English.
    const jaTrigger = screen.getByRole("button", {
      name: ${JSON.stringify(JA_SENTINELS.settingsLabel)},
    });
    fireEvent.pointerDown(jaTrigger, { button: 0, ctrlKey: false });
    fireEvent.click(jaTrigger);

    const enOption = await screen.findByRole("menuitem", { name: "English" });
    fireEvent.click(enOption);

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
      expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en");
      expect(screen.getByText("Language")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Display language" }),
      ).toBeTruthy();
      expect(screen.getByText("Archive thread?")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Unarchive thread" }).textContent,
      ).toBe("Unarchive");
      expect(screen.getByPlaceholderText("Paste the code here")).toBeTruthy();
      expect(screen.getByTestId("plugin-composer-name").textContent).toBe(
        "Composer",
      );
      expect(screen.getByTestId("plugin-workflows-name").textContent).toBe(
        "Workflows",
      );
      expect(screen.getByTestId("plugin-workflows-command").textContent).toBe(
        "Open Workflows",
      );
      expect(screen.getByTestId("plugin-workflows-nav").textContent).toBe(
        "Workflows",
      );
      expect(screen.getByTestId("plugin-bookmarks-name").textContent).toBe(
        "Bookmarks",
      );
      expect(screen.getByTestId("composer-l3-send").textContent).toBe("Send");
      expect(screen.getByTestId("composer-l3-skills").textContent).toBe(
        "Skills",
      );
    });
  });

  it("cold-starts in ja via real import.meta.glob preload across Core and shared-ui components and restores en cleanly", async () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "ja");
    window.localStorage.removeItem("bb.onboarding.seen");
    window.history.pushState({}, "", "/settings");

    await act(async () => {
      setPreferredLocale("ja");
      preloadInitialRouteLocale("ja");
      syncI18nextLocale("ja");
    });

    render(
      <div>
        <OnboardingProbe />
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

    await waitFor(() => {
      expect(screen.getByTestId("onboarding-title").textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.onboardingAgentTitle)},
      );
      expect(screen.getByTestId("onboarding-fallback").textContent).toBe(
        "Continue",
      );
      expect(
        screen.getByText(${JSON.stringify(JA_SENTINELS.coreDialogTitle)}),
      ).toBeTruthy();
      expect(screen.getByText("2 件の子スレッド")).toBeTruthy();
      expect(
        screen.getByRole("button", {
          name: ${JSON.stringify(JA_SENTINELS.coreArchiveButton)},
        }),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();

      const unarchiveBtn = screen.getByRole("button", {
        name: ${JSON.stringify(JA_SENTINELS.sharedUnarchiveAria)},
      });
      expect(unarchiveBtn.textContent).toBe(
        ${JSON.stringify(JA_SENTINELS.sharedUnarchiveLabel)},
      );

      expect(
        screen.getByPlaceholderText(
          ${JSON.stringify(JA_SENTINELS.sharedSignInPlaceholder)},
        ),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();
    });

    // Switch back ja -> en and verify all surfaces return to English.
    await act(async () => {
      setPreferredLocale("en");
    });

    await waitFor(() => {
      expect(screen.getByTestId("onboarding-title").textContent).toBe(
        "Connect a coding agent",
      );
      expect(screen.getByText("Archive thread?")).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Unarchive thread" }).textContent,
      ).toBe("Unarchive");
      expect(screen.getByPlaceholderText("Paste the code here")).toBeTruthy();
    });
  });
});
`,
    "utf8",
  );

  const serverDrillPath = join(
    worktreeDir,
    "apps",
    "server",
    "src",
    "services",
    "plugins",
    "__verify-ja-drill__.test.ts",
  );
  writeFileSync(
    serverDrillPath,
    `import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readPluginLocaleCatalog } from "./plugin-locales.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");

describe("real-registration ja verification drill (server L1/L2 plugin catalogs)", () => {
  it("resolves Japanese L1/L2 catalogs for composer and workflows under ja and ja-JP and returns null for untouched bookmarks", async () => {
    const composerRoot = path.join(REPO_ROOT, "plugins", "composer");
    const workflowsRoot = path.join(REPO_ROOT, "plugins", "workflows");
    const bookmarksRoot = path.join(REPO_ROOT, "plugins", "bookmarks");

    for (const tag of ["ja", "ja-JP"]) {
      const composerCatalog = await readPluginLocaleCatalog(composerRoot, tag);
      expect(composerCatalog?.manifest?.name).toBe(
        ${JSON.stringify(JA_SENTINELS.composerManifestName)},
      );
      expect(composerCatalog?.manifest?.description).toBe(
        ${JSON.stringify(JA_SENTINELS.composerManifestDescription)},
      );

      const workflowsCatalog = await readPluginLocaleCatalog(workflowsRoot, tag);
      expect(workflowsCatalog?.manifest?.name).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsManifestName)},
      );
      expect(workflowsCatalog?.commands?.["workflows.open"]?.title).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsCommandTitle)},
      );
      expect(workflowsCatalog?.navPanels?.main?.title).toBe(
        ${JSON.stringify(JA_SENTINELS.workflowsNavPanelTitle)},
      );

      // Untouched legacy plugin stays untranslated (null -> English fallback).
      const bookmarksCatalog = await readPluginLocaleCatalog(bookmarksRoot, tag);
      expect(bookmarksCatalog).toBeNull();

      if (tag === "ja") {
        const payload: Record<string, unknown> = {};
        if (composerCatalog !== null) payload.composer = composerCatalog;
        if (workflowsCatalog !== null) payload.workflows = workflowsCatalog;
        if (bookmarksCatalog !== null) payload.bookmarks = bookmarksCatalog;
        writeFileSync(
          ${JSON.stringify(pluginCatalogsTransferPath)},
          JSON.stringify(payload, null, 2),
          "utf8",
        );
      }
    }
  });
});
`,
    "utf8",
  );

  const composerDrillPath = join(
    worktreeDir,
    "plugins",
    "composer",
    "src",
    "__verify-ja-drill__.test.ts",
  );
  writeFileSync(
    composerDrillPath,
    `import { describe, expect, it } from "vitest";
import { composerPluginI18n } from "./i18n.js";

describe("real-registration ja verification drill (composer L3 plugin UI)", () => {
  it("resolves Japanese L3 UI copy under ja and ja-JP and falls back to English for omitted keys", () => {
    for (const tag of ["ja", "ja-JP"]) {
      expect(composerPluginI18n.tFor(tag, "defaultPlaceholder")).toBe(
        ${JSON.stringify(JA_SENTINELS.composerPlaceholder)},
      );
      expect(composerPluginI18n.tFor(tag, "send")).toBe(
        ${JSON.stringify(JA_SENTINELS.composerSend)},
      );
      expect(composerPluginI18n.tFor(tag, "skills")).toBe(
        ${JSON.stringify(JA_SENTINELS.composerSkills)},
      );
      // Omitted keys fall back cleanly to English.
      expect(composerPluginI18n.tFor(tag, "plan")).toBe("Plan");
      expect(composerPluginI18n.tFor(tag, "queue")).toBe("Queue");
    }
  });
});
`,
    "utf8",
  );

  return { appDrillPath, serverDrillPath, composerDrillPath };
}

function parsePassedTests(output) {
  const match = /Tests\s+(\d+)\s+passed/u.exec(output);
  return match ? Number(match[1]) : 0;
}

function cleanupWorktree(tempBase, worktreeDir) {
  if (worktreeDir && existsSync(worktreeDir)) {
    run("git", ["checkout", "--", "."], {
      cwd: worktreeDir,
      allowFailure: true,
    });
    run("git", ["clean", "-fdx"], { cwd: worktreeDir, allowFailure: true });
    const removed = run("git", ["worktree", "remove", worktreeDir], {
      cwd: REPO_ROOT,
      allowFailure: true,
    });
    if (removed.status !== 0) {
      run("git", ["worktree", "remove", "--force", worktreeDir], {
        cwd: REPO_ROOT,
        allowFailure: true,
      });
    }
  }
  if (tempBase && existsSync(tempBase)) {
    rmSync(tempBase, { recursive: true, force: true });
  }
  run("git", ["worktree", "prune"], { cwd: REPO_ROOT, allowFailure: true });
}

function main() {
  const startedAt = Date.now();
  const headSha = run("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
  mkdirSync(WORKTREE_PARENT, { recursive: true });
  const tempBase = mkdtempSync(join(WORKTREE_PARENT, "run-"));
  const worktreeDir = join(tempBase, "wt");

  let diffSummary = null;
  let chunkSummary = null;
  let composerBundleSummary = null;
  const drillResults = [];

  try {
    console.log(
      `[verify-new-locale] Creating detached worktree from HEAD (${headSha}) at ${worktreeDir}`,
    );
    run("git", ["worktree", "add", "--detach", worktreeDir, "HEAD"]);

    console.log(
      "[verify-new-locale] Installing dependencies in temp worktree...",
    );
    const offlineInstall = run(
      "pnpm",
      ["install", "--frozen-lockfile", "--offline"],
      {
        cwd: worktreeDir,
        allowFailure: true,
        env: { ...process.env, CI: "true", HUSKY: "0" },
      },
    );
    if (offlineInstall.status !== 0) {
      console.log(
        "[verify-new-locale] Offline install unavailable; falling back to online frozen install...",
      );
      run("pnpm", ["install", "--frozen-lockfile"], {
        cwd: worktreeDir,
        env: { ...process.env, CI: "true", HUSKY: "0" },
      });
    }

    console.log(
      "[verify-new-locale] Applying minimal synthetic 4th-locale (ja) delta...",
    );
    patchDomainLocaleRegistry(worktreeDir);
    patchComposerLocaleIndex(worktreeDir);
    writeStandaloneJaPacks(worktreeDir);

    console.log("[verify-new-locale] Asserting strict diff boundary...");
    diffSummary = assertStrictDiffBoundary(worktreeDir);
    console.log(
      `[verify-new-locale] Diff boundary OK: ${diffSummary.modified.length} registration files modified, ${diffSummary.added.length} standalone files added, 0 business components touched.`,
    );

    console.log(
      "[verify-new-locale] Gate 1: Running node scripts/check-i18n.mjs...",
    );
    run("node", ["scripts/check-i18n.mjs"], { cwd: worktreeDir });
    console.log("[verify-new-locale] Gate 1 PASSED (check-i18n.mjs).");

    console.log(
      "[verify-new-locale] Gate 2: Running multi-package typecheck...",
    );
    run(
      "pnpm",
      [
        "exec",
        "turbo",
        "run",
        "typecheck",
        TURBO_CONCURRENCY,
        "--filter=@bb/domain",
        "--filter=@bb/shared-ui",
        "--filter=@bb/plugin-registry",
        "--filter=@bb/server-contract",
        "--filter=@bb/server",
        "--filter=@bb/app",
        "--filter=bb-plugin-bb--composer",
      ],
      { cwd: worktreeDir },
    );
    console.log("[verify-new-locale] Gate 2 PASSED (turbo typecheck).");

    console.log(
      "[verify-new-locale] Gate 3: Building @bb/app via scripts/run-resource-isolated...",
    );
    run(
      "scripts/run-resource-isolated",
      [
        "--",
        "pnpm",
        "exec",
        "turbo",
        "run",
        "build",
        TURBO_CONCURRENCY,
        "--filter=@bb/app",
      ],
      { cwd: worktreeDir },
    );
    chunkSummary = inspectAppBuildChunks(worktreeDir);
    console.log(
      `[verify-new-locale] Gate 3 PASSED (@bb/app build; lazy ja chunks emitted, 0 ja strings in ${chunkSummary.initialAssetPaths.length} initial entry assets).`,
    );

    console.log(
      "[verify-new-locale] Gate 4: Building official composer plugin (prepare:bundled)...",
    );
    run(
      "pnpm",
      [
        "exec",
        "turbo",
        "run",
        "prepare:bundled",
        TURBO_CONCURRENCY,
        "--filter=bb-plugin-bb--composer",
      ],
      { cwd: worktreeDir },
    );
    composerBundleSummary = inspectComposerPluginBundle(worktreeDir);
    console.log(
      "[verify-new-locale] Gate 4 PASSED (bb-plugin-bb--composer prepare:bundled includes L1/L2 + L3 ja).",
    );

    console.log(
      "[verify-new-locale] Gate 5: Running real-registration runtime drill tests...",
    );
    writeTemporaryDrillTests(worktreeDir);

    const serverDrill = run(
      "pnpm",
      [
        "--filter",
        "@bb/server",
        "exec",
        "vitest",
        "run",
        "src/services/plugins/__verify-ja-drill__.test.ts",
      ],
      { cwd: worktreeDir },
    );
    drillResults.push({
      suite: "@bb/server (readPluginLocaleCatalog L1/L2 + untouched bookmarks)",
      passed: parsePassedTests(serverDrill.stdout),
    });

    const appDrill = run(
      "pnpm",
      [
        "--filter",
        "@bb/app",
        "exec",
        "vitest",
        "run",
        "src/lib/i18n/__verify-ja-drill__.test.tsx",
      ],
      { cwd: worktreeDir },
    );
    drillResults.push({
      suite:
        "@bb/app (SettingsView switch across Core + shared-ui + Plugin L1/L2 + live Composer L3 UI + cold-start reload)",
      passed: parsePassedTests(appDrill.stdout),
    });

    const composerDrill = run(
      "pnpm",
      [
        "--filter",
        "bb-plugin-bb--composer",
        "exec",
        "vitest",
        "run",
        "src/__verify-ja-drill__.test.ts",
      ],
      { cwd: worktreeDir },
    );
    drillResults.push({
      suite: "bb-plugin-bb--composer (L3 ja / ja-JP + English fallback)",
      passed: parsePassedTests(composerDrill.stdout),
    });

    const totalDrillTests = drillResults.reduce((sum, r) => sum + r.passed, 0);
    const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);

    console.log("\n=== Real-Registration Verification Summary (PASS) ===");
    console.log(`Commit: ${headSha}`);
    console.log(`Duration: ${durationSec}s`);
    console.log(
      `Modified registration files (${diffSummary.modified.length}): ${diffSummary.modified.join(", ")}`,
    );
    console.log(
      `Added standalone files (${diffSummary.added.length}): ${diffSummary.added.join(", ")}`,
    );
    console.log(
      "Business components / loaders / shared-ui / checker modified: 0",
    );
    console.log(
      `Lazy ja chunks emitted: core=${chunkSummary.jaCoreChunks.map((c) => `${c.file} (${c.bytes} B)`).join(", ")}, settings=${chunkSummary.jaSettingsChunks.map((c) => `${c.file} (${c.bytes} B)`).join(", ")}, onboarding=${chunkSummary.jaOnboardingChunks.map((c) => `${c.file} (${c.bytes} B)`).join(", ")}`,
    );
    console.log(
      `Initial English entry assets verified free of ja strings (${chunkSummary.initialAssetPaths.length}): ${chunkSummary.initialAssetPaths.join(", ")}`,
    );
    console.log(
      `Composer plugin bundle verified: sidecar=${composerBundleSummary.bundledSidecar}, L3=${composerBundleSummary.bundledL3Files.join(", ")}`,
    );
    console.log(`Runtime drill tests passed: ${totalDrillTests}`);
    for (const r of drillResults) {
      console.log(`  - ${r.suite}: ${r.passed} passed`);
    }
  } finally {
    console.log("[verify-new-locale] Cleaning up temporary worktree...");
    cleanupWorktree(tempBase, worktreeDir);
    if (existsSync(tempBase)) {
      console.error(
        `[verify-new-locale] WARNING: temp directory still exists: ${tempBase}`,
      );
      process.exitCode = 1;
    } else {
      console.log(
        "[verify-new-locale] Cleanup complete (0 temp artifacts left).",
      );
    }
  }
}

main();
