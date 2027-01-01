import { createI18nNamespace } from "./create-namespace";
import { SETTINGS_NAMESPACE } from "./preload-locale";

export const EN_SETTINGS_MESSAGES = {
  "header.title": "Settings",
  "sidebar.pluginsGroup": "Plugins",
  "sidebar.thisPhoneGroup": "This phone",
  "sidebar.thisDeviceRow": "This device",
  "sidebar.archivedGroup": "Archived",

  "search.placeholder": "Search",
  "search.ariaLabel": "Search settings",
  "search.clearAriaLabel": "Clear settings search",
  "search.empty": "No settings found",
  "search.resultsAriaLabel": "Settings search results",
  "search.pluginSettingsContext": "Plugin settings",

  "pageDesc.aiServices":
    "Choose services for thread titles, commit messages, and voice input. Automatic prefers bb cloud, then other available services. A service you choose stays selected.",
  "pageDesc.devices":
    "Sign in other browsers, phones and computers to this aina.",

  "nav.general": "General",
  "nav.providers": "Providers",
  "nav.ai-services": "AI services",
  "nav.appearance": "Appearance",
  "nav.keyboard": "Keyboard",
  "nav.browser": "Browser",
  "nav.files": "Files",
  "nav.projects": "Projects",
  "nav.machines": "Machines",
  "nav.mobile": "Mobile",
  "nav.devices": "Devices",
  "nav.environment-variables": "Environment variables",
  "nav.updates": "Updates",
  "nav.plugins": "Installed plugins",
  "nav.marketplaces": "Plugin marketplaces",
  "nav.experiments": "Experiments",
  "nav.community": "Help & community",
  "nav.archived": "Archived threads",

  "language.sectionTitle": "Language",
  "language.label": "Display language",
  "language.description": "Choose the language used across the aina interface.",
  "language.system": "System ({language})",
  "language.systemDescription": "Match your browser or system language.",

  "threads.sectionTitle": "Threads",
  "threads.navigateAfterCreate": "Navigate to threads on creation",
  "threads.followUpLabel": "Default thread followup behavior",
  "threads.followUpDescription":
    "What Enter does in the prompt box while the thread runs.",
  "threads.queue": "Queue",
  "threads.queueDescription":
    "Enter adds a follow-up. It runs when the agent stops. Command+Enter (Ctrl+Enter on Windows and Linux) steers the run.",
  "threads.steer": "Steer",
  "threads.steerDescription":
    "Enter steers the run now. Command+Enter (Ctrl+Enter on Windows and Linux) adds a follow-up for later.",
  "threads.askBeforeQuitting": "Ask before quitting",
  "threads.askBeforeQuittingDescription":
    "Ask first when quitting the desktop app would stop agents working on this computer's aina server. Shown only while this window uses that server.",
  "threads.archiveConfirmation": "Thread archive confirmation",
  "threads.archiveConfirmationDescription":
    "Ask before archiving a thread with unarchived child threads.",
  "threads.keepHistoryAfterClear": "Show messages from before a context clear",
  "threads.keepHistoryAfterClearDescription":
    "Earlier messages stay in the thread for you to read. The agent doesn't see them.",
  "threads.resumeAfterRestart": "Resume interrupted threads after a restart",
  "threads.resumeAfterRestartDescription":
    "Resume threads interrupted by an update, crash or restart, and tell the agent what was cut off. Queued messages send afterward.",
  "threads.summarizeShell": "Summarize shell commands",
  "threads.summarizeShellDescription":
    "Show short summaries for commands that read, list, or search files. Turn off to show command text and let you expand each command to view its output.",

  "links.sectionTitle": "Links",
  "links.openInAppBrowser": "Open links in the in-app browser",
  "links.openInAppBrowserDescription": "Open web links inside aina.",
  "links.rewriteLocalhost": "Rewrite localhost links",

  "terminals.sectionTitle": "Terminals",
  "terminals.copyOnSelect": "Copy on select",
  "terminals.copyOnSelectDescription":
    "Automatically copy selected terminal text and show a notification. Does not affect text elsewhere in the app. Linux middle-click paste uses the primary selection independently.",

  "git.sectionTitle": "Git",
  "git.branchPrefixLabel": "New branch prefix",
  "git.branchPrefixPlaceholder": "No prefix",
  "git.branchPrefixDescription":
    "aina puts this in front of every branch it creates for a worktree, such as {example}. Leave it empty for no prefix.",
  "git.branchPrefixInvalid":
    "This prefix cannot start a valid git branch name.",

  "privacy.sectionTitle": "Privacy & diagnostics",
  "privacy.streamerMode": "Streamer mode",
  "privacy.streamerModeDescription":
    "Hide the custom models from config.json in every model picker, so a screen share does not show them.",
  "privacy.telemetry": "Share anonymous usage data",
  "privacy.telemetryDescription":
    "Send anonymous usage data, such as app starts, setup progress and feature use, to help improve aina. Turning this off takes effect immediately for this server.",
  "privacy.diagnostics": "Show diagnostic events",
  "privacy.diagnosticsDescription":
    "Show provider environment resolution and unhandled provider events for troubleshooting.",

  "defaultApps.sectionTitle": "Default apps",
  "defaultApps.directoryDefault": "Directory default",
  "defaultApps.directoryEmpty": "No local app can open directories.",
  "defaultApps.fileDefault": "File default",
  "defaultApps.fileEmpty": "No local app can open files.",
  "defaultApps.unavailable": "Unavailable",
  "defaultApps.connectFailed": "Failed to connect to aina on this device",
  "defaultApps.localEditorLabel": "Local editor integration",
  "defaultApps.setupGuideLink": "Setup guide",
  "defaultApps.deniedDesc":
    "Your browser blocked access to aina on this device. Allow local network access for this site in browser settings, then reload aina.",
  "defaultApps.availableDesc":
    "aina couldn’t connect to its local editor helper. Make sure the bb desktop app or CLI is running on this device, then retry. If it is already running, a remote browser origin may need to be configured.",
  "defaultApps.promptDesc":
    "Connect this browser to aina on this device so it can discover installed editors. aina only contacts the local helper after you choose Enable; your browser may ask for local network access.",
  "defaultApps.enable": "Enable",
  "defaultApps.enabling": "Enabling…",
  "defaultApps.retry": "Retry",
  "defaultApps.retrying": "Retrying…",
  "defaultApps.blocked": "Blocked",

  "appearance.themeSection": "Theme",
  "appearance.themeLabel": "Theme",
  "appearance.themeSystem": "System",
  "appearance.themeLight": "Light",
  "appearance.themeDark": "Dark",
  "appearance.paletteLabel": "Palette",
  "appearance.paletteDescription":
    "Palettes change aina's colors, including syntax colors in diffs and file previews. Choose a built-in palette or create one from a prompt.",
  "appearance.createPalette": "Create",
  "appearance.faviconLabel": "Favicon color",
  "appearance.faviconDescription": "Tint browser tabs to tell instances apart.",
  "appearance.color.default": "Default",
  "appearance.color.red": "Red",
  "appearance.color.orange": "Orange",
  "appearance.color.yellow": "Yellow",
  "appearance.color.green": "Green",
  "appearance.color.teal": "Teal",
  "appearance.color.blue": "Blue",
  "appearance.color.purple": "Purple",
  "appearance.color.pink": "Pink",
  "appearance.interfaceSection": "Interface",

  "experiments.earlyAdopterBadge": "Early adopter",
  "experiments.earlyAdopterHeading": "Become an early adopter",
  "experiments.earlyAdopterDescription":
    "Get new experiments turned on by default sooner and help us try out features before they reach everyone. Turn this off anytime; experiments you switch yourself keep your choice.",
  "experiments.compactExpiredCache.label":
    "Compact before resuming expired sessions",
  "experiments.compactExpiredCache.description":
    "When an idle thread holds at least 100k tokens and its prompt cache has expired, the composer offers to compact before your next send. Works with supported providers (e.g. Claude Code, Pi).",
  "experiments.performanceDiagnostics.label": "Server performance diagnostics",
  "experiments.performanceDiagnostics.description":
    "Collect CPU profiles and detailed performance logs while the server was launched with --perf-diagnostics. Turning this off stops collection; saved profiles remain.",
  "experiments.pluginUpdates.label": "Plugin updates",
  "experiments.pluginUpdates.description":
    "List plugins with updates on the Updates page, update them one by one or all at once, and count them in the sidebar updates badge.",
  "experiments.serverRoutes.label": "Multiple server routes and device sign-in",
  "experiments.serverRoutes.description":
    "Machines learn every route in Settings → Machines (such as bb connect, Tailscale, the local network or your own address) and connect over the highest one in your order that answers. Adds Settings → Devices, where you sign in other browsers, phones and computers and can require sign-in, which the Local network route needs. Turning this off also turns off Require sign-in.",
  "experiments.inlineVisEmbedAssets.label":
    "Show images in remote inline visualizations",
  "experiments.inlineVisEmbedAssets.description":
    "Inline visualizations of HTML files carry the images, stylesheets, scripts and media they reference, so those load when you use aina through bb connect. A page with many or large files takes longer to appear.",
  "experiments.replyToThreads.label": "Reply to several threads",
  "experiments.replyToThreads.description":
    "Select threads in the sidebar and choose Reply to N threads to send one follow-up to all of them from a single composer. Threads that are working queue it or take it now, following your follow-up setting.",
  "experiments.bbHarness.label": "bb harness",
  "experiments.bbHarness.description":
    "An agent that runs inside the aina server and reaches your machines through its tools, so a thread needs no project and no machine to start. Adds bb harness to the model picker; sign in to a model provider under Settings → Plugins → bb harness. While this is off, bb harness threads can be read but not continued.",
  "experiments.mcpGateway.label": "MCP connections",
  "experiments.mcpGateway.description":
    "Connect an MCP server to aina once and its tools are there for agents. Manage connections with bb mcp-gateway; header values such as API keys are stored encrypted on this server and are never shown again.",
  "experiments.sidebarPagination.label": "Sidebar pagination",
  "experiments.sidebarPagination.description":
    "Load the Custom thread list in pages on desktop and mobile when using default sorting and grouping. Pinned threads are always shown.",
  "experiments.sessionAutoSync.label": "Session auto-sync",
  "experiments.sessionAutoSync.description":
    "Keep imported conversations up to date while you continue them in the agent's own app. aina watches the agent's conversation folders and appends new turns to the imported thread. When off, sync an imported thread from its header or with bb provider import sync.",
  "experiments.serverMove.label": "Server move",
  "experiments.serverMove.description":
    "Move the aina server to another machine from Settings → Machines, and export or import server data with bb server.",

  "community.helpTitle": "Help",
  "community.setupGuideLabel": "Setup guide",
  "community.setupGuideDescription":
    "Walk through connecting an agent, adding projects, plugins, and devices again.",
  "community.showSetupGuide": "Show setup guide",
  "community.reportBugLabel": "Report a bug",
  "community.reportBugDescription":
    "Open a GitHub issue to report a bug or request a feature.",
  "community.communityTitle": "Community",
  "community.discordDescription":
    "Join the server for support, feedback, and announcements.",
  "community.joinDiscord": "Join Discord",
  "community.githubDescription":
    "Source code, issues, and releases for the aina project.",
  "community.viewOnGithub": "View on GitHub",
} as const;

export type SettingsMessages = Record<
  keyof typeof EN_SETTINGS_MESSAGES,
  string
>;

export const settingsI18n = createI18nNamespace(
  SETTINGS_NAMESPACE,
  EN_SETTINGS_MESSAGES,
);
