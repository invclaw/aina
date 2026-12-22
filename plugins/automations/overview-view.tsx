import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type {
  AutomationReadProblem,
  AutomationResponse,
  AutomationsOverviewResponse,
} from "./src/rpc-types.js";
import { CREATE_AUTOMATION_PROMPT } from "./composer";
import {
  AutomationLifecycleControl,
  automationIconName,
} from "./detail-view.js";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { Icon } from "@/components/ui/icon";
import { DelayedLoading } from "@/components/ui/delayed-loading";
import {
  ResourcePagination,
  useResourcePagination,
  useResourceViewportPageSize,
} from "@/components/ui/resource-pagination";
import { COARSE_POINTER_ICON_SIZE_SHRINK_CLASS } from "@/components/ui/coarse-pointer-sizing";
import {
  ResourceBrowseGrid,
  ResourceCollectionPage,
  ResourceCollectionViewport,
  ResourceCreateButton,
  ResourceListPanel,
  ResourceListState,
  ResourceFilterMenu,
  ResourceMeta,
  ResourceRow,
  ResourceRowDetailChevron,
  ResourceSortMenu,
  ResourceTemplateBrowseCard,
  ResourceToolbar,
} from "@/components/ui/resource-list";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  type AutomationStatusFilter,
  formatAutomationTrigger,
  formatOverviewScheduleMetadata,
  formatScheduleStatusLabel,
  getOneShotLifecycle,
  matchesAutomationStatusFilters,
  oneShotLifecycleAllowsToggle,
  PERSONAL_PROJECT_ID,
} from "./lib/format-schedule.js";
import { AutomationMetadataItem, automationErrorMessage } from "./metadata.js";
import { AutomationActionsMenu } from "./actions-menu.js";
import { automationsI18n, experimental_getLocale } from "./i18n.js";

const AUTOMATION_STATUS_FILTER_IDS = ["active", "paused"] as const;

export const AUTOMATION_CREATE_TEMPLATES = [
  {
    label: "CI failure triage",
    icon: "AlertCircle",
    description:
      "runs every weekday morning, checks failed main-branch CI, and opens fixer threads only for new failures",
    prompt: `${CREATE_AUTOMATION_PROMPT}runs every weekday morning, checks failed main-branch CI, and opens fixer threads only for new failures.`,
  },
  {
    label: "Dependency drift",
    icon: "ElectricPlugs",
    description:
      "checks weekly for stale dependencies and opens an update thread when risk is low",
    prompt: `${CREATE_AUTOMATION_PROMPT}checks weekly for stale dependencies and opens an update thread when risk is low.`,
  },
  {
    label: "Release readiness",
    icon: "Target",
    description:
      "checks the release branch hourly, summarizes blocking checks, and alerts only when the status changes",
    prompt: `${CREATE_AUTOMATION_PROMPT}checks the release branch hourly, summarizes blocking checks, and alerts only when the status changes.`,
  },
  {
    label: "Stale worktrees",
    icon: "FolderGit",
    description:
      "checks daily for stale worktrees and opens cleanup threads only after they exceed the team's retention window",
    prompt: `${CREATE_AUTOMATION_PROMPT}checks daily for stale worktrees and opens cleanup threads only after they exceed the team's retention window.`,
  },
] as const;

function getLocalizedAutomationTemplates(locale: string) {
  return [
    {
      ...AUTOMATION_CREATE_TEMPLATES[0],
      label: automationsI18n.tFor(locale, "tplCiFailureLabel"),
      description: automationsI18n.tFor(locale, "tplCiFailureDesc"),
    },
    {
      ...AUTOMATION_CREATE_TEMPLATES[1],
      label: automationsI18n.tFor(locale, "tplDepDriftLabel"),
      description: automationsI18n.tFor(locale, "tplDepDriftDesc"),
    },
    {
      ...AUTOMATION_CREATE_TEMPLATES[2],
      label: automationsI18n.tFor(locale, "tplReleaseReadyLabel"),
      description: automationsI18n.tFor(locale, "tplReleaseReadyDesc"),
    },
    {
      ...AUTOMATION_CREATE_TEMPLATES[3],
      label: automationsI18n.tFor(locale, "tplStaleWorktreesLabel"),
      description: automationsI18n.tFor(locale, "tplStaleWorktreesDesc"),
    },
  ];
}

type OverviewEntry = AutomationsOverviewResponse["automations"][number];
type AutomationProjectFilter = `project:${string}`;
type AutomationSortMode = "project" | "alpha";
type AutomationSortDirection = "asc" | "desc";
export type AutomationCollectionMode = "installed" | "browse";
type ReadableOverviewAutomation =
  | AutomationResponse
  | Extract<AutomationReadProblem, { problem: "missing-agent-prompt" }>;

interface AutomationDetailRoute {
  projectId: string;
  automationId: string;
}

interface AutomationDetailNavigationOptions {
  editing?: boolean;
}

function routeOf(
  automation: Pick<AutomationResponse, "id" | "projectId">,
): AutomationDetailRoute {
  return { projectId: automation.projectId, automationId: automation.id };
}

function AutomationRowLeading({
  automation,
}: {
  automation: AutomationResponse;
}) {
  const { t } = automationsI18n.useI18n();
  if (automation.attentionState !== null) {
    return (
      <Icon
        name="AlarmClock"
        fallback="Clock"
        className={cn("text-warning", COARSE_POINTER_ICON_SIZE_SHRINK_CLASS)}
        aria-label={
          automation.attentionState === "waiting-interaction"
            ? t("waitingForInput")
            : t("needsAttention")
        }
      />
    );
  }
  if (automationErrorMessage(automation) !== null) {
    return (
      <Icon
        name="CircleX"
        className={cn(
          "text-destructive",
          COARSE_POINTER_ICON_SIZE_SHRINK_CLASS,
        )}
        aria-label={t("failed")}
      />
    );
  }
  if (automation.lastRunStatus === "running") {
    return (
      <ActivityMotion
        motion="spin"
        icon="Loading"
        iconClassName={cn(
          "text-muted-foreground/50",
          COARSE_POINTER_ICON_SIZE_SHRINK_CLASS,
        )}
        aria-label={t("running")}
      />
    );
  }
  return (
    <Icon
      name={automationIconName(automation)}
      className={cn(
        "text-muted-foreground",
        COARSE_POINTER_ICON_SIZE_SHRINK_CLASS,
      )}
      aria-hidden
    />
  );
}

export function automationProjectLabel(
  project: OverviewEntry["project"],
): string {
  return project.name;
}

function automationProjectFilterId(
  entry: OverviewEntry,
): AutomationProjectFilter {
  const projectId = entry.project.id;
  return `project:${projectId}`;
}

function isAutomationProjectFilter(
  value: string,
): value is AutomationProjectFilter {
  return value.startsWith("project:");
}

function isAutomationStatusFilter(
  value: string,
): value is AutomationStatusFilter {
  return (AUTOMATION_STATUS_FILTER_IDS as readonly string[]).includes(value);
}

function applyAutomationSortDirection(
  result: number,
  direction: AutomationSortDirection,
): number {
  return direction === "asc" ? result : -result;
}

function automationLifecycleSortRank(automation: AutomationResponse): number {
  const oneShotLifecycle = getOneShotLifecycle({
    enabled: automation.enabled,
    trigger: automation.trigger,
    runCount: automation.runCount,
    lastRunStatus: automation.lastRunStatus,
  });
  if (oneShotLifecycle === "completed") return 3;
  if (!automation.enabled && oneShotLifecycle !== "running") return 2;
  if (oneShotLifecycle === "scheduled") return 1;
  return 0;
}

function AutomationRowMetadata({
  automation,
  project,
}: {
  automation: ReadableOverviewAutomation | null;
  project: OverviewEntry["project"];
}) {
  const { t } = automationsI18n.useI18n();
  const projectLabel = automationProjectLabel(project);
  const personalProject = project.id === PERSONAL_PROJECT_ID;
  const scheduleMetadata =
    automation === null
      ? null
      : formatOverviewScheduleMetadata({
          enabled: automation.enabled,
          nextRunAt: automation.nextRunAt,
          trigger: automation.trigger,
          runCount: automation.runCount,
          lastRunStatus: automation.lastRunStatus,
        });
  const errorMessage =
    automation === null ? null : automationErrorMessage(automation);
  return (
    <ResourceMeta
      items={[
        <AutomationMetadataItem
          icon="Folder"
          iconLabel={
            personalProject
              ? t("projectWithName", { name: projectLabel })
              : t("projectLabel")
          }
          title={projectLabel}
        >
          {projectLabel}
        </AutomationMetadataItem>,
        automation !== null ? (
          <AutomationMetadataItem
            icon="DateTime"
            iconLabel={t("scheduleLabel")}
          >
            {formatAutomationTrigger(automation.trigger)}
          </AutomationMetadataItem>
        ) : null,
        automation !== null && scheduleMetadata !== null ? (
          <AutomationMetadataItem
            icon={scheduleMetadata.isNextRun ? "CalendarCheckOut02" : undefined}
            iconLabel={
              scheduleMetadata.isNextRun ? t("nextRunLabel") : undefined
            }
          >
            {scheduleMetadata.text}
          </AutomationMetadataItem>
        ) : null,
        automation !== null && automation.attentionState !== null ? (
          <span
            data-automation-attention={automation.attentionState}
            className="text-warning-text"
            title={
              automation.attentionMessage ??
              (automation.attentionState === "waiting-interaction"
                ? t("waitingForInput")
                : t("needsAttention"))
            }
          >
            {automation.attentionMessage ??
              (automation.attentionState === "waiting-interaction"
                ? t("waitingForInput")
                : t("needsAttention"))}
          </span>
        ) : null,
        errorMessage !== null ? (
          <span
            data-automation-error=""
            className="text-destructive"
            title={errorMessage}
          >
            {errorMessage}
          </span>
        ) : null,
        automation === null ? t("storedConfigUnreadable") : null,
      ]}
    />
  );
}

export function OverviewRow({
  automation,
  project,
  onNavigate,
  onEnabledChange,
  onRunNow,
  onDelete,
}: {
  automation: AutomationResponse;
  project: OverviewEntry["project"];
  onNavigate: (route: AutomationDetailRoute) => void;
  onEnabledChange: (
    enabled: boolean,
    route: AutomationDetailRoute,
  ) => Promise<void>;
  onRunNow: (route: AutomationDetailRoute) => Promise<void>;
  onDelete: (route: AutomationDetailRoute, name: string) => void;
}) {
  const { t } = automationsI18n.useI18n();
  const [togglePending, setTogglePending] = useState(false);
  const [runPending, setRunPending] = useState(false);
  const route = routeOf(automation);
  const oneShotLifecycle = getOneShotLifecycle({
    enabled: automation.enabled,
    trigger: automation.trigger,
    runCount: automation.runCount,
    lastRunStatus: automation.lastRunStatus,
  });
  const lifecycleLocked = !oneShotLifecycleAllowsToggle(oneShotLifecycle);

  return (
    <ResourceRow
      leading={<AutomationRowLeading automation={automation} />}
      title={automation.name}
      description={
        <AutomationRowMetadata automation={automation} project={project} />
      }
      muted={lifecycleLocked}
      onOpen={() => onNavigate(route)}
      actions={
        <AutomationActionsMenu
          name={automation.name}
          pending={runPending}
          onRunNow={() => {
            setRunPending(true);
            void onRunNow(route).finally(() => setRunPending(false));
          }}
          onDelete={() => onDelete(route, automation.name)}
        />
      }
      actionsVisibility="always"
      persistentActions={
        <AutomationLifecycleControl
          checked={automation.enabled && !lifecycleLocked}
          disabled={lifecycleLocked || togglePending}
          disabledReason={
            lifecycleLocked
              ? oneShotLifecycle === "expired"
                ? t("missedRunReschedule")
                : t("alreadyRanReschedule")
              : undefined
          }
          label={
            automation.enabled
              ? t("disableNamed", { name: automation.name })
              : t("enableNamed", { name: automation.name })
          }
          onCheckedChange={(enabled) => {
            setTogglePending(true);
            void onEnabledChange(enabled, route).finally(() =>
              setTogglePending(false),
            );
          }}
        />
      }
      trailingVisual={<ResourceRowDetailChevron />}
    />
  );
}

function AutomationProblemRow({
  automation,
  project,
  onNavigate,
  onDelete,
}: {
  automation: AutomationReadProblem;
  project: OverviewEntry["project"];
  onNavigate: (
    route: AutomationDetailRoute,
    options?: AutomationDetailNavigationOptions,
  ) => void;
  onDelete: (route: AutomationDetailRoute, name: string) => void;
}) {
  const { t } = automationsI18n.useI18n();
  const repairTarget =
    automation.problem === "missing-agent-prompt" ? automation : null;
  const problemLabel = automationProblemLabel(automation);
  const route = routeOf(automation);
  return (
    <ResourceRow
      leading={
        <Icon
          name={repairTarget !== null ? "AlertCircle" : "CircleX"}
          className={cn(
            repairTarget !== null ? "text-warning" : "text-destructive",
            COARSE_POINTER_ICON_SIZE_SHRINK_CLASS,
          )}
          aria-hidden
        />
      }
      title={automation.name}
      state={
        <span
          className={cn(
            "inline-flex shrink-0 self-center items-center whitespace-nowrap rounded-full px-2 py-0.5 text-2xs font-medium",
            repairTarget !== null
              ? "bg-warning/10 text-warning-text"
              : "bg-destructive/10 text-destructive-text",
          )}
        >
          {problemLabel}
        </span>
      }
      description={
        <AutomationRowMetadata automation={repairTarget} project={project} />
      }
      className="items-start"
      onOpen={() =>
        onNavigate(route, repairTarget === null ? undefined : { editing: true })
      }
      actions={
        <AutomationActionsMenu
          name={automation.name}
          pending={false}
          runDisabledReason={
            repairTarget !== null
              ? t("addPromptBeforeRunning")
              : t("storedConfigUnreadable")
          }
          onRunNow={() => {}}
          onDelete={() => onDelete(route, automation.name)}
        />
      }
      actionsVisibility="always"
      persistentActions={
        repairTarget !== null ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onNavigate(route, { editing: true })}
          >
            {t("edit")}
          </Button>
        ) : undefined
      }
    />
  );
}

export function automationProblemLabel(
  automation: AutomationReadProblem,
): string {
  const locale = experimental_getLocale();
  return automation.problem === "missing-agent-prompt"
    ? automationsI18n.tFor(locale, "promptRequired")
    : automationsI18n.tFor(locale, "invalidData");
}

function automationProblemSearchText(
  automation: AutomationReadProblem,
): string {
  return automation.problem === "missing-agent-prompt"
    ? `${automationProblemLabel(automation)} needs prompt missing prompt`
    : `${automationProblemLabel(automation)} invalid stored data`;
}

function matchesAutomationReadStatusFilters(
  automation: OverviewEntry["automation"],
  statusFilters: readonly AutomationStatusFilter[],
): boolean {
  if ("problem" in automation && automation.problem === "invalid-stored-data") {
    return statusFilters.length === 0;
  }
  return matchesAutomationStatusFilters(automation, statusFilters);
}

function automationSearchValues(
  automation: OverviewEntry["automation"],
  projectName: string,
): string[] {
  const values = [automation.name, projectName];
  if ("problem" in automation) {
    values.push(automationProblemSearchText(automation));
    if (automation.problem === "invalid-stored-data") return values;
  }
  values.push(formatScheduleStatusLabel(automation));
  values.push(formatAutomationTrigger(automation.trigger));
  return values;
}

export function AutomationOverviewView({
  entries,
  error,
  onRetry,
  onOpenDetail,
  onEnabledChange,
  onRunNow,
  onDelete,
  onCreateViaChat,
  activeMode,
  onModeChange,
}: {
  entries: OverviewEntry[] | null;
  error: string | null;
  onRetry: () => void;
  onOpenDetail: (
    route: AutomationDetailRoute,
    options?: AutomationDetailNavigationOptions,
  ) => void;
  onEnabledChange: (
    enabled: boolean,
    route: AutomationDetailRoute,
  ) => Promise<void>;
  onRunNow: (route: AutomationDetailRoute) => Promise<void>;
  onDelete: (route: AutomationDetailRoute, name: string) => void;
  onCreateViaChat: (prompt?: string) => void;
  activeMode: AutomationCollectionMode;
  onModeChange: (mode: AutomationCollectionMode) => void;
}) {
  const { locale, t } = automationsI18n.useI18n();
  const localizedTemplates = useMemo(
    () => getLocalizedAutomationTemplates(locale),
    [locale],
  );
  const statusFilterOptions = useMemo(
    () => [
      { id: "active" as const, label: t("active") },
      { id: "paused" as const, label: t("paused") },
    ],
    [t],
  );
  const [query, setQuery] = useState("");
  const [projectFilters, setProjectFilters] = useState<
    AutomationProjectFilter[]
  >([]);
  const [statusFilters, setStatusFilters] = useState<AutomationStatusFilter[]>(
    [],
  );
  const [sortMode, setSortMode] = useState<AutomationSortMode>("alpha");
  const [sortDirection, setSortDirection] =
    useState<AutomationSortDirection>("asc");

  const normalizedQuery = query.trim().toLowerCase();
  const projectCounts = useMemo(() => {
    const counts = new Map<AutomationProjectFilter, number>();
    for (const entry of entries ?? []) {
      const project = automationProjectFilterId(entry);
      counts.set(project, (counts.get(project) ?? 0) + 1);
    }
    return counts;
  }, [entries]);
  const projectBucketCount = projectCounts.size;
  const projectOptions = useMemo(() => {
    const options = new Map<AutomationProjectFilter, string>();
    for (const entry of entries ?? []) {
      options.set(
        automationProjectFilterId(entry),
        automationProjectLabel(entry.project),
      );
    }
    return [...options].map(([id, label]) => ({ id, label }));
  }, [entries]);
  useEffect(() => {
    setProjectFilters((current) =>
      current.filter((project) => projectCounts.has(project)),
    );
  }, [projectCounts]);
  useEffect(() => {
    if (sortMode === "project" && projectBucketCount <= 1) {
      setSortMode("alpha");
      setSortDirection("asc");
    }
  }, [projectBucketCount, sortMode]);
  const filteredEntries = useMemo(() => {
    if (entries === null) return [];
    return entries.filter((entry) => {
      const { automation, project } = entry;
      if (
        projectFilters.length > 0 &&
        !projectFilters.includes(automationProjectFilterId(entry))
      ) {
        return false;
      }
      if (!matchesAutomationReadStatusFilters(automation, statusFilters)) {
        return false;
      }
      return (
        normalizedQuery.length === 0 ||
        automationSearchValues(automation, project.name).some((value) =>
          value.toLowerCase().includes(normalizedQuery),
        )
      );
    });
  }, [entries, normalizedQuery, projectFilters, statusFilters]);
  const visibleEntries = useMemo(() => {
    return [...filteredEntries].sort((left, right) => {
      if ("problem" in left.automation && "problem" in right.automation) {
        return applyAutomationSortDirection(
          left.automation.name.localeCompare(right.automation.name),
          sortDirection,
        );
      }
      if ("problem" in left.automation) return -1;
      if ("problem" in right.automation) return 1;
      const lifecycleOrder =
        automationLifecycleSortRank(left.automation) -
        automationLifecycleSortRank(right.automation);
      if (lifecycleOrder !== 0) return lifecycleOrder;
      const base =
        sortMode === "project"
          ? automationProjectLabel(left.project).localeCompare(
              automationProjectLabel(right.project),
            ) || left.automation.name.localeCompare(right.automation.name)
          : left.automation.name.localeCompare(right.automation.name);
      return applyAutomationSortDirection(base, sortDirection);
    });
  }, [filteredEntries, sortDirection, sortMode]);
  const [installedViewport, setInstalledViewport] =
    useState<HTMLDivElement | null>(null);
  const installedPageSize = useResourceViewportPageSize(installedViewport);
  const installedPagination = useResourcePagination(visibleEntries, {
    pageSize: installedPageSize,
    resetKey: [
      normalizedQuery,
      projectFilters.join(","),
      statusFilters.join(","),
      sortMode,
      sortDirection,
    ].join("\u0000"),
  });
  const hasInstalledPagination =
    error === null &&
    entries !== null &&
    installedPagination.total > installedPagination.pageSize;
  const handleSortChange = useCallback(
    (nextSort: string) => {
      if (nextSort !== "project" && nextSort !== "alpha") return;
      if (nextSort === "project" && projectBucketCount <= 1) return;
      if (nextSort === sortMode) {
        setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
        return;
      }
      setSortMode(nextSort);
      setSortDirection("asc");
    },
    [projectBucketCount, sortMode],
  );

  let body: ReactNode;
  if (error !== null) {
    body = (
      <ResourceListState
        state="error"
        message={t("couldntLoadAutomations")}
        onRetry={onRetry}
      />
    );
  } else if (entries === null) {
    body = (
      <DelayedLoading>
        <ResourceListState state="loading" message={t("loadingAutomations")} />
      </DelayedLoading>
    );
  } else if (entries.length === 0) {
    body = (
      <ResourceListState state="empty" message={t("noAutomationsInstalled")} />
    );
  } else if (visibleEntries.length === 0) {
    body = (
      <ResourceListState
        state="empty"
        message={
          normalizedQuery === ""
            ? t("noAutomationsMatchFilters")
            : projectFilters.length > 0 || statusFilters.length > 0
              ? t("noAutomationsMatchQueryWithFilters", { query })
              : t("noAutomationsMatchQuery", { query })
        }
      />
    );
  } else {
    body = (
      <ResourceListPanel>
        {installedPagination.items.map((entry) => {
          const { automation, project } = entry;
          return "problem" in automation ? (
            <AutomationProblemRow
              key={automation.id}
              automation={automation}
              project={project}
              onNavigate={onOpenDetail}
              onDelete={onDelete}
            />
          ) : (
            <OverviewRow
              key={automation.id}
              automation={automation}
              project={project}
              onNavigate={onOpenDetail}
              onEnabledChange={onEnabledChange}
              onRunNow={onRunNow}
              onDelete={onDelete}
            />
          );
        })}
      </ResourceListPanel>
    );
  }

  return (
    <ResourceCollectionPage
      id="automations-collection"
      description={t("collectionDescription")}
      modes={[
        {
          id: "installed",
          label: t("installed"),
          count: entries?.length ?? "pending",
        },
        { id: "browse", label: t("browse") },
      ]}
      activeMode={activeMode}
      onModeChange={onModeChange}
      actions={
        <ResourceCreateButton
          label={t("newAutomation")}
          shortLabel={t("newShort")}
          icon="Repeat"
          templates={localizedTemplates}
          onCreate={onCreateViaChat}
        />
      }
    >
      {activeMode === "browse" ? (
        <ResourceCollectionViewport contentClassName="space-y-3">
          <ResourceBrowseGrid>
            {localizedTemplates.map((template) => (
              <ResourceTemplateBrowseCard
                key={template.prompt}
                title={template.label}
                description={template.description}
                onUse={() => onCreateViaChat(template.prompt)}
              />
            ))}
          </ResourceBrowseGrid>
        </ResourceCollectionViewport>
      ) : (
        <ResourceCollectionViewport
          scrollId="automations-installed-results"
          viewportRef={setInstalledViewport}
          toolbar={
            <ResourceToolbar
              searchValue={query}
              searchPlaceholder={t("searchAutomations")}
              onSearchChange={setQuery}
              controls={
                <>
                  <ResourceFilterMenu
                    compact
                    groups={[
                      {
                        id: "projects",
                        label: t("projectsFilter"),
                        options: projectOptions,
                        selectedValues: projectFilters,
                        onChange: (values) =>
                          setProjectFilters(
                            values.filter(isAutomationProjectFilter),
                          ),
                      },
                      {
                        id: "status",
                        label: t("statusFilter"),
                        options: statusFilterOptions,
                        selectedValues: statusFilters,
                        onChange: (values) =>
                          setStatusFilters(
                            values.filter(isAutomationStatusFilter),
                          ),
                      },
                    ]}
                  />
                  <ResourceSortMenu
                    value={sortMode}
                    direction={sortDirection}
                    compact
                    options={[
                      {
                        id: "project",
                        label: t("projectLabel"),
                        disabled: projectBucketCount <= 1,
                      },
                      { id: "alpha", label: t("sortAutomationName") },
                    ]}
                    onChange={handleSortChange}
                  />
                </>
              }
            />
          }
          footer={
            hasInstalledPagination ? (
              <ResourcePagination
                page={installedPagination.page}
                pageSize={installedPagination.pageSize}
                total={installedPagination.total}
                visibleCount={installedPagination.visibleCount}
                onPageChange={installedPagination.setPage}
                scrollTargetId="automations-installed-results"
              />
            ) : undefined
          }
        >
          {body}
        </ResourceCollectionViewport>
      )}
    </ResourceCollectionPage>
  );
}
