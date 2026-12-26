import {
  BROWSE_ARCHETYPES,
  UTILITY_EXAMPLES,
  briefPrompt,
} from "@bb/client-core";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { appI18next } from "@/lib/i18n/i18next";

export const PLUGINS_CATEGORIES_NS = "plugins-categories";
export const PLUGINS_ARCHETYPES_NS = "plugins-archetypes";
export const PLUGINS_UTILITIES_NS = "plugins-utilities";

export const pluginsI18n = createAppI18n("components-plugin-plugins-i18n", {
  en: {
    plugins: "Plugins",
    browse: "Browse",
    installed: "Installed",
    browsePlugins: "Browse plugins",
    installedPlugins: "Installed plugins",
    createAPlugin: "Create a plugin",
    pluginFallback: "Plugin",
    pluginDetails: "Plugin details",
    browseDescription:
      "Discover plugins for aina. Install one, or describe your own and build it from a prompt.",
    installedDescription:
      "The plugins installed on this aina host. Turn one on or off, apply updates, or open it for settings and details.",
    newPlugin: "New plugin",
    installFromSource: "Install from source",
    examplesGroup: "Examples",
    capabilitiesGroup: "Capabilities",
    heroAriaLabel: "What you can build with aina plugins",
    heroHeadlineLead: "Turn aina into",
    heroComposingNoun: "whatever you need",
    heroTablistLabel: "Plugin examples",
    heroFrameBadge: "Plugin",
    heroComposerPlaceholder: "Describe the plugin you want to build…",
    startFromExample: "Start from an example",
    exploreCapabilities: "Explore plugin capabilities",
    pluginGuide: "Plugin Guide",
    couldNotOpenPluginGuide: "Could not open Plugin Guide",
    couldntRefreshPlugins: "Couldn’t refresh plugins.",
    pluginSingular: "plugin",
    pluginPlural: "plugins",
    catalogUnavailable: "The plugin catalog is not available.",
    shelfNotFound: "Shelf not found.",
    noPluginsMatchSearch: "No plugins match this search.",
    searchUnavailable: "The plugin search is not available.",
    noPluginsMatchCategoryFilters: "No plugins match these category filters.",
    loadingPlugins: "Loading plugins",
    viewAll: "View all",
    viewAllShelf: "View all {shelf}",
    morePluginsShelf: "More plugins",
    searchInstalledPlugins: "Search installed plugins",
    couldntLoadPlugins: "Couldn't load plugins.",
    noPluginsMatchFilters: "No plugins match these filters.",
    noPluginsMatchQueryWithFilters:
      'No plugins match "{query}" with these filters.',
    noPluginsMatchQuery: 'No plugins match "{query}"',
    noPluginsInstalled:
      "No plugins installed. Browse the catalog, create a plugin, or run bb plugin install <source>.",
    localSource: "Local",
    bbOfficial: "aina Official",
    openPluginDetailsAria: "{name} plugin details",
    openCatalogDetailsAria: "Open {name} details",
    notRunning: "not running",
    disablePluginAria: "Disable {name}",
    enablePluginAria: "Enable {name}",
    builtInBadge: "Built in",
    newBadge: "New",
    installSingular: "install",
    installPlural: "installs",
    fullTrustWarning:
      "Plugins run as full-trust code with access to your computer. Only install from sources you trust.",
    rollbackNote:
      "Your plugin data is snapshotted first — if {toVersion} fails to start, aina restores {fromVersion} and its data automatically.",
    jobQueued: "Queued",
    jobInstalling: "Installing…",
    jobCancelling: "Cancelling…",
    cancellingInstallTooltip: "Cancelling the {name} install",
    queuedInstallTooltip:
      "Waiting for another install to finish. Click to cancel.",
    installingClickCancelTooltip: "Installing {name}. Click to cancel.",
    cancellingInstallAria: "Cancelling {name} install",
    cancelInstallingAria: "Cancel installing {name}",
    includedWithBb: "Included with aina",
    installedLabel: "Installed",
    installLabel: "Install",
    unavailableForVersion: "Unavailable for this version of aina.",
    installNamed: "Install {name}",
    namedInstalled: "{name} installed",
    installDialogNamedTitle: "Install {name}?",
    addPluginTitle: "Add plugin",
    addPluginDirectDesc: "Install from npm, a Git repository, or a local path.",
    installBundledDesc: "Install this plugin, bundled with aina.",
    installNpmDesc:
      "Install this {publisher} plugin from its listed npm package.",
    installRepoDesc:
      "Install this {publisher} plugin from its listed source repository.",
    pluginSourceAria: "Plugin source",
    resolvingSource: "Resolving the listed source…",
    sourceAccessDenied: "Source access denied. Check repository permissions.",
    sourceNotFound: "Source not found. Check the marketplace listing.",
    sourceUnavailable: "Source unavailable. Try again.",
    sourceInvalid: "Invalid source. Check the marketplace listing.",
    retry: "Retry",
    cancel: "Cancel",
    copyMarketplaceLink: "Copy marketplace link",
    marketplaceLinkCopied: "Marketplace link copied",
    failedToCopyMarketplaceLink: "Failed to copy marketplace link.",
    removeFromBb: "Remove from aina",
    uninstall: "Uninstall",
    removeLocalConfirmDesc:
      'Remove "{id}" from aina and delete its settings, secrets, stored files, and schedules? Its source files stay on disk. To move it to another directory, install the new path instead; that keeps its settings.',
    uninstallConfirmDesc:
      'Uninstall "{id}" and delete its managed files, settings, secrets, stored files, and schedules?',
    removePluginTitle: "Remove plugin from aina?",
    uninstallPluginTitle: "Uninstall plugin?",
    pluginRemovedToast: "Plugin removed from aina",
    pluginUninstalledToast: "Plugin uninstalled",
    pluginRemovalFailedToast: "Plugin removal failed",
    pluginUninstallFailedToast: "Plugin uninstall failed",
    couldntLoadPlugin: "Couldn't load plugin.",
    couldntLoadInstalledPlugin: "Couldn't load the installed plugin.",
    pluginNotFound: "Plugin not found.",
    sourceSection: "Source",
    openSource: "Open source",
    noEditorConfigured: "No editor configured",
    copied: "Copied",
    copyPath: "Copy path",
    failedToCopyPath: "Failed to copy path.",
    installFromSection: "Install from",
    updateBbToInstall: "Update aina to install this plugin",
    anotherPluginUsesId: "Another plugin uses this ID",
    viewInstalledPlugin: "View installed plugin",
    viewListing: "View listing",
    updatesWithBb: "Updates with aina",
    loadingEllipsis: "Loading…",
    installDateUnavailable: "Install date unavailable",
    edit: "Edit",
    includedDisableInstead: "Included with aina; disable this plugin instead.",
    settingsTooltip: "Settings",
    noPluginDescription: "This plugin does not describe itself.",
    detailsSection: "Details",
    deliveryLabel: "Delivery",
    versionLabel: "Version",
    installedByLabel: "Installed by",
    installedByAuto: "{source}, automatically",
    installedByYou: "You, from {source}",
    updateLabel: "Update",
    backgroundServices: "Background services",
    scheduledJobs: "Scheduled jobs",
  },
});

export function localizePluginShelfOrCategory(
  id: string | undefined,
  fallbackLabel: string,
  fallbackDescription?: string,
  locale: string = getAppI18nLocale(),
): { label: string; description?: string } {
  if (locale === "en" || id === undefined) {
    return { label: fallbackLabel, description: fallbackDescription };
  }
  const normalizedId = id.replace(/^(collection|category):/u, "");
  const label = appI18next.t(`${normalizedId}.label`, {
    ns: PLUGINS_CATEGORIES_NS,
    lng: locale,
    defaultValue: fallbackLabel,
  });
  const descriptionKey = `${normalizedId}.description`;
  const description = appI18next.exists(descriptionKey, {
    ns: PLUGINS_CATEGORIES_NS,
    lng: locale,
  })
    ? appI18next.t(descriptionKey, {
        ns: PLUGINS_CATEGORIES_NS,
        lng: locale,
        defaultValue: fallbackDescription ?? "",
      })
    : fallbackDescription;
  return {
    label,
    description,
  };
}

export function getLocalizedBrowseArchetypes(
  locale: string = getAppI18nLocale(),
) {
  if (locale === "en") return BROWSE_ARCHETYPES;
  return BROWSE_ARCHETYPES.map((archetype) => ({
    ...archetype,
    noun: appI18next.t(`${archetype.id}.noun`, {
      ns: PLUGINS_ARCHETYPES_NS,
      lng: locale,
      defaultValue: archetype.noun,
    }),
    title: appI18next.t(`${archetype.id}.title`, {
      ns: PLUGINS_ARCHETYPES_NS,
      lng: locale,
      defaultValue: archetype.title,
    }),
    hook: appI18next.t(`${archetype.id}.hook`, {
      ns: PLUGINS_ARCHETYPES_NS,
      lng: locale,
      defaultValue: archetype.hook,
    }),
  }));
}

export function getLocalizedUtilityExamples(
  locale: string = getAppI18nLocale(),
) {
  if (locale === "en") return UTILITY_EXAMPLES;
  return UTILITY_EXAMPLES.map((example) => {
    const label = appI18next.t(`${example.id}.label`, {
      ns: PLUGINS_UTILITIES_NS,
      lng: locale,
      defaultValue: example.label,
    });
    const briefKey = `${example.id}.brief`;
    const hasBrief = appI18next.exists(briefKey, {
      ns: PLUGINS_UTILITIES_NS,
      lng: locale,
    });
    if (!hasBrief) {
      return label === example.label ? example : { ...example, label };
    }
    return {
      ...example,
      label,
      displayBrief: appI18next.t(briefKey, {
        ns: PLUGINS_UTILITIES_NS,
        lng: locale,
        defaultValue: example.brief,
      }),
    };
  });
}

export function getLocalizedPluginCreateTemplates(
  locale: string = getAppI18nLocale(),
) {
  const archetypes = getLocalizedBrowseArchetypes(locale);
  const examples = archetypes.map((example) => ({
    label: example.title,
    icon: example.icon,
    description: example.hook,
    prompt: briefPrompt(example),
  }));
  const utilities = getLocalizedUtilityExamples(locale).map((example) => ({
    label: example.label,
    icon: example.icon,
    description:
      "displayBrief" in example && typeof example.displayBrief === "string"
        ? example.displayBrief
        : example.brief,
    prompt: briefPrompt(example),
  }));
  return {
    examples,
    groups: [
      {
        label: pluginsI18n.translate(locale, "examplesGroup"),
        templates: examples,
      },
      {
        label: pluginsI18n.translate(locale, "capabilitiesGroup"),
        templates: utilities,
      },
    ],
  };
}
