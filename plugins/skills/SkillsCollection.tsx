import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { SkillProvider, SkillSummary } from "@bb/server-contract";
import {
  ResourceInfiniteScrollSentinel,
  useResourceInfiniteItems,
  useResourceViewportPageSize,
} from "@bb/shared-ui/resource-pagination";
import {
  ResourceCollectionPage,
  ResourceCollectionViewport,
  ResourceListPanel,
  ResourceFilterMenu,
  ResourceListState,
  ResourceOverflowMenu,
  ResourceRow,
  ResourceRowDetailChevron,
  ResourceSortMenu,
  ResourceToolbar,
  TOOLS_PAGE_BAND_CLASSES,
} from "@bb/shared-ui/resource-list";
import { BbLogo } from "@bb/shared-ui/bb-mark";
import { Icon } from "@bb/shared-ui/icon";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "@bb/shared-ui/confirm-delete-dialog";
import { CreateSkillButton } from "./create-skill";
import { ProvenancePill } from "./ProvenancePill";
import { SkillDetailView } from "./SkillDetailView";
import { skillScopeLabel } from "./skill-taxonomy";
import { experimental_getLocale, skillsI18n } from "./i18n";
import type { ProviderInfo } from "@bb/domain";
import {
  experimental_ProviderIcon as ProviderIcon,
  type MarkdownProps,
} from "@get-bb/plugin-sdk/app";

type ResourceProviderFilter =
  | "owner:bb"
  | "owner:shared"
  | `provider:${SkillProvider}`;
export type ProviderRoster = ReadonlyMap<string, ProviderInfo>;
type ResourceSkillSourceFilter = "included" | "bb-official" | "user";
type ResourceSortMode = "provider" | "alpha";
type ResourceSortDirection = "asc" | "desc";

const RESOURCE_SKILL_SOURCE_FILTERS: readonly ResourceSkillSourceFilter[] = [
  "included",
  "bb-official",
  "user",
];

function getSourceFilterOptions(locale: string) {
  return RESOURCE_SKILL_SOURCE_FILTERS.map((source) => ({
    id: source,
    label: skillSourceFilterLabel(source, locale),
  }));
}

function providerLabel(
  provider: SkillProvider | null,
  providerRoster: ProviderRoster,
): string {
  if (provider === null) return "bb";
  return providerRoster.get(provider)?.displayName ?? provider;
}

function soleProvider(skill: SkillSummary): SkillProvider | null {
  const [provider, ...others] = skill.providers;
  return provider !== undefined && others.length === 0 ? provider : null;
}

function isSharedSkill(skill: SkillSummary): boolean {
  return skill.providers.length > 1;
}

function sharedProvidersLabel(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
): string {
  return skill.providers
    .map((provider) => providerLabel(provider, providerRoster))
    .sort((left, right) => left.localeCompare(right))
    .join(", ");
}

function skillOwnerLabel(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
): string {
  return isSharedSkill(skill)
    ? skillsI18n.tFor(experimental_getLocale(), "shared")
    : providerLabel(soleProvider(skill), providerRoster);
}

function providerFilterId(provider: SkillProvider): ResourceProviderFilter {
  return `provider:${provider}`;
}

function filterProviderId(
  filter: ResourceProviderFilter,
): SkillProvider | null {
  return filter.startsWith("provider:")
    ? filter.slice("provider:".length)
    : null;
}

function skillOwnerFilterId(skill: SkillSummary): ResourceProviderFilter {
  if (isSharedSkill(skill)) return "owner:shared";
  const provider = soleProvider(skill);
  return provider === null ? "owner:bb" : providerFilterId(provider);
}

function skillProviderFilterIds(skill: SkillSummary): ResourceProviderFilter[] {
  return isSharedSkill(skill)
    ? ["owner:shared", ...skill.providers.map(providerFilterId)]
    : [skillOwnerFilterId(skill)];
}

function providerFilterLabel(
  filter: ResourceProviderFilter,
  providerRoster: ProviderRoster,
  locale: string = experimental_getLocale(),
): string {
  if (filter === "owner:bb") return "bb";
  if (filter === "owner:shared") return skillsI18n.tFor(locale, "shared");
  return providerLabel(filterProviderId(filter), providerRoster);
}

function skillSourceFilterId(skill: SkillSummary): ResourceSkillSourceFilter {
  if (skill.scope === "bb-builtin") return "bb-official";
  if (skill.scope === "plugin") return "included";
  return "user";
}

function skillSourceFilterLabel(
  source: ResourceSkillSourceFilter,
  locale: string = experimental_getLocale(),
): string {
  switch (source) {
    case "bb-official":
      return skillsI18n.tFor(locale, "bbOfficial");
    case "included":
      return skillsI18n.tFor(locale, "includedInPlugin");
    case "user":
      return skillsI18n.tFor(locale, "user");
  }
}

function isResourceSkillSourceFilter(
  value: string,
): value is ResourceSkillSourceFilter {
  return value === "included" || value === "bb-official" || value === "user";
}

function isResourceProviderFilter(
  value: string,
): value is ResourceProviderFilter {
  return (
    value === "owner:bb" ||
    value === "owner:shared" ||
    (value.startsWith("provider:") && value !== "provider:")
  );
}

export function ProviderLogo({
  providerId,
  provider,
  className,
}: {
  providerId: SkillProvider;
  provider?: ProviderInfo | undefined;
  className?: string;
}) {
  return (
    <ProviderIcon
      providerKind="agent"
      provider={provider ?? { id: providerId }}
      className={className}
    />
  );
}

export function SkillProvenanceTooltip({
  prefix,
  providerId,
  provider,
  name,
  shared = false,
}: {
  prefix: string;
  providerId: SkillProvider | null;
  provider?: ProviderInfo | undefined;
  name: string;
  shared?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{prefix}</span>
      <span
        data-provider-icon={shared ? "shared" : (providerId ?? "bb")}
        aria-hidden="true"
        className="flex size-3.5 shrink-0 items-center justify-center"
      >
        {shared ? (
          <Icon name="Layers" className="size-3.5" />
        ) : providerId === null ? (
          <BbLogo className="size-3.5 brightness-0 invert" />
        ) : (
          <ProviderLogo
            providerId={providerId}
            provider={provider}
            className="size-3.5"
          />
        )}
      </span>
      <span>{name}</span>
    </span>
  );
}

function SkillLeading({
  skill,
  providerRoster,
}: {
  skill: SkillSummary;
  providerRoster: ProviderRoster;
}) {
  if (isSharedSkill(skill)) {
    return <Icon name="Layers" className="size-6" />;
  }
  const provider = soleProvider(skill);
  if (provider !== null) {
    return (
      <ProviderLogo
        providerId={provider}
        provider={providerRoster.get(provider)}
        className="size-6"
      />
    );
  }
  return <BbLogo className="size-6" />;
}

function skillDescription(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
): string {
  return (
    skill.description ??
    skillScopeLabel(skill, providerLabelForScope(skill, providerRoster))
  );
}

function providerLabelForScope(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
): string | undefined {
  const provider = soleProvider(skill);
  return provider === null
    ? undefined
    : providerRoster.get(provider)?.displayName;
}

function providerPluginNameForSkill(skill: SkillSummary): string {
  if (skill.pluginId !== null) return skill.pluginId;
  const separatorIndex = skill.name.indexOf(":");
  return separatorIndex > 0 ? skill.name.slice(0, separatorIndex) : skill.name;
}

function providerPluginDisplayName(skill: SkillSummary): string {
  const name = providerPluginNameForSkill(skill).replace(/[-_]+/gu, " ");
  return name.length === 0 ? name : name[0].toUpperCase() + name.slice(1);
}

function includedPluginDescription(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
): string {
  return isSharedSkill(skill)
    ? skillsI18n.t("sharedDescription", {
        plugin: providerPluginDisplayName(skill),
        providers: sharedProvidersLabel(skill, providerRoster),
      })
    : skillsI18n.t("provider", {
        plugin: providerPluginDisplayName(skill),
        provider: providerLabel(soleProvider(skill), providerRoster),
      });
}

function IncludedPluginTooltip({
  skill,
  providerRoster,
}: {
  skill: SkillSummary;
  providerRoster: ProviderRoster;
}) {
  const { t } = skillsI18n.useI18n();
  const shared = isSharedSkill(skill);
  const provider = soleProvider(skill);
  return (
    <SkillProvenanceTooltip
      prefix={t("includedWithPrefix")}
      providerId={provider}
      provider={provider === null ? undefined : providerRoster.get(provider)}
      name={
        shared
          ? `${includedPluginDescription(skill, providerRoster)}.`
          : `${providerPluginDisplayName(skill)} plugin.`
      }
      shared={shared}
    />
  );
}

function skillMutationDisabledReason(
  skill: SkillSummary,
  providerRoster: ProviderRoster,
  locale: string = experimental_getLocale(),
): string {
  if (skill.scope === "bb-builtin")
    return skillsI18n.tFor(locale, "builtInSkill");
  if (skill.scope === "plugin")
    return skillsI18n.tFor(locale, "bundledWithPlugin");
  if (isSharedSkill(skill))
    return skillsI18n.tFor(locale, "readOnlySharedSkill");
  return skillsI18n.tFor(locale, "bundledWithProvider", {
    provider: providerLabel(soleProvider(skill), providerRoster),
  });
}

function renderSkillsBrowseDescription(t: ReturnType<typeof skillsI18n.useT>) {
  return (
    <>
      {t("browseDescPrefix")}
      <a
        href="https://skills.sh"
        target="_blank"
        rel="noreferrer"
        className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        skills.sh
      </a>
      {t("browseDescSuffix")}
    </>
  );
}

const PREFETCH_HOVER_INTENT_MS = 150;

function SkillRow({
  skill,
  providerRoster,
  onSelect,
  onPrefetch,
}: {
  skill: SkillSummary;
  providerRoster: ProviderRoster;
  onSelect: () => void;
  onPrefetch?: (skill: SkillSummary) => void;
}) {
  const translateAction = skillsI18n.useT();

  const { t } = skillsI18n.useI18n();
  const description = skillDescription(skill, providerRoster);
  const prefetchTimer = useRef<number | null>(null);
  const cancelScheduledPrefetch = () => {
    if (prefetchTimer.current === null) return;
    window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = null;
  };
  const schedulePrefetch = () => {
    if (prefetchTimer.current !== null) return;
    prefetchTimer.current = window.setTimeout(() => {
      prefetchTimer.current = null;
      onPrefetch?.(skill);
    }, PREFETCH_HOVER_INTENT_MS);
  };
  useEffect(() => cancelScheduledPrefetch, []);
  return (
    <div
      onPointerEnter={schedulePrefetch}
      onPointerLeave={cancelScheduledPrefetch}
      onFocus={schedulePrefetch}
      onBlur={cancelScheduledPrefetch}
    >
      <ResourceRow
        leading={<SkillLeading skill={skill} providerRoster={providerRoster} />}
        title={skill.name}
        titleMeta={
          skill.scope === "bb-builtin" ? (
            <ProvenancePill label={t("bbOfficial")} />
          ) : skill.scope === "plugin" ? (
            <ProvenancePill
              label={t("included")}
              tooltip={
                <IncludedPluginTooltip
                  skill={skill}
                  providerRoster={providerRoster}
                />
              }
              accessibleLabel={translateAction("includedA11y", {
                name: skill.name,
                plugin: includedPluginDescription(skill, providerRoster),
              })}
            />
          ) : undefined
        }
        description={description}
        onOpen={onSelect}
        trailingVisual={<ResourceRowDetailChevron />}
      />
    </div>
  );
}

interface SkillsOverviewProps {
  skills: readonly SkillSummary[];
  providerRoster: ProviderRoster;
  isLoading: boolean;
  hasError: boolean;
  query?: string;
  activeMode?: SkillsCollectionMode;
  browseContent?: ReactNode;
  onCreateSkill: (prompt?: string) => void;
  onSelectSkill: (skill: SkillSummary) => void;
  onPrefetchSkill?: (skill: SkillSummary) => void;
  onQueryChange?: (query: string) => void;
  onRetry?: () => void;
}

type SkillsCollectionMode = "library" | "browse";

export function SkillsOverview({
  skills,
  providerRoster,
  isLoading,
  hasError,
  query = "",
  activeMode = "library",
  browseContent,
  onCreateSkill,
  onSelectSkill,
  onPrefetchSkill,
  onQueryChange = () => {},
  onRetry,
}: SkillsOverviewProps) {
  const { locale, t } = skillsI18n.useI18n();
  const [providerFilters, setProviderFilters] = useState<
    ResourceProviderFilter[]
  >([]);
  const [sourceFilters, setSourceFilters] = useState<
    ResourceSkillSourceFilter[]
  >([]);
  const [sortMode, setSortMode] = useState<ResourceSortMode>("alpha");
  const [sortDirection, setSortDirection] =
    useState<ResourceSortDirection>("asc");
  const [libraryViewport, setLibraryViewport] = useState<HTMLDivElement | null>(
    null,
  );
  const normalizedQuery = query.trim().toLowerCase();
  const libraryResetKey = [
    normalizedQuery,
    providerFilters.join(","),
    sourceFilters.join(","),
    sortMode,
    sortDirection,
  ].join("\u0000");
  const libraryPageSize = useResourceViewportPageSize(libraryViewport, {
    resetKey: libraryResetKey,
  });
  const providerCounts = useMemo(() => {
    const counts = new Map<ResourceProviderFilter, number>();
    for (const skill of skills) {
      for (const provider of skillProviderFilterIds(skill)) {
        counts.set(provider, (counts.get(provider) ?? 0) + 1);
      }
    }
    return counts;
  }, [skills]);
  const providerBucketCount = useMemo(
    () => new Set(skills.map(skillOwnerFilterId)).size,
    [skills],
  );
  const providerOptions = useMemo(() => {
    const present = new Set<ResourceProviderFilter>([
      "owner:bb",
      ...providerCounts.keys(),
      ...providerFilters,
    ]);
    const ordered = [...present].sort((left, right) =>
      left === "owner:bb" || right === "owner:bb"
        ? Number(left !== "owner:bb") - Number(right !== "owner:bb")
        : providerFilterLabel(left, providerRoster, locale).localeCompare(
            providerFilterLabel(right, providerRoster, locale),
          ),
    );
    return ordered.map((filter) => {
      const providerId = filterProviderId(filter);
      return {
        id: filter,
        label: providerFilterLabel(filter, providerRoster, locale),
        leading:
          providerId !== null ? (
            <ProviderLogo
              providerId={providerId}
              provider={providerRoster.get(providerId)}
              className="size-4"
            />
          ) : filter === "owner:shared" ? (
            <Icon name="Layers" className="size-4" />
          ) : (
            <BbLogo className="size-4" />
          ),
        disabled:
          !providerCounts.has(filter) && !providerFilters.includes(filter),
      };
    });
  }, [locale, providerCounts, providerRoster, providerFilters]);
  const sourceFilterOptions = useMemo(
    () => getSourceFilterOptions(locale),
    [locale],
  );
  if (sortMode === "provider" && providerBucketCount <= 1) {
    setSortMode("alpha");
    setSortDirection("asc");
  }
  const visibleSkills = useMemo(() => {
    const filtered = skills.filter((skill) => {
      const source = skillSourceFilterId(skill);
      if (sourceFilters.length > 0 && !sourceFilters.includes(source)) {
        return false;
      }
      if (
        providerFilters.length > 0 &&
        !skillProviderFilterIds(skill).some((provider) =>
          providerFilters.includes(provider),
        )
      ) {
        return false;
      }
      return (
        normalizedQuery === "" ||
        [
          skill.name,
          skill.description ?? "",
          skillOwnerLabel(skill, providerRoster),
          sharedProvidersLabel(skill, providerRoster),
          skillScopeLabel(skill, providerLabelForScope(skill, providerRoster)),
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery)
      );
    });
    return [...filtered].sort((left, right) => {
      const officialResult =
        Number(left.scope !== "bb-builtin") -
        Number(right.scope !== "bb-builtin");
      if (officialResult !== 0) return officialResult;
      const base =
        sortMode === "provider"
          ? skillOwnerLabel(left, providerRoster).localeCompare(
              skillOwnerLabel(right, providerRoster),
            ) || left.name.localeCompare(right.name)
          : left.name.localeCompare(right.name);
      if (base !== 0) return sortDirection === "asc" ? base : -base;
      return left.filePath.localeCompare(right.filePath);
    });
  }, [
    normalizedQuery,
    providerRoster,
    providerFilters,
    skills,
    sortDirection,
    sortMode,
    sourceFilters,
  ]);
  const libraryList = useResourceInfiniteItems(visibleSkills, {
    pageSize: libraryPageSize,
    resetKey: libraryResetKey,
  });
  const handleSortChange = useCallback(
    (nextSort: string) => {
      if (nextSort !== "provider" && nextSort !== "alpha") return;
      if (nextSort === "provider" && providerBucketCount <= 1) return;
      if (nextSort === sortMode) {
        setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
        return;
      }
      setSortMode(nextSort);
      setSortDirection("asc");
    },
    [providerBucketCount, sortMode],
  );
  const libraryBody = hasError ? (
    <ResourceListState
      state="error"
      message={t("couldntLoadSkills")}
      onRetry={onRetry}
    />
  ) : isLoading ? (
    <ResourceListState state="loading" message={t("loadingSkills")} />
  ) : visibleSkills.length === 0 ? (
    <ResourceListState
      state="empty"
      message={
        normalizedQuery === ""
          ? skills.length === 0
            ? t("noSkillsInLibrary")
            : t("noSkillsMatchFilters")
          : sourceFilters.length > 0 || providerFilters.length > 0
            ? t("noSkillsMatchQueryWithFilters", { query })
            : t("noSkillsMatchQuery", { query })
      }
    />
  ) : (
    <>
      <ResourceListPanel>
        {libraryList.items.map((skill) => (
          <SkillRow
            key={`${skill.scope}-${skill.providers.join(",")}-${skill.name}-${skill.filePath}`}
            skill={skill}
            providerRoster={providerRoster}
            onSelect={() => onSelectSkill(skill)}
            onPrefetch={onPrefetchSkill}
          />
        ))}
      </ResourceListPanel>
      <ResourceInfiniteScrollSentinel
        itemCount={libraryList.items.length}
        hasMore={libraryList.hasMore}
        onLoadMore={libraryList.loadMore}
      />
    </>
  );

  return (
    <ResourceCollectionPage
      id="skills-collection"
      description={
        activeMode === "browse"
          ? renderSkillsBrowseDescription(t)
          : t("libraryDescription")
      }
      bandClassName={TOOLS_PAGE_BAND_CLASSES}
    >
      {activeMode === "browse" ? (
        browseContent
      ) : (
        <ResourceCollectionViewport
          scrollId="skills-library-results"
          viewportRef={setLibraryViewport}
          bandClassName={TOOLS_PAGE_BAND_CLASSES}
          toolbar={
            <ResourceToolbar
              searchValue={query}
              searchPlaceholder={t("searchSkills")}
              onSearchChange={onQueryChange}
              action={<CreateSkillButton onCreate={onCreateSkill} />}
              controls={
                <>
                  <ResourceFilterMenu
                    compact
                    groups={[
                      {
                        id: "type",
                        label: t("filterType"),
                        options: sourceFilterOptions,
                        selectedValues: sourceFilters,
                        onChange: (values) =>
                          setSourceFilters(
                            values.filter(isResourceSkillSourceFilter),
                          ),
                      },
                      {
                        id: "provider",
                        label: t("filterProvider"),
                        options: providerOptions,
                        selectedValues: providerFilters,
                        onChange: (values) =>
                          setProviderFilters(
                            values.filter(isResourceProviderFilter),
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
                        id: "provider",
                        label: t("filterProvider"),
                        disabled: providerBucketCount <= 1,
                      },
                      { id: "alpha", label: t("sortSkillName") },
                    ]}
                    onChange={handleSortChange}
                  />
                </>
              }
            />
          }
        >
          <div className={TOOLS_PAGE_BAND_CLASSES}>{libraryBody}</div>
        </ResourceCollectionViewport>
      )}
    </ResourceCollectionPage>
  );
}

interface SkillDetailDialogViewProps {
  skill: SkillSummary | null;
  providerRoster: ProviderRoster;
  files: readonly string[];
  selectedPath: string;
  onSelectPath: (path: string) => void;
  content: string;
  isLoadingContent: boolean;
  isContentError: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canOpenInEditor: boolean;
  isDeleting: boolean;
  markdownDocument?: MarkdownProps["experimental_document"];
  onEdit: () => void;
  onRetry: () => void;
  onDelete: () => void;
  onOpenInEditor: () => void;
}

export function SkillDetailDialogView({
  skill,
  providerRoster,
  files,
  selectedPath,
  onSelectPath,
  content,
  isLoadingContent,
  isContentError,
  canEdit,
  canDelete,
  canOpenInEditor,
  isDeleting,
  markdownDocument,
  onEdit,
  onRetry,
  onDelete,
  onOpenInEditor,
}: SkillDetailDialogViewProps) {
  const translateAction = skillsI18n.useT();

  const { locale, t } = skillsI18n.useI18n();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const skillId = skill?.id;
  const [confirmingDeleteSkillId, setConfirmingDeleteSkillId] =
    useState(skillId);
  if (confirmingDeleteSkillId !== skillId) {
    setConfirmingDeleteSkillId(skillId);
    setConfirmingDelete(false);
  }

  if (skill === null) return null;
  const bundledPluginName =
    skill.scope === "plugin" ? providerPluginNameForSkill(skill) : null;
  const importedProvider = soleProvider(skill);
  const disabledReason = skillMutationDisabledReason(
    skill,
    providerRoster,
    locale,
  );
  const canEditSelectedPath = canEdit && selectedPath === "SKILL.md";
  const headerActions =
    skill.scope !== "plugin" &&
    (canEdit || canDelete || canOpenInEditor) &&
    !confirmingDelete ? (
      <ResourceOverflowMenu
        label={t("skillActionsAria", { name: skill.name })}
        items={[
          {
            label: t("edit"),
            icon: "Edit" as const,
            disabled: !canEditSelectedPath,
            disabledReason: !canEdit
              ? disabledReason
              : selectedPath !== "SKILL.md"
                ? t("onlySkillMdEditable")
                : undefined,
            onSelect: onEdit,
          },
          ...(canOpenInEditor
            ? [
                {
                  label: t("openSource"),
                  icon: "ExternalLink" as const,
                  onSelect: onOpenInEditor,
                },
              ]
            : []),
          { kind: "separator" as const },
          {
            label: t("delete"),
            icon: "Trash2" as const,
            tone: "destructive" as const,
            disabled: !canDelete,
            disabledReason: !canDelete ? disabledReason : undefined,
            onSelect: () => setConfirmingDelete(true),
          },
        ]}
      />
    ) : null;
  return (
    <SkillDetailView
      leading={<SkillLeading skill={skill} providerRoster={providerRoster} />}
      title={skill.name}
      path={skill.filePath}
      titleBadge={
        skill.scope === "bb-builtin"
          ? {
              label: t("bbOfficial"),
              tooltip: t("shipsWithBb"),
              accessibleLabel: translateAction("officialA11y", {
                name: skill.name,
              }),
            }
          : bundledPluginName !== null
            ? {
                label: t("included"),
                tooltip: (
                  <IncludedPluginTooltip
                    skill={skill}
                    providerRoster={providerRoster}
                  />
                ),
                accessibleLabel: translateAction("includedA11y", {
                  name: skill.name,
                  plugin: includedPluginDescription(skill, providerRoster),
                }),
              }
            : isSharedSkill(skill)
              ? {
                  label: t("shared"),
                  tooltip: t("readByProviders", {
                    providers: sharedProvidersLabel(skill, providerRoster),
                  }),
                  accessibleLabel: translateAction("sharedA11y", {
                    name: skill.name,
                    providers: sharedProvidersLabel(skill, providerRoster),
                  }),
                }
              : importedProvider !== null
                ? {
                    label: t("imported"),
                    tooltip: (
                      <SkillProvenanceTooltip
                        prefix={t("discoveredFromPrefix")}
                        providerId={importedProvider}
                        provider={providerRoster.get(importedProvider)}
                        name={providerLabel(importedProvider, providerRoster)}
                      />
                    ),
                    accessibleLabel: translateAction("importedA11y", {
                      name: skill.name,
                      provider: providerLabel(importedProvider, providerRoster),
                    }),
                  }
                : undefined
      }
      files={files.length > 0 ? files : ["SKILL.md"]}
      markdownDocument={markdownDocument}
      selectedPath={selectedPath}
      onSelectFile={onSelectPath}
      contentState={
        isContentError
          ? {
              kind: "error",
              message: t("failedToLoadFile", { path: selectedPath }),
              onRetry,
            }
          : isLoadingContent
            ? { kind: "loading" }
            : { kind: "ready", content }
      }
      overflowMenu={headerActions}
      footer={
        <ConfirmDeleteDialog
          open={confirmingDelete}
          onOpenChange={(open) => {
            if (!isDeleting) setConfirmingDelete(open);
          }}
        >
          <ConfirmDeleteDialogContent
            title={t("deleteSkillTitle")}
            description={t("deleteSkillDesc", { name: skill.name })}
            confirmLabel={t("deleteSkillConfirm")}
            pending={isDeleting}
            onConfirm={onDelete}
            onCancel={() => setConfirmingDelete(false)}
          />
        </ConfirmDeleteDialog>
      }
    />
  );
}
