import { ApplicationLinkApprovalsSettings } from "@/components/settings/ApplicationLinkApprovalsSettings";
import { useOpenNewThread } from "@/hooks/useOpenNewThread";
import { MobileAppSection } from "@/components/settings/MobileAppSection";
import { DevicesSettingsSection } from "@/components/settings/DevicesSettingsSection";
import { MachineEnvironmentSettings } from "@/components/settings/MachineEnvironmentSettings";
import { MachineAccessSettings } from "@/components/settings/MachineAccessSettings";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Navigate, useLocation, matchPath } from "react-router-dom";
import "@bb/shared-ui/icon-extended";
import {
  SUPPORTED_LOCALES,
  builtInThemes,
  defaultAppSettings,
  defaultAppTheme,
  defaultExperiments,
  earlyAdopterExperiments,
  experimentKeys,
  getLocaleDefinition,
  managedBranchPrefixSchema,
  type AppLocalePreference,
  type AppTheme,
  type ExperimentKey,
  type Experiments,
  type FaviconColorPreference,
  type PluginThemeMeta,
  type Host,
} from "@bb/domain";
import type {
  WorkspaceOpenTarget,
  WorkspaceOpenTargetId,
} from "@bb/host-daemon-contract";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { Input } from "@bb/shared-ui/input";
import { Switch } from "@bb/shared-ui/switch";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { PageShell } from "@/components/ui/page-shell.js";
import {
  SettingsSection,
  SettingsWithControl,
} from "@bb/shared-ui/settings-section";
import { WorkspaceOpenTargetIcon } from "@/components/workspace-open-target/WorkspaceOpenTargetIcon";
import {
  setPreferredTheme,
  useThemePreference,
  type ThemePreference,
} from "@/hooks/useTheme";
import { useHostDaemon, useLocalHostDaemonAccess } from "@/hooks/useHostDaemon";
import { useAppThemePreview } from "@/hooks/useAppThemePreview";
import { ProvidersSettingsSection } from "@/components/settings/ProvidersSettingsSection";
import { SidebarFooterSettings } from "@/components/settings/SidebarFooterSettings";
import {
  MarkdownRendererChoicesSection,
  FileOpenerChoicesSection,
  PluginSlotChoiceRows,
} from "@/components/settings/PluginChoiceSettings";
import { SplitDimmingSetting } from "@/components/settings/SplitDimmingSetting";
import { ProviderIconColorSetting } from "@/components/settings/ProviderIconColorSetting";
import { ThreadHeaderStyleSetting } from "@/components/settings/ThreadHeaderStyleSetting";
import { useSettingsNavState } from "@/components/settings/settings-nav";
import {
  SettingsPage,
  settingsPageOwnsHeader,
} from "@/components/settings/SettingsPage";
import { useRevealSettingsSearchTarget } from "@/components/settings/useRevealSettingsSearchTarget";
import { PluginsOverview } from "@/components/plugin/PluginsOverview";
import { PluginDetailPaneView } from "@/views/ToolsView";
import { SETTINGS_PLUGIN_ROUTE_PATH } from "@/lib/route-paths";
import { PluginSettingsPage } from "@/components/plugin/PluginSettings";
import { VoiceInputSettingsSection } from "@/components/settings/VoiceInputSettingsSection";
import { AiServicesSettingsSection } from "@/components/settings/AiServicesSettingsSection";
import { CommunitySettingsSection } from "@/components/settings/CommunitySettingsSection";
import { UpdatesSettingsSection } from "@/components/settings/UpdatesSettingsSection";
import { KeyboardSettingsSection } from "@/components/settings/KeyboardSettingsSection";
import { BrowserSettingsSection } from "@/components/settings/BrowserSettingsSection";
import { MachinesSettingsSection } from "@/components/settings/MachinesSettingsSection";
import { ProjectsSettingsSection } from "@/components/settings/ProjectsSettingsSection";
import { ArchivedThreadsSettingsSection } from "@/components/settings/ArchivedThreadsSettingsSection";
import { CliCommandSettingsSection } from "@/components/settings/CliCommandSettingsSection";
import { CliSkillsSettingsSection } from "@/components/settings/CliSkillsSettingsSection";
import { MarketplacesSettingsSection } from "@/components/settings/MarketplacesSettingsSection";
import { useUpdateGeneralSettings } from "@/hooks/mutations/settings-mutations";
import {
  useUpdateAppearance,
  useUpdateExperiments,
} from "@/hooks/mutations/settings-page-mutations";
import { useSystemConfig } from "@/hooks/queries/system-queries";
import { useWorkspaceOpenTargets } from "@/hooks/useWorkspaceOpenTargets";
import { useHosts } from "@/hooks/queries/host-queries";
import { useBrowserSshHosts, isValidSshHost } from "@/lib/browser-ssh-hosts";
import { useIsDesktopLocalServerActive } from "@/hooks/useServerChoices";
import { isDesktopBrowserAvailable } from "@/lib/bb-desktop";
import { showMutationErrorToast } from "@/lib/mutation-errors";
import {
  FAVICON_COLOR_VALUES,
  getFaviconGlyphHref,
} from "@/lib/favicon-color-preference";
import { useOpenLinksInAppBrowserPreference } from "@/lib/in-app-browser-link-preference";
import { useRewriteLocalhostLinksPreference } from "@/lib/localhost-link-rewrite-preference";
import { localhostLinkRewriteDescription } from "@/lib/localhost-link-rewrite-description";
import { SETTINGS_ROUTE_PATH } from "@/lib/route-paths";
import { useNavigateToThreadAfterCreatePreference } from "@/lib/root-compose-create-preference";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  resolvePreferredWorkspaceOpenTarget,
  supportsWorkspaceOpenTargetCapability,
  useFileOpenTargetPreference,
  useWorkspaceOpenTargetPreference,
  type StoredWorkspaceOpenTargetPreference,
  type WorkspaceOpenTargetCapability,
} from "@/lib/workspace-open-target-preference";
import { getWorkspaceOpenTargetFallbackLabel } from "@/components/workspace-open-target/workspace-open-target-display";
import type { LocalHostDaemonAccessState } from "@/lib/local-host-daemon-access";
import {
  getSystemResolvedLocale,
  setPreferredLocale,
  useLocalePreference,
  useUpdateAppLocale,
} from "@/hooks/useAppLocale";
import { useNamespaceI18n, createAppI18n } from "@/lib/i18n/create-namespace";
import { settingsI18n } from "@/lib/i18n/settings-messages";
import { openUrlInExternalBrowser } from "@/lib/url-open-routing";
import { isNonImeKey } from "@bb/shared-ui/lib/ime-keyboard";

const sshHostsSettingsI18n = createAppI18n("views-settings-view", {
  en: {
    title: "VS Code over SSH",
    description:
      "Enter a Host alias from this computer’s SSH config. Requires VS Code and Remote-SSH. Saved only in this browser.",
    hostAria: "{name} SSH Host",
    save: "Save",
    clear: "Clear",
  },
});

const LOCAL_EDITOR_INTEGRATION_DOCS_URL =
  "https://github.com/get-bb/bb/blob/main/docs/multiple-devices.md#open-bb-from-another-browser";

interface LocalOpenTargetPreferenceDefinition {
  anchor: string;
  capability: WorkspaceOpenTargetCapability;
  emptyDescription: string;
  label: string;
}

interface LocalOpenTargetPreferenceControlProps {
  definition: LocalOpenTargetPreferenceDefinition;
  onTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  preferredTargetId: StoredWorkspaceOpenTargetPreference;
  targets: WorkspaceOpenTarget[];
}

export interface LocalOpenTargetSettingsSectionProps {
  accessState: LocalHostDaemonAccessState;
  directoryTargetId: StoredWorkspaceOpenTargetPreference;
  fileTargetId: StoredWorkspaceOpenTargetPreference;
  hasDaemon: boolean;
  hosts?: readonly Host[];
  onDirectoryTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  onFileTargetChange: (targetId: WorkspaceOpenTargetId) => void;
  onRequestAccess: () => Promise<boolean>;
  targets: WorkspaceOpenTarget[];
}

interface FaviconColorSettingsControlProps {
  disabled: boolean;
  faviconColor: FaviconColorPreference;
  onFaviconColorChange: (faviconColor: FaviconColorPreference) => void;
}

interface AppearanceSettingsSectionProps {
  appearance: AppTheme;
  appearanceDisabled: boolean;
  customThemes: readonly string[];
  pluginThemes: readonly PluginThemeMeta[];
  faviconColor: FaviconColorPreference;
  onAppearanceThemeChange: (themeId: string) => void;
  onAppearanceThemePrefetch: (themeIds: readonly string[]) => void;
  onAppearanceThemePreview: (themeId: string | null) => void;
  onCreatePalette: () => void;
  onFaviconColorChange: (faviconColor: FaviconColorPreference) => void;
  onThemePreferenceChange: (themePreference: ThemePreference) => void;
  themePreference: ThemePreference;
}

interface GeneralSettingsSectionProps {
  localePreference?: AppLocalePreference;
  onLocalePreferenceChange?: (localePreference: AppLocalePreference) => void;
  confirmDesktopQuit: boolean;
  desktopQuitConfirmationAvailable: boolean;
  onConfirmDesktopQuitChange: (enabled: boolean) => void;
  confirmThreadArchive: boolean;
  onConfirmThreadArchiveChange: (enabled: boolean) => void;
  keepHistoryAfterContextClear: boolean;
  onKeepHistoryAfterContextClearChange: (enabled: boolean) => void;
  resumeThreadsAfterRestart: boolean;
  onResumeThreadsAfterRestartChange: (enabled: boolean) => void;
  summarizeShellCommands: boolean;
  onSummarizeShellCommandsChange: (enabled: boolean) => void;
  desktopBrowserAvailable: boolean;
  generalSettingsDisabled: boolean;
  managedBranchPrefix: string;
  navigateToThreadAfterCreate: boolean;
  onManagedBranchPrefixChange: (prefix: string) => Promise<void> | void;
  onNavigateToThreadAfterCreateChange: (enabled: boolean) => void;
  onOpenLinksInAppBrowserChange: (enabled: boolean) => void;
  onRewriteLocalhostLinksChange: (enabled: boolean) => void;
  onSteerActiveThreadOnEnterChange: (enabled: boolean) => void;
  onTerminalCopyOnSelectChange: (enabled: boolean) => void;
  terminalCopyOnSelect: boolean;
  openLinksInAppBrowser: boolean;
  rewriteLocalhostLinks: boolean;
  steerActiveThreadOnEnter: boolean;
}

interface PrivacySettingsSectionProps {
  onStreamerModeChange: (enabled: boolean) => void;
  streamerMode: boolean;
  telemetryEnabled: boolean;
  onTelemetryEnabledChange: (enabled: boolean) => void;
  disabled: boolean;
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}

function appPaletteLabel(
  appearance: AppTheme,
  pluginThemes: readonly PluginThemeMeta[],
): string {
  const meta = builtInThemes.find((entry) => entry.id === appearance.themeId);
  return (
    meta?.name ??
    pluginThemes.find((entry) => entry.id === appearance.themeId)?.name ??
    appearance.themeId
  );
}

interface ExperimentsSettingsSectionProps {
  performanceDiagnosticsAvailable: boolean;
  disabled: boolean;
  earlyAdopter: boolean;
  onEarlyAdopterChange: (enabled: boolean) => void;
  experiments: Experiments;
  onExperimentChange: (key: ExperimentKey, enabled: boolean) => void;
}

const THEME_PREFERENCE_VALUES: readonly ThemePreference[] = [
  "system",
  "light",
  "dark",
];

const FAVICON_COLOR_PREFERENCE_VALUES: readonly FaviconColorPreference[] = [
  "default",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
];

const SETTINGS_DROPDOWN_TRIGGER_CLASS =
  "h-7 w-full justify-between border-border/60 bg-card px-2 text-xs @min-[36rem]/settings:w-36";
const SETTINGS_DROPDOWN_CONTENT_CLASS =
  "min-w-[var(--radix-dropdown-menu-trigger-width)]";

const CREATE_CUSTOM_PALETTE_PROMPT =
  "Create a custom aina palette. First run `bb theme dir` to find the custom theme directory. Ask me for the palette name and visual direction, then create `<theme-dir>/<name>/theme.css` with light and dark theme variables compatible with aina's theme tokens.";

interface PaletteMenuItemProps {
  active: boolean;
  children: ReactNode;
  onPreview: (themeId: string | null) => void;
  onSelect: (themeId: string) => void;
  themeId: string;
}

function PaletteMenuItem({
  active,
  children,
  onPreview,
  onSelect,
  themeId,
}: PaletteMenuItemProps) {
  return (
    <DropdownMenuItem
      onFocus={() => onPreview(themeId)}
      onBlur={() => onPreview(null)}
      onSelect={() => onSelect(themeId)}
    >
      {children}
      <Icon
        name="Check"
        className={cn(
          "ml-auto",
          !active && "opacity-0",
          COARSE_POINTER_ICON_SIZE_CLASS,
        )}
      />
    </DropdownMenuItem>
  );
}

function FaviconColorPreview({ value }: { value: FaviconColorPreference }) {
  return (
    <span
      aria-hidden
      className={cn("size-4 shrink-0", value === "default" && "bg-foreground")}
      style={{
        mask: `url("${getFaviconGlyphHref()}") center / contain no-repeat`,
        ...(value === "default"
          ? undefined
          : { backgroundColor: FAVICON_COLOR_VALUES[value] }),
      }}
    />
  );
}

function FaviconColorSettingsControl({
  disabled,
  faviconColor,
  onFaviconColorChange,
}: FaviconColorSettingsControlProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  return (
    <SettingsWithControl
      anchor="Favicon color"
      label={t("appearance.faviconLabel")}
      description={t("appearance.faviconDescription")}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            aria-label={t("appearance.faviconLabel")}
            disabled={disabled}
          >
            <span className="flex min-w-0 items-center gap-2">
              <FaviconColorPreview value={faviconColor} />
              <span className="min-w-0 truncate">
                {t(`appearance.color.${faviconColor}`)}
              </span>
            </span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {FAVICON_COLOR_PREFERENCE_VALUES.map((value) => (
            <DropdownMenuItem
              key={value}
              onSelect={() => onFaviconColorChange(value)}
            >
              <FaviconColorPreview value={value} />
              {t(`appearance.color.${value}`)}
              <Icon
                name="Check"
                className={cn(
                  "ml-auto",
                  faviconColor !== value && "opacity-0",
                  COARSE_POINTER_ICON_SIZE_CLASS,
                )}
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}

function LocalOpenTargetPreferenceControl({
  definition,
  onTargetChange,
  preferredTargetId,
  targets,
  unavailableLabel,
}: LocalOpenTargetPreferenceControlProps & { unavailableLabel: string }) {
  const compatibleTargets = useMemo(
    () =>
      targets.filter((target) =>
        supportsWorkspaceOpenTargetCapability({
          capability: definition.capability,
          target,
        }),
      ),
    [definition.capability, targets],
  );
  const resolvedTarget = useMemo(
    () =>
      resolvePreferredWorkspaceOpenTarget({
        capability: definition.capability,
        preferredTargetId,
        targets,
      }),
    [definition.capability, preferredTargetId, targets],
  );
  const unavailableMessage =
    compatibleTargets.length === 0 ? definition.emptyDescription : null;
  const selectedTargetId = resolvedTarget?.id ?? preferredTargetId;
  const buttonLabel =
    resolvedTarget?.label ??
    (preferredTargetId
      ? getWorkspaceOpenTargetFallbackLabel(preferredTargetId)
      : unavailableLabel);

  return (
    <SettingsWithControl anchor={definition.anchor} label={definition.label}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
            aria-label={definition.label}
          >
            <span className="flex min-w-0 items-center gap-2">
              {selectedTargetId ? (
                <WorkspaceOpenTargetIcon
                  {...(resolvedTarget
                    ? { target: resolvedTarget }
                    : { targetId: selectedTargetId })}
                  className="size-5"
                />
              ) : null}
              <span className="min-w-0 truncate">{buttonLabel}</span>
            </span>
            <Icon
              name="ChevronDown"
              className="size-3.5 text-muted-foreground"
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className={SETTINGS_DROPDOWN_CONTENT_CLASS}
        >
          {unavailableMessage ? (
            <div
              role="note"
              className="px-2 py-[0.3125rem] text-xs leading-snug text-foreground"
            >
              {unavailableMessage}
            </div>
          ) : (
            compatibleTargets.map((target) => (
              <DropdownMenuItem
                key={target.id}
                onSelect={() => onTargetChange(target.id)}
              >
                <WorkspaceOpenTargetIcon target={target} className="size-5" />
                <span className="min-w-0 truncate">{target.label}</span>
                <Icon
                  name="Check"
                  className={cn(
                    "ml-auto",
                    resolvedTarget?.id !== target.id && "opacity-0",
                    COARSE_POINTER_ICON_SIZE_CLASS,
                  )}
                />
              </DropdownMenuItem>
            ))
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsWithControl>
  );
}

async function requestLocalOpenTargetAccess(
  onRequestAccess: () => Promise<boolean>,
  setPending: (pending: boolean) => void,
  fallbackMessage: string,
): Promise<void> {
  setPending(true);
  try {
    await onRequestAccess();
  } catch (error) {
    showMutationErrorToast({
      error,
      fallbackMessage,
    });
  } finally {
    setPending(false);
  }
}

export function LocalOpenTargetSettingsSection({
  accessState,
  directoryTargetId,
  fileTargetId,
  hasDaemon,
  hosts = [],
  onDirectoryTargetChange,
  onFileTargetChange,
  onRequestAccess,
  targets,
}: LocalOpenTargetSettingsSectionProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  const { t: tSsh } = sshHostsSettingsI18n.useTranslate();
  const [accessRequestPending, setAccessRequestPending] = useState(false);
  const [sshHosts, setSshHosts] = useBrowserSshHosts();
  const sshSettings = (
    <div className="space-y-3">
      <div>
        <div className="font-medium">{tSsh("title")}</div>
        <p className="text-sm text-muted-foreground">{tSsh("description")}</p>
      </div>
      {hosts.map((host) => (
        <SshHostInput
          key={host.id}
          id={host.id}
          name={host.name}
          value={sshHosts[host.id] ?? ""}
          onSave={(alias) => {
            setSshHosts((current) => {
              const next = { ...current };
              if (alias) next[host.id] = alias;
              else delete next[host.id];
              return next;
            });
          }}
        />
      ))}
    </div>
  );

  const handleRequestAccess = () =>
    void requestLocalOpenTargetAccess(
      onRequestAccess,
      setAccessRequestPending,
      t("defaultApps.connectFailed"),
    );

  if (!hasDaemon && accessState !== "unavailable") {
    const accessDenied = accessState === "denied";
    const accessAvailable = accessState === "available";
    const descriptionText = accessDenied
      ? t("defaultApps.deniedDesc")
      : accessAvailable
        ? t("defaultApps.availableDesc")
        : t("defaultApps.promptDesc");
    const buttonLabel = accessRequestPending
      ? accessAvailable
        ? t("defaultApps.retrying")
        : t("defaultApps.enabling")
      : accessDenied
        ? t("defaultApps.blocked")
        : accessAvailable
          ? t("defaultApps.retry")
          : t("defaultApps.enable");

    return (
      <SettingsSection
        anchor="Default apps"
        title={t("defaultApps.sectionTitle")}
      >
        <div className="space-y-5">
          <SettingsWithControl
            anchor="Local editor integration"
            label={t("defaultApps.localEditorLabel")}
            description={
              <>
                {descriptionText}{" "}
                <a
                  href={LOCAL_EDITOR_INTEGRATION_DOCS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  onClick={(event) => {
                    event.preventDefault();
                    openUrlInExternalBrowser(LOCAL_EDITOR_INTEGRATION_DOCS_URL);
                  }}
                >
                  {t("defaultApps.setupGuideLink")}
                  <Icon
                    name="ExternalLink"
                    className="size-3 shrink-0"
                    aria-hidden
                  />
                </a>
              </>
            }
          >
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={accessRequestPending || accessDenied}
              onClick={handleRequestAccess}
            >
              {buttonLabel}
            </Button>
          </SettingsWithControl>
          {sshSettings}
        </div>
      </SettingsSection>
    );
  }

  const directoryDefinition: LocalOpenTargetPreferenceDefinition = {
    anchor: "Directory default",
    capability: "openDirectory",
    emptyDescription: t("defaultApps.directoryEmpty"),
    label: t("defaultApps.directoryDefault"),
  };
  const fileDefinition: LocalOpenTargetPreferenceDefinition = {
    anchor: "File default",
    capability: "openFile",
    emptyDescription: t("defaultApps.fileEmpty"),
    label: t("defaultApps.fileDefault"),
  };

  return (
    <SettingsSection
      anchor="Default apps"
      title={t("defaultApps.sectionTitle")}
    >
      <div className="space-y-5">
        {hasDaemon && (
          <LocalOpenTargetPreferenceControl
            definition={directoryDefinition}
            onTargetChange={onDirectoryTargetChange}
            preferredTargetId={directoryTargetId}
            targets={targets}
            unavailableLabel={t("defaultApps.unavailable")}
          />
        )}
        {hasDaemon && (
          <LocalOpenTargetPreferenceControl
            definition={fileDefinition}
            onTargetChange={onFileTargetChange}
            preferredTargetId={fileTargetId}
            targets={targets}
            unavailableLabel={t("defaultApps.unavailable")}
          />
        )}
        {sshSettings}
      </div>
    </SettingsSection>
  );
}

function SshHostInput({
  id,
  name,
  value,
  onSave,
}: {
  id: string;
  name: string;
  value: string;
  onSave: (alias: string) => void;
}) {
  const { t } = sshHostsSettingsI18n.useTranslate();
  const [draft, setDraft] = useState(value);
  const [previousValue, setPreviousValue] = useState(value);
  if (value !== previousValue) {
    setPreviousValue(value);
    setDraft(value);
  }
  const alias = draft.trim();
  const valid = alias === "" || isValidSshHost(alias);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="min-w-36 text-sm" htmlFor={`ssh-host-${id}`}>
        {name}
      </label>
      <Input
        id={`ssh-host-${id}`}
        aria-label={t("hostAria", { name })}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="devbox"
        aria-invalid={!valid}
        className="max-w-56"
      />
      {alias && alias !== value && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!valid}
          onClick={() => onSave(alias)}
        >
          {t("save")}
        </Button>
      )}
      {value && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onSave("")}
        >
          {t("clear")}
        </Button>
      )}
    </div>
  );
}

const DISPLAY_LANGUAGE_SETTING_ANCHOR = "Display language";
const IN_APP_BROWSER_LINK_SETTING_LABEL = "Open links in the in-app browser";
const REWRITE_LOCALHOST_LINKS_SETTING_LABEL = "Rewrite localhost links";
const NAVIGATE_TO_THREAD_AFTER_CREATE_SETTING_LABEL =
  "Navigate to threads on creation";
const DIAGNOSTIC_EVENTS_SETTING_LABEL = "Show diagnostic events";
const FOLLOW_UP_BEHAVIOR_SETTING_LABEL = "Default thread followup behavior";
const STREAMER_MODE_SETTING_LABEL = "Streamer mode";
const MANAGED_BRANCH_PREFIX_SETTING_LABEL = "New branch prefix";
const MANAGED_BRANCH_PREFIX_EXAMPLE_SLUG = "fix-login-flow-thr_ab12cd34ef";

interface ManagedBranchPrefixSettingProps {
  disabled: boolean;
  onChange: (prefix: string) => Promise<void> | void;
  value: string;
}

function ManagedBranchPrefixSetting({
  disabled,
  onChange,
  value,
}: ManagedBranchPrefixSettingProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  const [draft, setDraft] = useState(value);
  const [committedValue, setCommittedValue] = useState(value);
  if (value !== committedValue) {
    setCommittedValue(value);
    setDraft(value);
  }

  const valid = managedBranchPrefixSchema.safeParse(draft).success;
  const commit = () => {
    if (!valid) {
      setDraft(value);
      return;
    }
    if (draft !== value) {
      void Promise.resolve(onChange(draft)).catch(() => setDraft(value));
    }
  };
  const localizedLabel = t("git.branchPrefixLabel");

  return (
    <SettingsWithControl
      anchor={MANAGED_BRANCH_PREFIX_SETTING_LABEL}
      label={localizedLabel}
      description={
        valid ? (
          t("git.branchPrefixDescription", {
            example: `${draft}${MANAGED_BRANCH_PREFIX_EXAMPLE_SLUG}`,
          })
        ) : (
          <span className="text-destructive" role="alert">
            {t("git.branchPrefixInvalid")}
          </span>
        )
      }
      controlPlacement="below"
    >
      <Input
        value={draft}
        aria-label={localizedLabel}
        aria-invalid={!valid}
        disabled={disabled}
        placeholder={t("git.branchPrefixPlaceholder")}
        className={cn(
          "h-8 font-mono text-xs",
          !valid && "border-destructive focus-visible:ring-destructive",
        )}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (isNonImeKey(event, "Enter")) {
            event.preventDefault();
            commit();
          }
          if (isNonImeKey(event, "Escape")) {
            event.preventDefault();
            setDraft(value);
          }
        }}
      />
    </SettingsWithControl>
  );
}

export function AppearanceSettingsSection({
  appearance,
  appearanceDisabled,
  customThemes,
  pluginThemes,
  faviconColor,
  onAppearanceThemeChange,
  onAppearanceThemePrefetch,
  onAppearanceThemePreview,
  onFaviconColorChange,
  onCreatePalette,
  onThemePreferenceChange,
  themePreference,
}: AppearanceSettingsSectionProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  const themeLabel = (pref: ThemePreference): string =>
    pref === "dark"
      ? t("appearance.themeDark")
      : pref === "light"
        ? t("appearance.themeLight")
        : t("appearance.themeSystem");
  const paletteSelectedRef = useRef(false);
  const previewPalette = (themeId: string | null) => {
    if (themeId === null && paletteSelectedRef.current) return;
    onAppearanceThemePreview(themeId);
  };
  const selectPalette = (themeId: string) => {
    paletteSelectedRef.current = true;
    onAppearanceThemeChange(themeId);
  };
  return (
    <>
      <SettingsSection anchor="Theme" title={t("appearance.themeSection")}>
        <div className="space-y-5">
          <SettingsWithControl
            anchor="Theme"
            label={t("appearance.themeLabel")}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                  aria-label={t("appearance.themeLabel")}
                >
                  {themeLabel(themePreference)}
                  <Icon
                    name="ChevronDown"
                    className="size-3.5 text-muted-foreground"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={SETTINGS_DROPDOWN_CONTENT_CLASS}
              >
                {THEME_PREFERENCE_VALUES.map((value) => (
                  <DropdownMenuItem
                    key={value}
                    onSelect={() => onThemePreferenceChange(value)}
                  >
                    {themeLabel(value)}
                    <Icon
                      name="Check"
                      className={cn(
                        "ml-auto",
                        themePreference !== value && "opacity-0",
                        COARSE_POINTER_ICON_SIZE_CLASS,
                      )}
                    />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsWithControl>

          <SettingsWithControl
            anchor="Palette"
            label={t("appearance.paletteLabel")}
            description={t("appearance.paletteDescription")}
          >
            <DropdownMenu
              onOpenChange={(open) => {
                if (open) {
                  paletteSelectedRef.current = false;
                  onAppearanceThemePrefetch([
                    ...builtInThemes.map((entry) => entry.id),
                    ...customThemes,
                    ...pluginThemes.map((theme) => theme.id),
                  ]);
                  return;
                }
                previewPalette(null);
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
                  aria-label={t("appearance.paletteLabel")}
                  disabled={appearanceDisabled}
                >
                  <span className="min-w-0 truncate">
                    {appPaletteLabel(appearance, pluginThemes)}
                  </span>
                  <Icon
                    name="ChevronDown"
                    className="size-3.5 text-muted-foreground"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={SETTINGS_DROPDOWN_CONTENT_CLASS}
              >
                {builtInThemes.map((entry) => (
                  <PaletteMenuItem
                    key={entry.id}
                    themeId={entry.id}
                    active={appearance.themeId === entry.id}
                    onPreview={previewPalette}
                    onSelect={selectPalette}
                  >
                    {entry.name}
                  </PaletteMenuItem>
                ))}
                {customThemes.map((name) => (
                  <PaletteMenuItem
                    key={`custom:${name}`}
                    themeId={name}
                    active={appearance.themeId === name}
                    onPreview={previewPalette}
                    onSelect={selectPalette}
                  >
                    {name}
                  </PaletteMenuItem>
                ))}
                {pluginThemes.map((theme) => (
                  <PaletteMenuItem
                    key={theme.id}
                    themeId={theme.id}
                    active={appearance.themeId === theme.id}
                    onPreview={previewPalette}
                    onSelect={selectPalette}
                  >
                    {theme.name}
                    <span className="text-muted-foreground">
                      ({theme.pluginId})
                    </span>
                  </PaletteMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onCreatePalette}>
                  <Icon
                    name="Plus"
                    className={COARSE_POINTER_ICON_SIZE_CLASS}
                  />
                  {t("appearance.createPalette")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsWithControl>

          <FaviconColorSettingsControl
            disabled={appearanceDisabled}
            faviconColor={faviconColor}
            onFaviconColorChange={onFaviconColorChange}
          />

          <ProviderIconColorSetting />
          <ThreadHeaderStyleSetting />
        </div>
      </SettingsSection>
      <SettingsSection
        anchor="Interface"
        title={t("appearance.interfaceSection")}
      >
        <div className="space-y-5">
          <SplitDimmingSetting />
          <PluginSlotChoiceRows />
          <SidebarFooterSettings />
        </div>
      </SettingsSection>
      <MarkdownRendererChoicesSection />
    </>
  );
}

export function GeneralSettingsSection({
  localePreference,
  onLocalePreferenceChange,
  confirmDesktopQuit,
  desktopQuitConfirmationAvailable,
  onConfirmDesktopQuitChange,
  confirmThreadArchive,
  onConfirmThreadArchiveChange,
  keepHistoryAfterContextClear,
  onKeepHistoryAfterContextClearChange,
  summarizeShellCommands,
  onSummarizeShellCommandsChange,
  resumeThreadsAfterRestart,
  onResumeThreadsAfterRestartChange,
  desktopBrowserAvailable,
  generalSettingsDisabled,
  managedBranchPrefix,
  navigateToThreadAfterCreate,
  onManagedBranchPrefixChange,
  onNavigateToThreadAfterCreateChange,
  onOpenLinksInAppBrowserChange,
  onRewriteLocalhostLinksChange,
  onSteerActiveThreadOnEnterChange,
  onTerminalCopyOnSelectChange,
  terminalCopyOnSelect,
  openLinksInAppBrowser,
  rewriteLocalhostLinks,
  steerActiveThreadOnEnter,
}: GeneralSettingsSectionProps) {
  const { locale, t } = useNamespaceI18n(settingsI18n);
  const storedLocalePreference = useLocalePreference();
  const activeLocalePreference = localePreference ?? storedLocalePreference;
  const handleLocaleChange = onLocalePreferenceChange ?? setPreferredLocale;
  const systemLocaleDef = getLocaleDefinition(getSystemResolvedLocale());
  const activeLocaleLabel =
    activeLocalePreference === "system"
      ? t("language.system", { language: systemLocaleDef.nativeLabel })
      : getLocaleDefinition(activeLocalePreference).nativeLabel;
  const followUpOptions = [
    {
      steerOnEnter: false,
      label: t("threads.queue"),
      description: t("threads.queueDescription"),
    },
    {
      steerOnEnter: true,
      label: t("threads.steer"),
      description: t("threads.steerDescription"),
    },
  ] as const;
  const localhostRewriteDescription = localhostLinkRewriteDescription(
    typeof window === "undefined" ? undefined : window.location.hostname,
    locale,
  );
  return (
    <>
      <SettingsSection anchor="Language" title={t("language.sectionTitle")}>
        <div className="space-y-5">
          <SettingsWithControl
            anchor={DISPLAY_LANGUAGE_SETTING_ANCHOR}
            label={t("language.label")}
            description={t("language.description")}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    SETTINGS_DROPDOWN_TRIGGER_CLASS,
                    "@min-[36rem]/settings:w-44",
                  )}
                  aria-label={t("language.label")}
                >
                  <span className="min-w-0 truncate">{activeLocaleLabel}</span>
                  <Icon
                    name="ChevronDown"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={cn(SETTINGS_DROPDOWN_CONTENT_CLASS, "max-w-72")}
              >
                <DropdownMenuItem
                  className="items-start"
                  onSelect={() => handleLocaleChange("system")}
                >
                  <span className="min-w-0">
                    <span className="block">
                      {t("language.system", {
                        language: systemLocaleDef.nativeLabel,
                      })}
                    </span>
                    <span className="block text-2xs leading-snug text-subtle-foreground">
                      {t("language.systemDescription")}
                    </span>
                  </span>
                  <Icon
                    name="Check"
                    className={cn(
                      "ml-auto",
                      activeLocalePreference !== "system" && "opacity-0",
                      COARSE_POINTER_ICON_SIZE_CLASS,
                    )}
                  />
                </DropdownMenuItem>
                {SUPPORTED_LOCALES.map((localeEntry) => (
                  <DropdownMenuItem
                    key={localeEntry.id}
                    onSelect={() => handleLocaleChange(localeEntry.id)}
                  >
                    <span className="min-w-0 truncate">
                      {localeEntry.nativeLabel}
                    </span>
                    <Icon
                      name="Check"
                      className={cn(
                        "ml-auto",
                        activeLocalePreference !== localeEntry.id &&
                          "opacity-0",
                        COARSE_POINTER_ICON_SIZE_CLASS,
                      )}
                    />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsWithControl>
        </div>
      </SettingsSection>
      <SettingsSection anchor="Threads" title={t("threads.sectionTitle")}>
        <div className="space-y-5">
          <SettingsWithControl
            anchor={NAVIGATE_TO_THREAD_AFTER_CREATE_SETTING_LABEL}
            label={t("threads.navigateAfterCreate")}
          >
            <Switch
              checked={navigateToThreadAfterCreate}
              onCheckedChange={onNavigateToThreadAfterCreateChange}
              aria-label={t("threads.navigateAfterCreate")}
            />
          </SettingsWithControl>

          <SettingsWithControl
            anchor={FOLLOW_UP_BEHAVIOR_SETTING_LABEL}
            label={t("threads.followUpLabel")}
            description={t("threads.followUpDescription")}
          >
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    SETTINGS_DROPDOWN_TRIGGER_CLASS,
                    "@min-[36rem]/settings:w-44",
                  )}
                  disabled={generalSettingsDisabled}
                  aria-label={t("threads.followUpLabel")}
                >
                  <span className="min-w-0 truncate">
                    {steerActiveThreadOnEnter
                      ? t("threads.steer")
                      : t("threads.queue")}
                  </span>
                  <Icon
                    name="ChevronDown"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className={cn(SETTINGS_DROPDOWN_CONTENT_CLASS, "max-w-72")}
              >
                {followUpOptions.map((option) => (
                  <DropdownMenuItem
                    key={String(option.steerOnEnter)}
                    className="items-start"
                    onSelect={() =>
                      onSteerActiveThreadOnEnterChange(option.steerOnEnter)
                    }
                  >
                    <span className="min-w-0">
                      <span className="block">{option.label}</span>
                      <span className="block text-2xs leading-snug text-subtle-foreground">
                        {option.description}
                      </span>
                    </span>
                    <Icon
                      name="Check"
                      className={cn(
                        "ml-auto",
                        steerActiveThreadOnEnter !== option.steerOnEnter &&
                          "opacity-0",
                        COARSE_POINTER_ICON_SIZE_CLASS,
                      )}
                    />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsWithControl>

          {desktopQuitConfirmationAvailable ? (
            <SettingsWithControl
              anchor="Ask before quitting"
              label={t("threads.askBeforeQuitting")}
              description={t("threads.askBeforeQuittingDescription")}
            >
              <Switch
                checked={confirmDesktopQuit}
                disabled={generalSettingsDisabled}
                onCheckedChange={onConfirmDesktopQuitChange}
                aria-label={t("threads.askBeforeQuitting")}
              />
            </SettingsWithControl>
          ) : null}

          <SettingsWithControl
            anchor="Thread archive confirmation"
            label={t("threads.archiveConfirmation")}
            description={t("threads.archiveConfirmationDescription")}
          >
            <Switch
              checked={confirmThreadArchive}
              disabled={generalSettingsDisabled}
              onCheckedChange={onConfirmThreadArchiveChange}
              aria-label={t("threads.archiveConfirmation")}
            />
          </SettingsWithControl>

          <SettingsWithControl
            anchor="Show messages from before a context clear"
            label={t("threads.keepHistoryAfterClear")}
            description={t("threads.keepHistoryAfterClearDescription")}
          >
            <Switch
              checked={keepHistoryAfterContextClear}
              disabled={generalSettingsDisabled}
              onCheckedChange={onKeepHistoryAfterContextClearChange}
              aria-label={t("threads.keepHistoryAfterClear")}
            />
          </SettingsWithControl>

          <SettingsWithControl
            anchor="Resume interrupted threads after a restart"
            label={t("threads.resumeAfterRestart")}
            description={t("threads.resumeAfterRestartDescription")}
          >
            <Switch
              checked={resumeThreadsAfterRestart}
              disabled={generalSettingsDisabled}
              onCheckedChange={onResumeThreadsAfterRestartChange}
              aria-label={t("threads.resumeAfterRestart")}
            />
          </SettingsWithControl>

          <SettingsWithControl
            anchor="Summarize shell commands"
            label={t("threads.summarizeShell")}
            description={t("threads.summarizeShellDescription")}
          >
            <Switch
              checked={summarizeShellCommands}
              disabled={generalSettingsDisabled}
              onCheckedChange={onSummarizeShellCommandsChange}
              aria-label={t("threads.summarizeShell")}
            />
          </SettingsWithControl>
        </div>
      </SettingsSection>
      <SettingsSection anchor="Links" title={t("links.sectionTitle")}>
        <div className="space-y-5">
          {desktopBrowserAvailable ? (
            <SettingsWithControl
              anchor={IN_APP_BROWSER_LINK_SETTING_LABEL}
              label={t("links.openInAppBrowser")}
              description={t("links.openInAppBrowserDescription")}
            >
              <Switch
                checked={openLinksInAppBrowser}
                onCheckedChange={onOpenLinksInAppBrowserChange}
                aria-label={t("links.openInAppBrowser")}
              />
            </SettingsWithControl>
          ) : null}

          {localhostRewriteDescription !== null ? (
            <SettingsWithControl
              anchor={REWRITE_LOCALHOST_LINKS_SETTING_LABEL}
              label={t("links.rewriteLocalhost")}
              description={
                <span className="break-words [overflow-wrap:anywhere]">
                  {localhostRewriteDescription}
                </span>
              }
            >
              <Switch
                checked={rewriteLocalhostLinks}
                onCheckedChange={onRewriteLocalhostLinksChange}
                aria-label={t("links.rewriteLocalhost")}
              />
            </SettingsWithControl>
          ) : null}
          <ApplicationLinkApprovalsSettings />
        </div>
      </SettingsSection>
      <SettingsSection anchor="Terminals" title={t("terminals.sectionTitle")}>
        <SettingsWithControl
          anchor="Copy on select"
          label={t("terminals.copyOnSelect")}
          description={t("terminals.copyOnSelectDescription")}
        >
          <Switch
            checked={terminalCopyOnSelect}
            disabled={generalSettingsDisabled}
            onCheckedChange={onTerminalCopyOnSelectChange}
            aria-label={t("terminals.copyOnSelect")}
          />
        </SettingsWithControl>
      </SettingsSection>
      <SettingsSection anchor="Git" title={t("git.sectionTitle")}>
        <div className="space-y-5">
          <ManagedBranchPrefixSetting
            value={managedBranchPrefix}
            disabled={generalSettingsDisabled}
            onChange={onManagedBranchPrefixChange}
          />
        </div>
      </SettingsSection>
    </>
  );
}

export function PrivacySettingsSection({
  disabled,
  enabled,
  onEnabledChange,
  streamerMode,
  onStreamerModeChange,
  telemetryEnabled,
  onTelemetryEnabledChange,
}: PrivacySettingsSectionProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  return (
    <SettingsSection
      anchor="Privacy & diagnostics"
      title={t("privacy.sectionTitle")}
    >
      <div className="space-y-5">
        <SettingsWithControl
          anchor={STREAMER_MODE_SETTING_LABEL}
          label={t("privacy.streamerMode")}
          description={t("privacy.streamerModeDescription")}
        >
          <Switch
            checked={streamerMode}
            disabled={disabled}
            onCheckedChange={onStreamerModeChange}
            aria-label={t("privacy.streamerMode")}
          />
        </SettingsWithControl>

        <SettingsWithControl
          anchor="Share anonymous usage data"
          label={t("privacy.telemetry")}
          description={t("privacy.telemetryDescription")}
        >
          <Switch
            checked={telemetryEnabled}
            disabled={disabled}
            onCheckedChange={onTelemetryEnabledChange}
            aria-label={t("privacy.telemetry")}
          />
        </SettingsWithControl>

        <SettingsWithControl
          anchor={DIAGNOSTIC_EVENTS_SETTING_LABEL}
          label={t("privacy.diagnostics")}
          description={t("privacy.diagnosticsDescription")}
        >
          <Switch
            checked={enabled}
            disabled={disabled}
            onCheckedChange={onEnabledChange}
            aria-label={t("privacy.diagnostics")}
          />
        </SettingsWithControl>
      </div>
    </SettingsSection>
  );
}

const EXPERIMENT_DEFINITIONS: Record<
  ExperimentKey,
  { label: string; description: string }
> = {
  compactExpiredCache: {
    label: "Compact before resuming expired sessions",
    description:
      "When an idle thread holds at least 100k tokens and its prompt cache has expired, the composer offers to compact before your next send. Works with supported providers (e.g. Claude Code, Pi).",
  },
  performanceDiagnostics: {
    label: "Server performance diagnostics",
    description:
      "Collect CPU profiles and detailed performance logs while the server was launched with --perf-diagnostics. Turning this off stops collection; saved profiles remain.",
  },
  pluginUpdates: {
    label: "Plugin updates",
    description:
      "List plugins with updates on the Updates page, update them one by one or all at once, and count them in the sidebar updates badge.",
  },
  serverRoutes: {
    label: "Multiple server routes and device sign-in",
    description:
      "Machines learn every route in Settings → Machines (such as bb connect, Tailscale, the local network or your own address) and connect over the highest one in your order that answers. Adds Settings → Devices, where you sign in other browsers, phones and computers and can require sign-in, which the Local network route needs. Turning this off also turns off Require sign-in.",
  },
  inlineVisEmbedAssets: {
    label: "Show images in remote inline visualizations",
    description:
      "Inline visualizations of HTML files carry the images, stylesheets, scripts and media they reference, so those load when you use aina through bb connect. A page with many or large files takes longer to appear.",
  },
  replyToThreads: {
    label: "Reply to several threads",
    description:
      "Select threads in the sidebar and choose Reply to N threads to send one follow-up to all of them from a single composer. Threads that are working queue it or take it now, following your follow-up setting.",
  },
  bbHarness: {
    label: "bb harness",
    description:
      "An agent that runs inside the aina server and reaches your machines through its tools, so a thread needs no project and no machine to start. Adds bb harness to the model picker; sign in to a model provider under Settings → Plugins → bb harness. While this is off, bb harness threads can be read but not continued.",
  },
  mcpGateway: {
    label: "MCP connections",
    description:
      "Connect an MCP server to aina once and its tools are there for agents. Manage connections with bb mcp-gateway; header values such as API keys are stored encrypted on this server and are never shown again.",
  },
  sidebarPagination: {
    label: "Sidebar pagination",
    description:
      "Load the Custom thread list in pages on desktop and mobile when using default sorting and grouping. Pinned threads are always shown.",
  },
  sessionAutoSync: {
    label: "Session auto-sync",
    description:
      "Keep imported conversations up to date while you continue them in the agent's own app. aina watches the agent's conversation folders and appends new turns to the imported thread. When off, sync an imported thread from its header or with bb provider import sync.",
  },
  serverMove: {
    label: "Server move",
    description:
      "Move the aina server to another machine from Settings → Machines, and export or import server data with bb server.",
  },
};
export function visibleExperimentKeys(
  performanceDiagnosticsAvailable: boolean,
): ExperimentKey[] {
  return experimentKeys.filter(
    (experimentKey) =>
      experimentKey !== "performanceDiagnostics" ||
      performanceDiagnosticsAvailable,
  );
}

const EARLY_ADOPTER_LABEL = "Early adopter";

export function ExperimentsSettingsSection({
  performanceDiagnosticsAvailable,
  disabled,
  earlyAdopter,
  onEarlyAdopterChange,
  experiments,
  onExperimentChange,
}: ExperimentsSettingsSectionProps) {
  const { t } = useNamespaceI18n(settingsI18n);
  const earlyAdopterBadge = t("experiments.earlyAdopterBadge");
  return (
    <>
      <SettingsSection
        banner={
          <section
            data-settings-anchor={EARLY_ADOPTER_LABEL}
            aria-label={earlyAdopterBadge}
            className="flex scroll-mt-4 items-start gap-3 rounded-lg border border-border bg-accent px-4 py-3.5"
          >
            <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-background">
              <Icon
                name="Beaker"
                className="size-4 text-foreground"
                aria-hidden
              />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-foreground">
                {t("experiments.earlyAdopterHeading")}
              </h3>
              <p className="mt-0.5 text-xs leading-snug text-subtle-foreground">
                {t("experiments.earlyAdopterDescription")}
              </p>
            </div>
            <Switch
              checked={earlyAdopter}
              disabled={disabled}
              onCheckedChange={onEarlyAdopterChange}
              aria-label={earlyAdopterBadge}
            />
          </section>
        }
      >
        <div className="space-y-5">
          {visibleExperimentKeys(performanceDiagnosticsAvailable).map(
            (experimentKey) => {
              const definition = EXPERIMENT_DEFINITIONS[experimentKey];
              const localizedLabel = t(`experiments.${experimentKey}.label`);
              const localizedDescription = t(
                `experiments.${experimentKey}.description`,
              );
              return (
                <SettingsWithControl
                  key={experimentKey}
                  anchor={definition.label}
                  label={localizedLabel}
                  labelBadge={
                    earlyAdopterExperiments[experimentKey]
                      ? earlyAdopterBadge
                      : undefined
                  }
                  description={localizedDescription}
                >
                  <Switch
                    checked={experiments[experimentKey]}
                    disabled={disabled}
                    onCheckedChange={(enabled) =>
                      onExperimentChange(experimentKey, enabled)
                    }
                    aria-label={localizedLabel}
                  />
                </SettingsWithControl>
              );
            },
          )}
        </div>
      </SettingsSection>
    </>
  );
}

export function SettingsView() {
  const openNewThread = useOpenNewThread();
  const themePreference = useThemePreference();
  const localePreference = useLocalePreference();
  const updateAppLocale = useUpdateAppLocale();
  const systemConfigQuery = useSystemConfig();
  const { hasDaemon } = useHostDaemon();
  const { accessState, requestAccess } = useLocalHostDaemonAccess();
  const { workspaceOpenTargets } = useWorkspaceOpenTargets({
    enabled: hasDaemon,
  });
  const { data: hosts = [] } = useHosts();
  const [directoryTargetId, setDirectoryTargetId] =
    useWorkspaceOpenTargetPreference(workspaceOpenTargets);
  const [fileTargetId, setFileTargetId] =
    useFileOpenTargetPreference(workspaceOpenTargets);
  const [openLinksInAppBrowser, setOpenLinksInAppBrowser] =
    useOpenLinksInAppBrowserPreference();
  const [rewriteLocalhostLinks, setRewriteLocalhostLinks] =
    useRewriteLocalhostLinksPreference();
  const [navigateToThreadAfterCreate, setNavigateToThreadAfterCreate] =
    useNavigateToThreadAfterCreatePreference();
  const [desktopBrowserAvailable] = useState(isDesktopBrowserAvailable);
  const desktopQuitConfirmationAvailable = useIsDesktopLocalServerActive();
  const experiments = systemConfigQuery.data?.experiments ?? defaultExperiments;
  const updateExperimentsMutation = useUpdateExperiments();
  const generalSettings =
    systemConfigQuery.data?.generalSettings ?? defaultAppSettings;
  const updateGeneralSettingsMutation = useUpdateGeneralSettings();
  const appearance = systemConfigQuery.data?.appearance ?? defaultAppTheme;
  const updateAppearanceMutation = useUpdateAppearance();
  const appThemePreview = useAppThemePreview();
  const location = useLocation();
  const { activePluginId, activeSection, hasUnknownSection } =
    useSettingsNavState();
  useRevealSettingsSearchTarget();
  if (hasUnknownSection) {
    return <Navigate to={SETTINGS_ROUTE_PATH} replace />;
  }
  if (
    activeSection === "devices" &&
    systemConfigQuery.data?.experiments.serverRoutes === false
  ) {
    return <Navigate to={SETTINGS_ROUTE_PATH} replace />;
  }

  if (activeSection === "plugins") {
    const pluginId = matchPath(SETTINGS_PLUGIN_ROUTE_PATH, location.pathname)
      ?.params.pluginId;
    return (
      <div className="-mx-4 -mt-4 flex min-h-0 flex-1 flex-col overflow-hidden md:-mx-5 md:-mt-5">
        {pluginId ? (
          <PluginDetailPaneView pluginId={pluginId} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col pt-4 md:pt-5">
            <PluginsOverview mode="installed" />
          </div>
        )}
      </div>
    );
  }

  let content: ReactNode = null;
  if (activePluginId !== null) {
    content = <PluginSettingsPage pluginId={activePluginId} />;
  } else if (activeSection === "providers") {
    content = (
      <ProvidersSettingsSection
        disabled={systemConfigQuery.data === undefined}
        generalSettings={generalSettings}
        onGeneralSettingsChange={(next) =>
          updateGeneralSettingsMutation.mutateAsync(next).catch(() => undefined)
        }
      />
    );
  } else if (activeSection === "ai-services") {
    content = <AiServicesSettingsSection />;
  } else if (activeSection === "appearance") {
    content = (
      <AppearanceSettingsSection
        appearance={appearance}
        appearanceDisabled={
          systemConfigQuery.data === undefined ||
          updateAppearanceMutation.isPending
        }
        customThemes={systemConfigQuery.data?.customThemes ?? []}
        pluginThemes={systemConfigQuery.data?.pluginThemes ?? []}
        faviconColor={appearance.faviconColor}
        themePreference={themePreference}
        onAppearanceThemeChange={(themeId) =>
          updateAppearanceMutation.mutate(
            {
              themeId,
              faviconColor: appearance.faviconColor,
            },
            { onError: () => appThemePreview.previewTheme(null) },
          )
        }
        onAppearanceThemePrefetch={appThemePreview.prefetchThemes}
        onAppearanceThemePreview={appThemePreview.previewTheme}
        onCreatePalette={() =>
          openNewThread({
            focusPrompt: true,
            initialPrompt: CREATE_CUSTOM_PALETTE_PROMPT,
          })
        }
        onFaviconColorChange={(faviconColor) =>
          updateAppearanceMutation.mutate({
            themeId: appearance.themeId,
            faviconColor,
          })
        }
        onThemePreferenceChange={setPreferredTheme}
      />
    );
  } else if (activeSection === "keyboard") {
    content = <KeyboardSettingsSection />;
  } else if (activeSection === "browser") {
    content = <BrowserSettingsSection />;
  } else if (activeSection === "files") {
    content = (
      <>
        <LocalOpenTargetSettingsSection
          accessState={accessState}
          directoryTargetId={directoryTargetId}
          fileTargetId={fileTargetId}
          hasDaemon={hasDaemon}
          hosts={hosts}
          onDirectoryTargetChange={setDirectoryTargetId}
          onFileTargetChange={setFileTargetId}
          onRequestAccess={requestAccess}
          targets={workspaceOpenTargets}
        />
        <FileOpenerChoicesSection />
      </>
    );
  } else if (activeSection === "projects") {
    content = <ProjectsSettingsSection />;
  } else if (activeSection === "machines") {
    content = (
      <MachinesSettingsSection>
        <MachineAccessSettings />
      </MachinesSettingsSection>
    );
  } else if (activeSection === "environment-variables") {
    content = <MachineEnvironmentSettings />;
  } else if (activeSection === "updates") {
    content = <UpdatesSettingsSection />;
  } else if (activeSection === "mobile") {
    content = <MobileAppSection />;
  } else if (activeSection === "devices") {
    content = <DevicesSettingsSection />;
  } else if (activeSection === "experiments") {
    content = (
      <ExperimentsSettingsSection
        disabled={systemConfigQuery.data === undefined}
        earlyAdopter={generalSettings.earlyAdopter}
        onEarlyAdopterChange={(enabled) =>
          updateGeneralSettingsMutation.mutate({ earlyAdopter: enabled })
        }
        experiments={experiments}
        performanceDiagnosticsAvailable={
          systemConfigQuery.data?.performanceDiagnosticsAvailable ?? false
        }
        onExperimentChange={(key, enabled) =>
          updateExperimentsMutation.mutate({ [key]: enabled })
        }
      />
    );
  } else if (activeSection === "marketplaces") {
    content = <MarketplacesSettingsSection />;
  } else if (activeSection === "community") {
    content = (
      <CommunitySettingsSection
        setupGuideDisabled={systemConfigQuery.data === undefined}
        onReplaySetupGuide={() =>
          updateGeneralSettingsMutation.mutate({
            onboardingCompletedAt: null,
          })
        }
      />
    );
  } else if (activeSection === "archived") {
    content = <ArchivedThreadsSettingsSection />;
  } else {
    content = (
      <>
        <GeneralSettingsSection
          localePreference={localePreference}
          onLocalePreferenceChange={updateAppLocale}
          confirmDesktopQuit={generalSettings.confirmDesktopQuit}
          desktopQuitConfirmationAvailable={desktopQuitConfirmationAvailable}
          onConfirmDesktopQuitChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              confirmDesktopQuit: enabled,
            })
          }
          confirmThreadArchive={generalSettings.confirmThreadArchive}
          onConfirmThreadArchiveChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              confirmThreadArchive: enabled,
            })
          }
          keepHistoryAfterContextClear={
            generalSettings.keepHistoryAfterContextClear
          }
          onKeepHistoryAfterContextClearChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              keepHistoryAfterContextClear: enabled,
            })
          }
          resumeThreadsAfterRestart={generalSettings.resumeThreadsAfterRestart}
          onResumeThreadsAfterRestartChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              resumeThreadsAfterRestart: enabled,
            })
          }
          summarizeShellCommands={generalSettings.summarizeShellCommands}
          onSummarizeShellCommandsChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              summarizeShellCommands: enabled,
            })
          }
          desktopBrowserAvailable={desktopBrowserAvailable}
          generalSettingsDisabled={systemConfigQuery.data === undefined}
          managedBranchPrefix={generalSettings.managedBranchPrefix}
          onManagedBranchPrefixChange={async (prefix) => {
            await updateGeneralSettingsMutation.mutateAsync({
              managedBranchPrefix: prefix,
            });
          }}
          navigateToThreadAfterCreate={navigateToThreadAfterCreate}
          openLinksInAppBrowser={openLinksInAppBrowser}
          rewriteLocalhostLinks={rewriteLocalhostLinks}
          steerActiveThreadOnEnter={generalSettings.steerActiveThreadOnEnter}
          terminalCopyOnSelect={generalSettings.terminalCopyOnSelect}
          onTerminalCopyOnSelectChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              terminalCopyOnSelect: enabled,
            })
          }
          onNavigateToThreadAfterCreateChange={setNavigateToThreadAfterCreate}
          onOpenLinksInAppBrowserChange={setOpenLinksInAppBrowser}
          onRewriteLocalhostLinksChange={setRewriteLocalhostLinks}
          onSteerActiveThreadOnEnterChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              steerActiveThreadOnEnter: enabled,
            })
          }
        />
        <CliCommandSettingsSection />
        <CliSkillsSettingsSection />
        <VoiceInputSettingsSection />
        <PrivacySettingsSection
          telemetryEnabled={generalSettings.telemetryEnabled}
          onTelemetryEnabledChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              telemetryEnabled: enabled,
            })
          }
          streamerMode={generalSettings.streamerMode}
          onStreamerModeChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              streamerMode: enabled,
            })
          }
          enabled={generalSettings.showDiagnosticEvents}
          disabled={systemConfigQuery.data === undefined}
          onEnabledChange={(enabled) =>
            updateGeneralSettingsMutation.mutate({
              showDiagnosticEvents: enabled,
            })
          }
        />
      </>
    );
  }

  return (
    <PageShell contentClassName="pt-4 md:pt-5">
      <div className="mx-auto w-full max-w-3xl pb-10">
        {activeSection === null || settingsPageOwnsHeader(activeSection) ? (
          content
        ) : (
          <SettingsPage section={activeSection}>{content}</SettingsPage>
        )}
      </div>
    </PageShell>
  );
}
