import { ExpandableText } from "@bb/shared-ui/expandable-text";
import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { useState, type ReactNode } from "react";
import type { AppLocalePreference } from "@bb/domain";
import type { ExperimentalProviderIconProps } from "@get-bb/plugin-sdk/app";
import { Button } from "@bb/shared-ui/button";
import { Checkbox } from "@bb/shared-ui/checkbox";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Icon } from "@bb/shared-ui/icon";
import { CONTROL_HOVER_TRANSITION } from "@bb/shared-ui/motion";
import { ResourceBrowseGrid } from "@bb/shared-ui/resource-list";
import {
  DisclosureToggle,
  InlinePanel,
  InlineTextLink,
  SignInPanel,
  type SignInPanelVariant,
} from "@bb/shared-ui/sign-in-panel";
import {
  SETUP_GUIDE_CONTAINER_CLASS,
  SetupOptionGroup,
  SetupOptionRow,
} from "@bb/shared-ui/setup-option-row";
import { Switch } from "@bb/shared-ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  PluginAuthorByline,
  PluginCard,
} from "@/components/plugin/management/PluginCard";
import { CatalogEntryIconChip } from "@/components/plugin/management/plugin-ui";
import { terminalOutputToPlainText } from "@bb/text-utils";
import { ProviderIcon } from "@/components/plugin/ProviderIcon";
import {
  MACOS_APP_REGION_NO_DRAG_CLASS,
  MACOS_TRAFFIC_LIGHT_RESERVE_PADDING_CLASS,
  MACOS_WINDOW_DRAG_CLASS,
} from "@/lib/bb-desktop";
import {
  useNamespaceI18n,
  type TranslateFn,
} from "@/lib/i18n/create-namespace";
import {
  onboardingI18n,
  type OnboardingMessages,
} from "@/lib/i18n/onboarding-messages";
import { OnboardingStep1LanguageBar } from "./OnboardingLanguageControls";
import {
  ONBOARDING_STEPS,
  getOnboardingStepLabel,
  signInSiteName,
  type AgentSetupState,
  type AgentSignInView,
  type OnboardingStepId,
} from "./onboarding-model";
import bbLogoUrl from "../../../../../assets/bb-logo.svg";

const ONBOARDING_LIST_CLASS =
  "divide-y divide-border-hairline rounded-lg border border-border";

const CONTENT_COLUMN_CLASS =
  "mx-auto w-full max-w-150 px-4 @xl/onboarding:px-6";

interface OnboardingLayoutProps {
  step: OnboardingStepId;
  width?: "default" | "wide";
  skippedSteps?: ReadonlySet<OnboardingStepId>;
  compact?: boolean;
  reserveMacosTrafficLights?: boolean;
  title: string;
  description: ReactNode;
  children: ReactNode;
  primaryLabel: string;
  primaryDisabled?: boolean;
  primaryBusy?: boolean;
  onPrimary: () => void;
  onBack?: () => void;
  onSelectStep: (step: OnboardingStepId) => void;
}

export function OnboardingLayout({
  step,
  width = "default",
  skippedSteps,
  compact = false,
  reserveMacosTrafficLights = false,
  title,
  description,
  children,
  primaryLabel,
  primaryDisabled = false,
  primaryBusy = false,
  onPrimary,
  onBack,
  onSelectStep,
}: OnboardingLayoutProps) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const activeIndex = ONBOARDING_STEPS.findIndex((entry) => entry.id === step);
  return (
    <div
      data-testid="onboarding"
      className={cn(
        SETUP_GUIDE_CONTAINER_CLASS,
        "flex min-h-0 flex-1 flex-col bg-background text-foreground",
      )}
    >
      <header
        className={cn(
          "grid h-14 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 pr-4 @xl/onboarding:gap-3",
          reserveMacosTrafficLights
            ? cn(
                MACOS_TRAFFIC_LIGHT_RESERVE_PADDING_CLASS,
                MACOS_WINDOW_DRAG_CLASS,
              )
            : "pl-4",
        )}
      >
        <img
          src={bbLogoUrl}
          alt="aina"
          draggable={false}
          className="h-5 w-6 shrink-0 select-none object-contain dark:invert"
        />
        <nav
          aria-label={t("nav.ariaLabel")}
          className="col-start-2 row-start-1 flex min-w-0 items-center justify-center gap-1"
        >
          {ONBOARDING_STEPS.map((entry, index) => {
            const passed = index < activeIndex;
            const skipped = passed && (skippedSteps?.has(entry.id) ?? false);
            const done = passed && !skipped;
            const active = index === activeIndex;
            const stepLabel = getOnboardingStepLabel(entry.id, t);
            return (
              <button
                key={entry.id}
                type="button"
                disabled={!passed}
                aria-current={active ? "step" : undefined}
                aria-label={
                  skipped
                    ? t("nav.stepSkipped", { label: stepLabel })
                    : stepLabel
                }
                onClick={() => onSelectStep(entry.id)}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full px-1 py-1 text-xs font-medium transition-colors @xl/onboarding:px-2 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  MACOS_APP_REGION_NO_DRAG_CLASS,
                  active && "text-foreground",
                  passed && "text-subtle-foreground hover:bg-state-hover",
                  !active && !passed && "text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full text-xs tabular-nums",
                    active && "bg-foreground text-background",
                    done && "bg-success text-background",
                    skipped && "bg-state-hover text-subtle-foreground",
                    !active && !passed && "border border-border",
                  )}
                >
                  {done ? (
                    <Icon name="Check" aria-hidden className="size-3" />
                  ) : skipped ? (
                    <Icon name="Minus" aria-hidden className="size-3" />
                  ) : (
                    index + 1
                  )}
                </span>
                <span
                  className={cn(
                    !active && "sr-only @xl/onboarding:not-sr-only",
                  )}
                >
                  {stepLabel}
                </span>
              </button>
            );
          })}
        </nav>
        <span aria-hidden className="col-start-3 row-start-1 w-6" />
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div
          className={cn(
            CONTENT_COLUMN_CLASS,
            width === "wide" && "max-w-3xl",
            "flex flex-col gap-5 pt-8",
            compact ? "pb-4" : "pb-6",
          )}
        >
          <div className="flex flex-col items-center gap-1.5 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="text-balance text-sm text-muted-foreground">
              {description}
            </p>
          </div>
          {children}
          <div className="sticky bottom-0 flex flex-col items-center gap-2 bg-background pb-4 pt-2 before:pointer-events-none before:absolute before:inset-x-0 before:-top-6 before:h-6 before:bg-gradient-to-t before:from-background before:to-transparent">
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onBack ? (
                <Button variant="ghost" size="sm" onClick={onBack}>
                  <Icon name="ArrowLeft" aria-hidden />
                  {t("button.back")}
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={primaryDisabled || primaryBusy}
                onClick={onPrimary}
              >
                {primaryBusy ? (
                  <ActivityMotion motion="spin" icon="Spinner" aria-hidden />
                ) : null}
                {primaryLabel}
                {primaryBusy ? null : <Icon name="ArrowRight" aria-hidden />}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface AgentLoadingRow {
  loadingKey: string;
}

export interface OnboardingAgent {
  id: string;
  name: string;
  provider: ExperimentalProviderIconProps["provider"];
  state: AgentSetupState;
  supportsImport?: boolean;
  setup?: "signIn" | "connect";
  installQueued?: boolean;
  installLog?: string;
  subline?: ReactNode;
  expanded?: ReactNode;
}

function installActionLabel(
  state: Extract<
    AgentSetupState,
    { status: "install" | "update" | "installFailed" | "installing" }
  >,
  t: TranslateFn<OnboardingMessages>,
): string {
  return state.status === "installFailed"
    ? t("agent.retry")
    : state.status === "update"
      ? t("agent.update")
      : t("agent.install");
}

function terminalToggleLabel(
  terminalVisible: boolean,
  t: TranslateFn<OnboardingMessages>,
): string {
  return terminalVisible ? t("agent.hideTerminal") : t("agent.showTerminal");
}

function agentSubline(
  state: AgentSetupState,
  setup: "signIn" | "connect",
  t: TranslateFn<OnboardingMessages>,
): string | null {
  switch (state.status) {
    case "ready":
      return state.detail;
    case "signIn":
      if (state.reason !== "failed") return null;
      return setup === "connect"
        ? t("agent.connectFailed")
        : t("agent.signInFailed");
    case "update":
      return state.detail ?? t("agent.updateNeeded");
    case "installFailed":
      return state.message;
    case "unknown":
      return state.message ?? t("agent.unknownStatus");
    case "checkFailed":
      return state.message;
    case "signingIn":
      return setup === "connect"
        ? t("agent.chooseProviderBelow")
        : t("agent.startingSignIn");
    case "install":
    case "installing":
      return null;
  }
}

function RowDismissButton({
  label,
  tooltip,
  onClick,
}: {
  label: string;
  tooltip: string;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 text-muted-foreground"
          aria-label={label}
          onClick={onClick}
        >
          <Icon name="X" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function AgentActionButton({
  agent,
  label,
  busyLabel,
  busy,
  onClick,
}: {
  agent: OnboardingAgent;
  label: string;
  busyLabel: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button size="sm" variant="outline" disabled={busy} onClick={onClick}>
      {busy ? (
        <ActivityMotion
          motion="spin"
          icon="Spinner"
          iconClassName="size-4"
          aria-hidden
        />
      ) : (
        <ProviderIcon
          providerKind="agent"
          provider={agent.provider}
          className="size-4"
        />
      )}
      {busy ? busyLabel : label}
    </Button>
  );
}

interface AgentRowHandlers {
  onSignIn: (id: string) => void;
  onInstall: (id: string) => void;
  onCancelSignIn: (id: string) => void;
  onRetryCheck: (id: string) => void;
  onImport?: (id: string) => void;
}

function RetryButton({
  retrying,
  label,
  onClick,
}: {
  retrying: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button size="sm" variant="outline" disabled={retrying} onClick={onClick}>
      {retrying ? (
        <ActivityMotion
          motion="spin"
          icon="Spinner"
          iconClassName="size-4"
          aria-hidden
        />
      ) : null}
      {label}
    </Button>
  );
}

function AgentRow({
  agent,
  onSignIn,
  onInstall,
  onCancelSignIn,
  onRetryCheck,
  onImport,
}: AgentRowHandlers & { agent: OnboardingAgent }) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const { state } = agent;
  const setup = agent.setup ?? "signIn";
  const hasSubline = agent.subline !== undefined && agent.subline !== null;
  const statusSubline = hasSubline ? null : agentSubline(state, setup, t);
  const hasSubtitle = hasSubline || statusSubline !== null;
  const inProgress = state.status === "signingIn" && hasSubtitle;
  const errorLog = agentErrorLog(agent);
  const [detailsOpen, setDetailsOpen] = useState(false);
  return (
    <li className="px-3 py-3" data-agent-id={agent.id}>
      <div className="flex min-h-6 items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-3">
            <ProviderIcon
              providerKind="agent"
              provider={agent.provider}
              className={cn(
                "-my-0.5 size-6 shrink-0",
                state.status === "install" && "text-muted-foreground",
              )}
            />
            <span className="text-sm font-medium">{agent.name}</span>
          </span>
          {hasSubtitle ? (
            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 pl-9">
              {inProgress ? (
                <ActivityMotion
                  motion="spin"
                  icon="Spinner"
                  className="shrink-0 text-subtle-foreground"
                  iconClassName="size-3.5"
                  aria-hidden
                />
              ) : null}
              {hasSubline ? (
                <span className="min-w-0 text-xs text-muted-foreground">
                  {agent.subline}
                </span>
              ) : (
                <ExpandableText
                  expandLabel={t("agent.showDetails")}
                  className={cn(
                    "min-w-0 text-xs text-muted-foreground",
                    state.status === "ready" && "text-subtle-foreground",
                  )}
                >
                  {statusSubline}
                </ExpandableText>
              )}
              {errorLog === null ? null : (
                <span className="-my-0.5 -ml-1 shrink-0 text-xs">
                  <DisclosureToggle
                    expanded={detailsOpen}
                    onToggle={() => setDetailsOpen(!detailsOpen)}
                  >
                    {detailsOpen
                      ? t("agent.hideDetails")
                      : t("agent.showDetails")}
                  </DisclosureToggle>
                </span>
              )}
            </span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          {agent.supportsImport === true &&
          onImport !== undefined &&
          state.status !== "install" &&
          state.status !== "installing" &&
          state.status !== "signingIn" ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              aria-label={t("agent.importChatsAria", { name: agent.name })}
              onClick={() => onImport(agent.id)}
            >
              <Icon name="MessageSquarePlus" className="size-3.5" aria-hidden />
              {t("agent.importChats")}
            </Button>
          ) : null}
          <div className="flex min-w-25 shrink-0 items-center justify-end">
            {state.status === "ready" ? (
              <span className="flex items-center gap-1.5 text-xs font-medium text-success">
                <Icon name="CircleCheck" aria-hidden className="size-3.5" />
                {t("agent.ready")}
              </span>
            ) : null}
            {state.status === "signIn" && state.canSignIn ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onSignIn(agent.id)}
              >
                <ProviderIcon
                  providerKind="agent"
                  provider={agent.provider}
                  className="size-4"
                />
                {t("agent.signIn")}
              </Button>
            ) : null}
            {state.status === "installing" ||
            ((state.status === "install" ||
              state.status === "update" ||
              state.status === "installFailed") &&
              state.canInstall) ? (
              <AgentActionButton
                agent={agent}
                label={installActionLabel(state, t)}
                busyLabel={
                  agent.installQueued === true
                    ? t("agent.waiting")
                    : state.status === "installing" && state.update
                      ? t("agent.updating")
                      : t("agent.installing")
                }
                busy={state.status === "installing"}
                onClick={() => onInstall(agent.id)}
              />
            ) : null}
            {state.status === "checkFailed" ? (
              <RetryButton
                retrying={state.retrying}
                label={t("agent.retry")}
                onClick={() => onRetryCheck(agent.id)}
              />
            ) : null}
            {state.status === "signingIn" ? (
              <RowDismissButton
                label={t("agent.cancelSignInAria", { name: agent.name })}
                tooltip={t("agent.cancel")}
                onClick={() => onCancelSignIn(agent.id)}
              />
            ) : null}
          </div>
        </div>
      </div>
      {agent.expanded}
      {errorLog !== null && detailsOpen ? (
        <AgentErrorLog log={errorLog} />
      ) : null}
    </li>
  );
}

function AgentRowSkeleton() {
  return (
    <li
      data-testid="agent-row-skeleton"
      className="flex items-center gap-3 px-3 py-3"
    >
      <span className="size-6 rounded-md bg-state-hover" />
      <span className="flex flex-1 flex-col gap-1.5">
        <span className="h-3 w-28 rounded-sm bg-state-hover" />
        <span className="h-2.5 w-40 rounded-sm bg-state-hover" />
      </span>
    </li>
  );
}

interface AgentStepProps extends AgentRowHandlers {
  machineName: string | null;
  agents: readonly (OnboardingAgent | AgentLoadingRow)[] | null;
  loadFailed: { message: string; retrying: boolean } | null;
  onRecheck: () => void;
  showLanguageBar?: boolean;
  onChangeLocalePreference?: (next: AppLocalePreference) => void;
}

export function AgentStep({
  machineName,
  agents,
  loadFailed,
  onRecheck,
  showLanguageBar = true,
  onChangeLocalePreference,
  ...rowHandlers
}: AgentStepProps) {
  const { t } = useNamespaceI18n(onboardingI18n);
  return (
    <div className="flex flex-col gap-3">
      {showLanguageBar ? (
        <OnboardingStep1LanguageBar
          onChangeLocalePreference={onChangeLocalePreference}
        />
      ) : null}
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon name="Laptop" aria-hidden className="size-3.5" />
        <span className="min-w-0 flex-1 truncate">
          {machineName === null
            ? t("agent.waitingForComputer")
            : t("agent.onMachine", { machine: machineName })}
        </span>
      </div>
      {loadFailed !== null ? (
        <ul className={ONBOARDING_LIST_CLASS}>
          <li className="flex items-center gap-3 px-3 py-3">
            <span className="min-w-0 flex-1 text-xs text-muted-foreground">
              {loadFailed.message}
            </span>
            <RetryButton
              retrying={loadFailed.retrying}
              label={t("agent.retry")}
              onClick={onRecheck}
            />
          </li>
        </ul>
      ) : agents === null ? (
        <ul className={ONBOARDING_LIST_CLASS}>
          {[0, 1, 2].map((index) => (
            <AgentRowSkeleton key={index} />
          ))}
        </ul>
      ) : (
        <ul className={cn(ONBOARDING_LIST_CLASS, "overflow-hidden")}>
          {agents.map((agent) =>
            "loadingKey" in agent ? (
              <AgentRowSkeleton key={`loading:${agent.loadingKey}`} />
            ) : (
              <AgentRow key={agent.id} agent={agent} {...rowHandlers} />
            ),
          )}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("agent.acpHint")}</p>
    </div>
  );
}

export interface OnboardingRepo {
  id: string;
  name: string;
  path: string;
  lastActive: string;
  remote: string | null;
  added: boolean;
}

type ProjectsStepStatus =
  | { kind: "scanning" }
  | { kind: "error"; message: string }
  | { kind: "results"; truncated: boolean };

interface ProjectsStepProps {
  status: ProjectsStepStatus;
  repos: readonly OnboardingRepo[];
  selectedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  onAddFolder: () => void;
  onImportConversations?: () => void;
  onRetry: () => void;
}

function SelectAllCheckbox({
  checked,
  ...props
}: Omit<CheckboxPrimitive.CheckboxProps, "className" | "children">) {
  return (
    <CheckboxPrimitive.Root
      checked={checked}
      className={`peer size-4 shrink-0 rounded-sm border border-input shadow-xs ${CONTROL_HOVER_TRANSITION} focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-foreground data-[state=checked]:bg-foreground data-[state=checked]:text-background data-[state=indeterminate]:border-foreground data-[state=indeterminate]:bg-foreground data-[state=indeterminate]:text-background`}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
        <Icon
          name={checked === "indeterminate" ? "Minus" : "Check"}
          className="size-3.5"
        />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function ProjectsStep({
  status,
  repos,
  selectedIds,
  onToggle,
  onSelectAll,
  onSelectNone,
  onAddFolder,
  onImportConversations,
  onRetry,
}: ProjectsStepProps) {
  const { t } = useNamespaceI18n(onboardingI18n);
  if (status.kind === "scanning") {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <ActivityMotion
            motion="spin"
            icon="Spinner"
            iconClassName="size-3.5"
            aria-hidden
          />
          {t("projects.scanning")}
        </div>
        <ul className={ONBOARDING_LIST_CLASS}>
          {[0, 1, 2, 3].map((index) => (
            <li key={index} className="flex items-center gap-3 px-3 py-3">
              <span className="size-4 rounded-sm bg-state-hover" />
              <span className="flex flex-1 flex-col gap-1.5">
                <span className="h-3 w-32 rounded-sm bg-state-hover" />
                <span className="h-2.5 w-56 rounded-sm bg-state-hover" />
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (status.kind === "error" || repos.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-6 py-10 text-center">
        <Icon
          name="FolderGit"
          aria-hidden
          className="size-6 text-muted-foreground"
        />
        <p className="text-sm text-muted-foreground">
          {status.kind === "error" ? status.message : t("projects.empty")}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button size="sm" variant="outline" onClick={onRetry}>
            {status.kind === "error"
              ? t("projects.tryAgain")
              : t("projects.scanAgain")}
          </Button>
          <Button size="sm" variant="outline" onClick={onAddFolder}>
            <Icon name="FolderPlus" aria-hidden />
            {t("projects.chooseFolder")}
          </Button>
          {onImportConversations ? (
            <Button size="sm" variant="outline" onClick={onImportConversations}>
              <Icon name="Download" aria-hidden />
              {t("projects.importConversations")}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  const selectableCount = repos.filter((repo) => !repo.added).length;
  const selectedCount = repos.filter(
    (repo) => !repo.added && selectedIds.has(repo.id),
  ).length;
  const allSelected = selectableCount > 0 && selectedCount === selectableCount;
  return (
    <div className="flex flex-col gap-3">
      <ul className={ONBOARDING_LIST_CLASS}>
        <li className="flex items-center rounded-t-lg bg-surface-recessed text-xs text-muted-foreground">
          <label
            className={cn(
              "flex min-w-0 flex-1 items-center gap-3 px-3 py-2",
              selectableCount > 0 && "cursor-pointer hover:text-foreground",
            )}
          >
            <SelectAllCheckbox
              aria-label={
                allSelected
                  ? t("projects.clearSelectionAria")
                  : t("projects.selectAllAria")
              }
              checked={
                allSelected ? true : selectedCount > 0 ? "indeterminate" : false
              }
              disabled={selectableCount === 0}
              onCheckedChange={() =>
                allSelected ? onSelectNone() : onSelectAll()
              }
            />
            {t("projects.selectAll")}
          </label>
          <span className="shrink-0 px-3 text-right tabular-nums">
            {t("projects.lastActive")}
          </span>
        </li>
        {repos.map((repo) => (
          <li key={repo.id}>
            <label
              className={cn(
                "flex items-center gap-3 px-3 py-2.5",
                repo.added
                  ? "text-muted-foreground"
                  : "cursor-pointer hover:bg-state-hover",
              )}
            >
              <Checkbox
                checked={repo.added || selectedIds.has(repo.id)}
                disabled={repo.added}
                onCheckedChange={() => onToggle(repo.id)}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium">
                    {repo.name}
                  </span>
                  {repo.remote ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {repo.remote}
                    </span>
                  ) : null}
                </span>
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {repo.path}
                </span>
              </span>
              <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {repo.added ? t("projects.alreadyAdded") : repo.lastActive}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {status.truncated ? (
        <p className="text-xs text-muted-foreground">
          {t("projects.truncated")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onAddFolder}
          className="flex items-center gap-2 self-start rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground"
        >
          <Icon name="FolderPlus" aria-hidden className="size-3.5" />
          {t("projects.addUnlistedFolder")}
        </button>
        {onImportConversations ? (
          <button
            type="button"
            onClick={onImportConversations}
            className="flex items-center gap-2 self-start rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-state-hover hover:text-foreground"
          >
            <Icon name="Download" aria-hidden className="size-3.5" />
            {t("projects.importFromLocalAgents")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function OnboardingPluginGrid({
  compact = false,
  children,
}: {
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ResourceBrowseGrid
        className={cn(
          "w-full gap-2",
          compact
            ? "grid-cols-1"
            : "grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))]",
        )}
      >
        {children}
      </ResourceBrowseGrid>
    </div>
  );
}

export function OnboardingPluginGridSkeleton({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          className="flex min-h-36 flex-col gap-3 rounded-xl border border-border p-3"
        >
          <span className="h-4 w-32 rounded-sm bg-state-hover" />
          <span className="h-3 w-full rounded-sm bg-state-hover" />
          <span className="h-3 w-2/3 rounded-sm bg-state-hover" />
        </div>
      ))}
    </>
  );
}

interface OnboardingPluginCardProps {
  name: string;
  description: string;
  icon: { icon: string | null; iconUrl: string | null; iconTinted: boolean };
  enabled: boolean;
  unavailableReason: string | null;
  onToggle: (enabled: boolean) => void;
}

export function OnboardingPluginCard({
  name,
  description,
  icon,
  enabled,
  unavailableReason,
  onToggle,
}: OnboardingPluginCardProps) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const disabled = unavailableReason !== null;
  const authorLabel = t("plugins.officialAuthor");
  return (
    <PluginCard
      leading={
        <CatalogEntryIconChip compact entry={{ displayName: name, ...icon }} />
      }
      title={name}
      description={unavailableReason ?? description}
      descriptionLines={3}
      density="compact"
      disabled={disabled}
      byline={
        <PluginAuthorByline name={authorLabel} github={null} official>
          {authorLabel}
        </PluginAuthorByline>
      }
      footerAction={
        <label
          className={cn(
            "flex items-center gap-2",
            !disabled && "cursor-pointer",
          )}
        >
          <Switch
            checked={enabled}
            disabled={disabled}
            onCheckedChange={onToggle}
            aria-label={t("plugins.enableAria", { name })}
          />
        </label>
      }
      openLabel={
        enabled ? t("plugins.turnOff", { name }) : t("plugins.turnOn", { name })
      }
      onOpen={() => {
        if (!disabled) onToggle(!enabled);
      }}
    />
  );
}

function agentErrorLog(agent: OnboardingAgent): string | null {
  const log =
    agent.state.status === "installFailed"
      ? (agent.installLog ?? null)
      : agent.state.status === "checkFailed"
        ? agent.state.detail
        : null;
  if (log === null) return null;
  const text = terminalOutputToPlainText(log).trim();
  return text.length > 0 ? text : null;
}

function AgentErrorLog({ log }: { log: string }) {
  return (
    <div className="mt-3">
      <InlinePanel>
        <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere font-mono text-xs text-muted-foreground">
          {log}
        </pre>
      </InlinePanel>
    </div>
  );
}

export function AgentSignInInstruction({
  agentName,
  view,
  onOpenUrl,
}: {
  agentName: string;
  view: AgentSignInView;
  onOpenUrl: (url: string) => void;
}) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const url = view.guide?.url ?? null;
  const userCode = view.guide?.userCode ?? null;
  const acceptsPastedCode = view.guide?.acceptsPastedCode ?? false;
  if (url === null) {
    return (
      <>
        {view.terminalVisible
          ? t("agent.signInTerminalBelow", { name: agentName })
          : t("agent.signInTerminal", { name: agentName })}
      </>
    );
  }
  const siteName = signInSiteName(url);
  const link = (
    <InlineTextLink
      href={url}
      onOpen={(href) => {
        onOpenUrl(href);
        return true;
      }}
    >
      {siteName ?? t("agent.yourBrowser")}
    </InlineTextLink>
  );
  if (userCode !== null) {
    return (
      <>
        {siteName === null
          ? t("agent.enterCodeInPrefix")
          : t("agent.enterCodeOnPrefix")}
        {link}
        {t("agent.enterCodeSuffix")}
      </>
    );
  }
  if (acceptsPastedCode) {
    return (
      <>
        {siteName === null
          ? t("agent.pasteCodeInPrefix")
          : t("agent.pasteCodeOnPrefix")}
        {link}
        {t("agent.pasteCodeSuffix")}
      </>
    );
  }
  return (
    <>
      {siteName === null
        ? t("agent.signInInPrefix")
        : t("agent.signInOnPrefix")}
      {link}
      {t("agent.signInSuffix")}
    </>
  );
}

interface AgentSignInPanelProps {
  connect: boolean;
  agentName: string;
  view: AgentSignInView;
  code: string;
  codeSubmitted: boolean;
  terminal: ReactNode;
  onCodeChange: (code: string) => void;
  onSubmitCode: () => void;
  onCopy: (text: string) => void;
  onToggleTerminal: () => void;
}

export function AgentSignInPanel({
  connect,
  agentName,
  view,
  code,
  codeSubmitted,
  terminal,
  onCodeChange,
  onSubmitCode,
  onCopy,
  onToggleTerminal,
}: AgentSignInPanelProps) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const url = view.guide?.url ?? null;
  const userCode = view.guide?.userCode ?? null;
  const acceptsPastedCode = view.guide?.acceptsPastedCode ?? false;
  const variant: SignInPanelVariant = connect
    ? { kind: "waiting" }
    : url !== null && userCode !== null
      ? {
          kind: "code",
          code: userCode,
          label: t("agent.signInCodeLabel", { name: agentName }),
          onCopyCode: onCopy,
        }
      : url !== null && acceptsPastedCode
        ? {
            kind: "paste",
            label: t("agent.authCodeLabel", { name: agentName }),
            value: code,
            onChange: onCodeChange,
            onSubmit: onSubmitCode,
          }
        : { kind: "waiting" };
  if (!connect && !view.started) return null;
  return (
    <div className="mt-3">
      <SignInPanel
        status={
          !connect && codeSubmitted ? t("agent.finishingSignIn") : undefined
        }
        variant={variant}
        toggles={
          <DisclosureToggle
            expanded={view.terminalVisible}
            onToggle={onToggleTerminal}
          >
            {terminalToggleLabel(view.terminalVisible, t)}
          </DisclosureToggle>
        }
        expanded={
          view.terminalVisible ? <div className="h-48">{terminal}</div> : null
        }
      />
    </div>
  );
}

export function DevicesStep({
  hostName,
  connectSection,
  showMachines,
  addMachinePanel,
  onAddMachine,
  onCloseAddMachine,
}: {
  hostName: string | null;
  connectSection: ReactNode;
  showMachines: boolean;
  addMachinePanel: ReactNode;
  onAddMachine: () => void;
  onCloseAddMachine: () => void;
}) {
  const { t } = useNamespaceI18n(onboardingI18n);
  const open = addMachinePanel !== null;
  return (
    <div className="flex flex-col gap-3">
      {connectSection === null ? null : (
        <SetupOptionGroup
          label={t("devices.whereYouUseBb")}
          labelHidden={!showMachines}
        >
          {connectSection}
        </SetupOptionGroup>
      )}
      {showMachines ? (
        <SetupOptionGroup label={t("devices.whereAgentsRun")}>
          <SetupOptionRow
            icon="Laptop"
            title={t("devices.addAnotherMachine")}
            description={
              hostName === null
                ? t("devices.thisComputerDesc")
                : t("devices.namedComputerDesc", { hostName })
            }
            actionStaysInline={open}
            action={
              open ? (
                <RowDismissButton
                  label={t("devices.closeAddMachineAria")}
                  tooltip={t("devices.closeTooltip")}
                  onClick={onCloseAddMachine}
                />
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={onAddMachine}
                >
                  {t("devices.addMachineButton")}
                </Button>
              )
            }
            footer={
              open ? (
                <div className="border-t border-border-hairline bg-surface-recessed p-3">
                  {addMachinePanel}
                </div>
              ) : null
            }
          />
        </SetupOptionGroup>
      ) : null}
    </div>
  );
}
