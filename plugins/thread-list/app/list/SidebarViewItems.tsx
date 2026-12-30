import type { ReactNode } from "react";
import { experimental_useThreadListContributions } from "@get-bb/plugin-sdk/app";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Icon } from "@/components/ui/icon";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuPortal,
} from "@/components/ui/dropdown-menu";
import type { SidebarSectionId } from "../model/sidebar-section-id.js";
import type { HeaderCreationActions } from "./SidebarHeaderControls.js";
import { ThreadListVisibilityMenuItems } from "./ThreadListVisibility.js";
import { threadListI18n } from "../i18n.js";
import {
  sidebarThreadLifecyclesAtom,
  sidebarOrganizationModeAtom,
  sidebarChronologicalSortAtom,
  sidebarDateGroupingAtom,
  sidebarSeparateAutomationThreadsAtom,
  sidebarSortDirectionAtom,
  sidebarGroupThreadsByEnvironmentAtom,
  sidebarEnvironmentGroupingAtom,
  sidebarGroupByReadStatusAtom,
  sidebarShowProviderIconsAtom,
  sidebarShowRowMetadataAtom,
  sidebarShowProjectNamesAtom,
  sidebarShowEmptyProjectsAtom,
} from "../preferences/atoms.js";

const SIDEBAR_ORGANIZE_OPTIONS = [
  { labelKey: "byProject", mode: "project" },
  { labelKey: "byMachine", mode: "machine" },
  { labelKey: "custom", mode: "chronological" },
] as const;

const SIDEBAR_SORT_OPTIONS = [
  { labelKey: "updatedAt", sort: "updated", direction: "descending" },
  { labelKey: "createdAt", sort: "created", direction: "descending" },
  { labelKey: "alphabetical", sort: "alpha", direction: "ascending" },
] as const;

type SidebarViewPage = "organize" | "sort" | "filter";

export function SidebarHeaderMenuContents({
  creation,
  anchorSectionId,
  compact,
  page,
  onPageChange,
  children,
}: {
  creation: HeaderCreationActions;
  anchorSectionId?: SidebarSectionId;
  compact: boolean;
  page: SidebarViewPage | null;
  onPageChange: (page: SidebarViewPage | null) => void;
  children?: ReactNode;
}) {
  const { t } = threadListI18n.useI18n();
  if (compact && page) {
    return (
      <>
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault();
            onPageChange(null);
          }}
        >
          <Icon name="ChevronLeft" />
          {t("back")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <SidebarViewItems page={page} />
      </>
    );
  }
  return (
    <>
      <DropdownMenuItem
        disabled={!creation.onNewSection || creation.isCreatingSection}
        onSelect={() => creation.onNewSection?.(anchorSectionId)}
      >
        <Icon name="SectionAdd" />
        {t("newSection")}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {(
        [
          { page: "organize", label: t("organize"), icon: "Layers" },
          { page: "sort", label: t("sortBy"), icon: "ArrowUpDown" },
          { page: "filter", label: t("filter"), icon: "SlidersHorizontal" },
        ] as const
      ).map((item) =>
        compact ? (
          <DropdownMenuItem
            key={item.page}
            className="[&>[data-icon-root]:last-child]:size-3 [&>[data-icon-root]:last-child]:text-subtle-foreground"
            onSelect={(event) => {
              event.preventDefault();
              onPageChange(item.page);
            }}
          >
            <Icon name={item.icon} />
            {item.label}
            <Icon name="ChevronRight" className="ml-auto" />
          </DropdownMenuItem>
        ) : (
          <DropdownMenuSub key={item.page}>
            <DropdownMenuSubTrigger className="[&>[data-icon-root]:last-child]:size-3 [&>[data-icon-root]:last-child]:text-subtle-foreground">
              <Icon name={item.icon} />
              {item.label}
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent
                className={
                  item.page === "organize"
                    ? "min-w-32"
                    : "w-max min-w-28 max-w-64"
                }
              >
                <SidebarViewItems page={item.page} />
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        ),
      )}
      {children ? (
        <>
          <DropdownMenuSeparator />
          {children}
        </>
      ) : (
        <ThreadListVisibilityMenuItems />
      )}
    </>
  );
}

function SidebarViewItems({ page }: { page: SidebarViewPage }) {
  const { t } = threadListI18n.useI18n();
  const [lifecycles, setLifecycles] = useAtom(sidebarThreadLifecyclesAtom);
  const [organization, setOrganization] = useAtom(sidebarOrganizationModeAtom);
  const { groupings } = experimental_useThreadListContributions({
    rootThreadIds: [],
    groupingKey: null,
  });
  const [dates, setDates] = useAtom(sidebarDateGroupingAtom);
  const [separate, setSeparate] = useAtom(sidebarSeparateAutomationThreadsAtom);
  const [sort, setSort] = useAtom(sidebarChronologicalSortAtom);
  const [savedDirection, setDirection] = useAtom(sidebarSortDirectionAtom);
  const setEnvironmentGrouping = useSetAtom(sidebarEnvironmentGroupingAtom);
  const groupByEnvironment = useAtomValue(sidebarGroupThreadsByEnvironmentAtom);
  const [groupByReadStatus, setGroupByReadStatus] = useAtom(
    sidebarGroupByReadStatusAtom,
  );
  const [showProviderIcons, setShowProviderIcons] = useAtom(
    sidebarShowProviderIconsAtom,
  );
  const [showRowMetadata, setShowRowMetadata] = useAtom(
    sidebarShowRowMetadataAtom,
  );
  const [showProjectNames, setShowProjectNames] = useAtom(
    sidebarShowProjectNamesAtom,
  );
  const [showEmptyProjects, setShowEmptyProjects] = useAtom(
    sidebarShowEmptyProjectsAtom,
  );
  const selectedSort = sort === "none" ? "updated" : sort;
  if (page === "filter") {
    return (
      <DropdownMenuGroup aria-label={t("filter")}>
        {(["active", "archived"] as const).map((lifecycle) => {
          const checked = lifecycles.includes(lifecycle);
          const required = checked && lifecycles.length === 1;
          return (
            <DropdownMenuItem
              key={lifecycle}
              role="menuitemcheckbox"
              aria-checked={checked}
              title={required ? t("keepAtLeastOneFilter") : undefined}
              onSelect={(event) => {
                event.preventDefault();
                if (required) return;
                setLifecycles(
                  checked
                    ? lifecycles.filter((value) => value !== lifecycle)
                    : [...lifecycles, lifecycle],
                );
              }}
            >
              {lifecycle === "active" ? t("active") : t("archived")}
              <span className="ml-auto inline-flex size-4 items-center justify-center">
                {checked && <Icon name="Check" className="size-4" />}
              </span>
            </DropdownMenuItem>
          );
        })}
        {organization === "project" && (
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={showEmptyProjects}
            onSelect={(event) => {
              event.preventDefault();
              setShowEmptyProjects(!showEmptyProjects);
            }}
          >
            {t("emptyProjects")}
            <span className="ml-auto inline-flex size-4 items-center justify-center">
              {showEmptyProjects && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
    );
  }
  if (page === "organize") {
    return (
      <>
        <DropdownMenuGroup aria-label={t("sections")}>
          <DropdownMenuLabel>{t("sections")}</DropdownMenuLabel>
          {[
            ...SIDEBAR_ORGANIZE_OPTIONS.map((option) => ({
              label: t(option.labelKey),
              mode: option.mode,
            })),
            ...groupings.map((grouping) => ({
              label: grouping.title,
              mode: grouping.key,
            })),
          ].map((option) => (
            <DropdownMenuItem
              key={option.mode}
              role="menuitemradio"
              aria-checked={organization === option.mode}
              onSelect={(event) => {
                event.preventDefault();
                setOrganization(option.mode);
              }}
            >
              {option.label}
              <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
                {organization === option.mode && (
                  <Icon name="Check" className="size-4" />
                )}
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup aria-label={t("groups")}>
          <DropdownMenuLabel>{t("groups")}</DropdownMenuLabel>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={groupByEnvironment}
            onSelect={(event) => {
              event.preventDefault();
              setEnvironmentGrouping(!groupByEnvironment);
              if (!groupByEnvironment) setGroupByReadStatus(false);
            }}
          >
            {t("byEnvironment")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {groupByEnvironment && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={groupByReadStatus}
            onSelect={(event) => {
              event.preventDefault();
              setGroupByReadStatus(!groupByReadStatus);
            }}
          >
            {t("byReadStatus")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {groupByReadStatus && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={dates && !groupByReadStatus}
            disabled={organization !== "chronological" || sort === "alpha"}
            onSelect={(event) => {
              event.preventDefault();
              setDates(!(dates && !groupByReadStatus));
            }}
          >
            {t("byDate")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {dates && !groupByReadStatus && (
                <Icon name="Check" className="size-4" />
              )}
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={separate}
            onSelect={(event) => {
              event.preventDefault();
              setSeparate(!separate);
            }}
          >
            {t("separateAutomationThreads")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {separate && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup aria-label={t("rows")}>
          <DropdownMenuLabel>{t("rows")}</DropdownMenuLabel>
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={showProviderIcons}
            onSelect={(event) => {
              event.preventDefault();
              setShowProviderIcons(!showProviderIcons);
            }}
          >
            {t("providerIcons")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {showProviderIcons && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>

          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={showRowMetadata}
            onSelect={(event) => {
              event.preventDefault();
              setShowRowMetadata(!showRowMetadata);
            }}
          >
            {t("metadata")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {showRowMetadata && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>

          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={showProjectNames}
            onSelect={(event) => {
              event.preventDefault();
              setShowProjectNames(!showProjectNames);
            }}
          >
            {t("projectNames")}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {showProjectNames && <Icon name="Check" className="size-4" />}
            </span>
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </>
    );
  }
  return (
    <DropdownMenuGroup aria-label={t("sort")}>
      {SIDEBAR_SORT_OPTIONS.map((option) => {
        const optionLabel = t(option.labelKey);
        const selected = selectedSort === option.sort;
        const direction =
          savedDirection === "default" ? option.direction : savedDirection;
        const nextDirection = selected
          ? direction === "ascending"
            ? "descending"
            : "ascending"
          : option.direction;
        const directionText = t(direction);
        const nextDirectionText = t(nextDirection);
        const selectedAnnouncement = t("sortOptionAnnouncement", {
          label: optionLabel,
          direction: directionText,
          nextDirection: nextDirectionText,
        });
        return (
          <DropdownMenuItem
            key={option.sort}
            role="menuitemradio"
            aria-checked={selected}
            aria-label={selected ? selectedAnnouncement : optionLabel}
            onSelect={(event) => {
              event.preventDefault();
              setSort(option.sort);
              setDirection(nextDirection);
            }}
          >
            {optionLabel}
            {selected && (
              <span className="sr-only">
                {selectedAnnouncement.slice(optionLabel.length)}
              </span>
            )}
            <span className="ml-auto inline-flex size-4 shrink-0 items-center justify-center">
              {selected && (
                <Icon
                  name={direction === "ascending" ? "ArrowUp" : "ArrowDown"}
                  className="size-4"
                />
              )}
            </span>
          </DropdownMenuItem>
        );
      })}
    </DropdownMenuGroup>
  );
}
