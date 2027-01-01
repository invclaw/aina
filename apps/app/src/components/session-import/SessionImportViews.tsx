import type {
  SessionImportListEntry,
  SessionImportProviderSummary,
} from "@bb/server-contract";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Badge } from "@bb/shared-ui/badge";
import { Button } from "@bb/shared-ui/button";
import { Checkbox } from "@bb/shared-ui/checkbox";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { ProviderIcon } from "@/components/plugin/ProviderIcon";
import { formatRelativeTime } from "@/lib/relative-time";
import type {
  SessionImportFolderGroup,
  SessionImportSort,
} from "./agent-session-groups";
import { sessionImportI18n } from "./session-import-i18n";

export function providerIconSpec(provider: SessionImportProviderSummary) {
  return {
    id: provider.providerId,
    logoUrl: provider.logoUrl,
    ...(provider.icon ? { icon: { glyph: provider.icon } } : {}),
    ...(provider.iconTint ? { strings: { iconTint: provider.iconTint } } : {}),
  };
}

function formatSessionTime(
  value: string | null | undefined,
  now: number,
  locale: string,
): string {
  if (!value) return "";
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return "";
  return formatRelativeTime({ timestamp: ms, now, locale });
}

export function SessionImportProviderList({
  isPending,
  isError,
  error,
  singleProviderMode,
  resolvedHostId,
  providers,
  onRetry,
  onSelectProvider,
}: {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  singleProviderMode: boolean;
  resolvedHostId: string | null;
  providers: readonly SessionImportProviderSummary[];
  onRetry: () => void;
  onSelectProvider: (providerId: string) => void;
}) {
  const { t } = sessionImportI18n.useTranslate();

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {isPending ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <ActivityMotion
            motion="spin"
            icon="Spinner"
            iconClassName="size-4"
            aria-hidden
          />
          {singleProviderMode
            ? t("loadingAgentConversations")
            : t("scanningLocalStores")}
        </div>
      ) : isError ? (
        <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
          <Icon
            name="AlertCircle"
            className="size-6 text-destructive"
            aria-hidden
          />
          <p className="text-sm text-muted-foreground">
            {error instanceof Error ? error.message : t("scanErrorFallback")}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            {t("tryAgain")}
          </Button>
        </div>
      ) : resolvedHostId === null ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <Icon
            name="Laptop"
            className="size-6 text-muted-foreground"
            aria-hidden
          />
          <p className="text-sm font-medium text-foreground">
            {t("noOnlineMachineTitle")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("noOnlineMachineDesc")}
          </p>
        </div>
      ) : singleProviderMode ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <Icon
            name="MessageSquare"
            className="size-6 text-muted-foreground"
            aria-hidden
          />
          <p className="text-sm font-medium text-foreground">
            {t("notAvailableTitle")}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("notAvailableDesc")}
          </p>
        </div>
      ) : providers.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <Icon
            name="MessageSquare"
            className="size-6 text-muted-foreground"
            aria-hidden
          />
          <p className="text-sm font-medium text-foreground">
            {t("noStoresTitle")}
          </p>
          <p className="text-xs text-muted-foreground">{t("noStoresDesc")}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {providers.map((provider) => {
            const hasSources = provider.sources.length > 0;
            return (
              <li key={provider.providerId}>
                <button
                  type="button"
                  disabled={!hasSources}
                  onClick={() => onSelectProvider(provider.providerId)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors",
                    hasSources
                      ? "hover:bg-state-hover"
                      : "cursor-not-allowed opacity-60",
                  )}
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-recessed">
                    <ProviderIcon
                      providerKind="agent"
                      provider={providerIconSpec(provider)}
                      className="size-4"
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {provider.displayName}
                    </span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {hasSources
                        ? provider.sources.length === 1
                          ? provider.sources[0]?.path
                          : t("localHistoryStoresCount", {
                              count: provider.sources.length,
                            })
                        : t("noLocalHistoryDir")}
                    </span>
                  </span>
                  {hasSources ? (
                    <Icon
                      name="ChevronRight"
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                  ) : (
                    <Badge variant="outline" className="font-normal">
                      {t("emptyBadge")}
                    </Badge>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function SessionImportFolderList({
  filteredFolders,
  selectedSessions,
  selectableCount,
  selectedAcrossFoldersCount,
  allAcrossFoldersSelected,
  totalSessionsCount,
  totalImportedCount,
  totalUnimportedCount,
  hideImported,
  search,
  isImporting,
  hasNextPage,
  isFetchingNextPage,
  onToggleSelectAll,
  onToggleHideImported,
  onSelectFolder,
  onLoadMore,
}: {
  filteredFolders: readonly SessionImportFolderGroup[];
  selectedSessions: ReadonlyMap<string, SessionImportListEntry>;
  selectableCount: number;
  selectedAcrossFoldersCount: number;
  allAcrossFoldersSelected: boolean;
  totalSessionsCount: number;
  totalImportedCount: number;
  totalUnimportedCount: number;
  hideImported: boolean;
  search: string;
  isImporting: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onToggleSelectAll: () => void;
  onToggleHideImported: () => void;
  onSelectFolder: (folderId: string) => void;
  onLoadMore: () => void;
}) {
  const { t } = sessionImportI18n.useTranslate();

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs">
        {selectableCount > 0 ? (
          <label
            className={cn(
              "flex min-w-0 items-center gap-3",
              isImporting
                ? "cursor-default text-muted-foreground"
                : "cursor-pointer text-foreground",
            )}
          >
            <Checkbox
              checked={allAcrossFoldersSelected}
              disabled={isImporting}
              onCheckedChange={onToggleSelectAll}
              aria-label={t("selectAllConversationsAria")}
            />
            <span className="font-medium">
              {allAcrossFoldersSelected
                ? t("allSelectedCount", { count: selectedAcrossFoldersCount })
                : t("selectAllCount", { count: selectableCount })}
            </span>
          </label>
        ) : (
          <span className="inline-flex items-center gap-2 font-medium text-success">
            <Icon name="CircleCheck" className="size-4" aria-hidden />
            {t("allConversationsImportedCount", { count: totalSessionsCount })}
          </span>
        )}
        <div className="flex shrink-0 items-center gap-3">
          {totalImportedCount > 0 && totalUnimportedCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums text-muted-foreground">
              <Icon
                name="CircleCheck"
                className="size-3.5 text-success"
                aria-hidden
              />
              {t("importedProgressFraction", {
                imported: totalImportedCount,
                total: totalSessionsCount,
              })}
            </span>
          ) : totalImportedCount === 0 ? (
            <span className="tabular-nums text-muted-foreground">
              {totalSessionsCount === 1
                ? t("conversationCountOne")
                : t("conversationCountMany", { count: totalSessionsCount })}
            </span>
          ) : null}
          {totalImportedCount > 0 && totalUnimportedCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onToggleHideImported}
            >
              {hideImported ? t("showImported") : t("hideImported")}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {filteredFolders.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-muted-foreground">
            {search.trim().length > 0
              ? t("noFoldersMatch", { query: search })
              : t("allFoldersImported")}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filteredFolders.map((folder) => {
              const selectedInFolder = folder.sessions.filter((session) =>
                selectedSessions.has(session.sessionId),
              ).length;
              const remainingInFolder =
                folder.sessions.length - folder.importedCount;
              const folderAllImported =
                folder.sessions.length > 0 && remainingInFolder === 0;
              return (
                <li key={folder.id}>
                  <button
                    type="button"
                    onClick={() => onSelectFolder(folder.id)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-state-hover"
                  >
                    <Icon
                      name={folderAllImported ? "CircleCheck" : "Folder"}
                      className={cn(
                        "size-4 shrink-0",
                        folderAllImported
                          ? "text-success"
                          : "text-muted-foreground",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          "block truncate text-sm font-medium",
                          folderAllImported
                            ? "text-muted-foreground"
                            : "text-foreground",
                        )}
                      >
                        {folder.name}
                      </span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {folder.path}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      {selectedInFolder > 0 ? (
                        <Badge variant="default">
                          {t("selectedBadge", { count: selectedInFolder })}
                        </Badge>
                      ) : null}
                      {folderAllImported ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                          {t("allFolderImportedCount", {
                            count: folder.sessions.length,
                          })}
                        </span>
                      ) : folder.importedCount > 0 ? (
                        <>
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {t("folderImportedFraction", {
                              imported: folder.importedCount,
                              total: folder.sessions.length,
                            })}
                          </span>
                          <Badge
                            variant="secondary"
                            className="font-normal tabular-nums"
                          >
                            {t("newBadge", { count: remainingInFolder })}
                          </Badge>
                        </>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="font-normal tabular-nums"
                        >
                          {folder.sessions.length === 1
                            ? t("conversationCountOne")
                            : t("conversationCountMany", {
                                count: folder.sessions.length,
                              })}
                        </Badge>
                      )}
                      <Icon
                        name="ChevronRight"
                        className="size-4 text-muted-foreground"
                        aria-hidden
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {hasNextPage ? (
          <div className="border-t border-border p-3 text-center">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isFetchingNextPage || isImporting}
              onClick={onLoadMore}
            >
              {isFetchingNextPage
                ? t("loadingMore")
                : t("loadMoreConversations")}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

export function SessionImportConversationList({
  activeFolder,
  visibleSessions,
  selectedSessions,
  selectableCount,
  selectedInFolderCount,
  allInFolderSelected,
  hideImported,
  search,
  sort,
  renderNow,
  isImporting,
  hasNextPage,
  isFetchingNextPage,
  onToggleSelectAll,
  onToggleHideImported,
  onToggleSession,
  onOpenThread,
  onLoadMore,
}: {
  activeFolder: SessionImportFolderGroup;
  visibleSessions: readonly SessionImportListEntry[];
  selectedSessions: ReadonlyMap<string, SessionImportListEntry>;
  selectableCount: number;
  selectedInFolderCount: number;
  allInFolderSelected: boolean;
  hideImported: boolean;
  search: string;
  sort: SessionImportSort;
  renderNow: number;
  isImporting: boolean;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onToggleSelectAll: () => void;
  onToggleHideImported: () => void;
  onToggleSession: (entry: SessionImportListEntry) => void;
  onOpenThread?: (threadId: string) => void;
  onLoadMore: () => void;
}) {
  const { locale, t } = sessionImportI18n.useTranslate();

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs">
        {selectableCount > 0 ? (
          <label
            className={cn(
              "flex min-w-0 flex-1 items-center gap-3",
              isImporting
                ? "cursor-default text-muted-foreground"
                : "cursor-pointer text-foreground",
            )}
          >
            <Checkbox
              checked={allInFolderSelected}
              disabled={isImporting}
              onCheckedChange={onToggleSelectAll}
              aria-label={t("selectAllInFolderAria")}
            />
            <span className="shrink-0 font-medium">
              {allInFolderSelected
                ? t("allSelectedCount", { count: selectedInFolderCount })
                : t("selectAllCount", { count: selectableCount })}
            </span>
            <span className="min-w-0 truncate font-mono text-muted-foreground">
              {activeFolder.path}
            </span>
          </label>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Icon
              name="CircleCheck"
              className="size-4 shrink-0 text-success"
              aria-hidden
            />
            <span className="shrink-0 font-medium text-success">
              {t("allFolderImportedCount", {
                count: activeFolder.sessions.length,
              })}
            </span>
            <span className="min-w-0 truncate font-mono text-muted-foreground">
              {activeFolder.path}
            </span>
          </div>
        )}
        <div className="flex shrink-0 items-center gap-3">
          {activeFolder.importedCount > 0 && selectableCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 tabular-nums text-muted-foreground">
              <Icon
                name="CircleCheck"
                className="size-3.5 text-success"
                aria-hidden
              />
              {t("importedProgressFraction", {
                imported: activeFolder.importedCount,
                total: activeFolder.sessions.length,
              })}
            </span>
          ) : null}
          {activeFolder.importedCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onToggleHideImported}
            >
              {hideImported ? t("showImported") : t("hideImported")}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {visibleSessions.length === 0 ? (
          <div className="px-6 py-10 text-center text-sm text-muted-foreground">
            {search.trim().length > 0
              ? t("noConversationsMatch", { query: search })
              : t("allFolderConversationsImported")}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {visibleSessions.map((entry) => {
              const isSelected = selectedSessions.has(entry.sessionId);
              const timeLabel = formatSessionTime(
                sort === "created"
                  ? (entry.createdAt ?? entry.updatedAt)
                  : (entry.updatedAt ?? entry.createdAt),
                renderNow,
                locale,
              );
              return (
                <li key={entry.sessionId}>
                  <div
                    className={cn(
                      "flex items-center gap-3 px-4 py-2.5 transition-colors",
                      entry.imported
                        ? "bg-muted/20 text-muted-foreground"
                        : isSelected
                          ? "bg-state-active/60"
                          : "hover:bg-state-hover",
                    )}
                  >
                    {entry.imported ? (
                      <div
                        className="flex min-w-0 flex-1 items-center gap-3"
                        title={entry.sessionId}
                      >
                        <Icon
                          name="CircleCheck"
                          className="size-4 shrink-0 text-success"
                          aria-label={t("importedLabel")}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                          {entry.title ?? t("untitledConversation")}
                        </span>
                      </div>
                    ) : (
                      <label
                        title={entry.sessionId}
                        className={cn(
                          "flex min-w-0 flex-1 items-center gap-3",
                          isImporting ? "cursor-default" : "cursor-pointer",
                        )}
                      >
                        <Checkbox
                          checked={isSelected}
                          disabled={isImporting}
                          onCheckedChange={() => onToggleSession(entry)}
                          aria-label={
                            entry.title ??
                            t("conversationAria", { id: entry.sessionId })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                          {entry.title ?? t("untitledConversation")}
                        </span>
                      </label>
                    )}
                    <span className="flex shrink-0 items-center gap-2">
                      {entry.imported ? (
                        <>
                          <span className="text-xs font-medium text-success">
                            {t("importedLabel")}
                          </span>
                          {onOpenThread && entry.importedThreadId ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
                              onClick={() =>
                                onOpenThread(entry.importedThreadId!)
                              }
                            >
                              {t("openThread")}
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                      {timeLabel ? (
                        <span className="w-16 text-right text-xs tabular-nums text-muted-foreground">
                          {timeLabel}
                        </span>
                      ) : null}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasNextPage ? (
          <div className="border-t border-border p-3 text-center">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isFetchingNextPage || isImporting}
              onClick={onLoadMore}
            >
              {isFetchingNextPage
                ? t("loadingMore")
                : t("loadMoreConversations")}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}
