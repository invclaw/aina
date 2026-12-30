import type { AppCommandId } from "@bb/domain";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { appI18next } from "@/lib/i18n/i18next";
import type { PaletteActionBucket } from "./palette-action";

export const commandPaletteI18n = createAppI18n("command-palette", {
  en: {
    quickPalette: "Quick palette",
    searchCommandsLabel: "Search commands",
    searchCommandsDesc: "Use Escape to close the command palette.",
    searchCommandsPlaceholder: "Search commands…",
    loadingCommands: "Loading commands",
    commandsListLabel: "Commands",
    noMatchingCommands: "No matching commands",
    opensSearchView: "Opens a search view",
    switchToServer: "Switch to {name}",
    serversGroup: "Servers",
    providersGroup: "Providers",
    importAgentConversations: "Import agent conversations",
    settingsActionTitle: "{label} settings",
    settingsGroup: "Settings",
    pluginSettingsGroup: "Plugin settings",
    pluginPagesGroup: "Plugin pages",
    bucketThreads: "Threads",
    bucketActions: "Actions",
    bucketSettings: "Settings",
    bucketPlugins: "Plugins",
    searchThreadsLabel: "Search threads",
    searchThreadsPlaceholder: "Search title, project, or message…",
    threadsModeLabel: "Threads",
    returnToCommands: "Return to commands",
    loadingThreads: "Loading threads",
    searchingThreads: "Searching threads",
    couldNotLoadThreads: "Couldn’t load threads",
    typeAtLeast2Chars: "Type at least 2 characters",
    noMatchingThreads: "No matching threads",
    threadSearchDescSplit:
      "Use {modifier}+Enter to open in split. Use Escape to return to commands.",
    threadSearchDescSimple: "Use Escape to return to commands.",
    showMoreArchivedThreads: "Show more archived threads",
    showMoreThreads: "Show more threads",
    showMore: "Show more",
    openInSplit: "Open in split",
    filterAndSort: "Filter and sort",
    filterAndSortAria: "Filter and sort: {filter}, {sort}{direction}",
    filter: "Filter",
    sortBy: "Sort by",
    relevance: "Relevance",
    updatedAt: "Updated at",
    createdAt: "Created at",
    ascending: "ascending",
    descending: "descending",
    sortOptionAria: "{label}, {direction}. Sort {nextDirection}",
    directionSuffix: ", {direction}",
    openThreadN: "Open thread {index}",
    focusPaneN: "Focus chat pane {index}",
    chooseAnswerN: "Choose answer {index}",
    openThreadNDesc: "Open visible sidebar thread {index}.",
    focusPaneNDesc: "Focus chat pane {index} in reading order.",
    chooseAnswerNDesc:
      "Choose visible answer {index} when aina asks a question.",
  },
});

export function localizePaletteBucket(
  bucket: PaletteActionBucket,
  locale: string,
): string {
  switch (bucket) {
    case "Threads":
      return commandPaletteI18n.translate(locale, "bucketThreads");
    case "Actions":
      return commandPaletteI18n.translate(locale, "bucketActions");
    case "Settings":
      return commandPaletteI18n.translate(locale, "bucketSettings");
    case "Plugins":
      return commandPaletteI18n.translate(locale, "bucketPlugins");
  }
}

export const PALETTE_GROUPS_NS = "palette-groups";
export const PALETTE_COMMAND_LABELS_NS = "palette-command-labels";
export const PALETTE_COMMAND_DESCRIPTIONS_NS = "palette-command-descriptions";

export function localizeAppCommandGroupLabel(
  groupLabel: string,
  locale: string,
): string {
  return appI18next.t(groupLabel, {
    ns: PALETTE_GROUPS_NS,
    lng: locale,
    defaultValue: groupLabel,
  });
}

export function localizeAppCommandLabel(
  command: AppCommandId,
  englishLabel: string,
  locale: string,
): string {
  if (
    appI18next.exists(command, {
      ns: PALETTE_COMMAND_LABELS_NS,
      lng: locale,
    })
  ) {
    return appI18next.t(command, {
      ns: PALETTE_COMMAND_LABELS_NS,
      lng: locale,
      defaultValue: englishLabel,
    });
  }
  const openThreadMatch = /^Open thread (\d+)$/u.exec(englishLabel);
  if (openThreadMatch) {
    return commandPaletteI18n.translate(locale, "openThreadN", {
      index: openThreadMatch[1]!,
    });
  }
  const focusPaneMatch = /^Focus chat pane (\d+)$/u.exec(englishLabel);
  if (focusPaneMatch) {
    return commandPaletteI18n.translate(locale, "focusPaneN", {
      index: focusPaneMatch[1]!,
    });
  }
  const chooseAnswerMatch = /^Choose answer (\d+)$/u.exec(englishLabel);
  if (chooseAnswerMatch) {
    return commandPaletteI18n.translate(locale, "chooseAnswerN", {
      index: chooseAnswerMatch[1]!,
    });
  }
  return englishLabel;
}

export function localizeAppCommandDescription(
  command: AppCommandId,
  englishDescription: string,
  locale: string,
): string {
  if (
    appI18next.exists(command, {
      ns: PALETTE_COMMAND_DESCRIPTIONS_NS,
      lng: locale,
    })
  ) {
    return appI18next.t(command, {
      ns: PALETTE_COMMAND_DESCRIPTIONS_NS,
      lng: locale,
      defaultValue: englishDescription,
    });
  }
  const openThreadMatch = /^Open visible sidebar thread (\d+)\.$/u.exec(
    englishDescription,
  );
  if (openThreadMatch) {
    return commandPaletteI18n.translate(locale, "openThreadNDesc", {
      index: openThreadMatch[1]!,
    });
  }
  const focusPaneMatch = /^Focus chat pane (\d+) in reading order\.$/u.exec(
    englishDescription,
  );
  if (focusPaneMatch) {
    return commandPaletteI18n.translate(locale, "focusPaneNDesc", {
      index: focusPaneMatch[1]!,
    });
  }
  const chooseAnswerMatch =
    /^Choose visible answer (\d+) when bb asks a question\.$/u.exec(
      englishDescription,
    );
  if (chooseAnswerMatch) {
    return commandPaletteI18n.translate(locale, "chooseAnswerNDesc", {
      index: chooseAnswerMatch[1]!,
    });
  }
  return englishDescription;
}
