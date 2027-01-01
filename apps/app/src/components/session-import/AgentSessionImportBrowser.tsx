import { useEffect, useMemo, useRef, useState } from "react";
import type {
  SessionImportCommitFailure,
  SessionImportCommitRequest,
  SessionImportCommitResponse,
  SessionImportCommitSuccess,
  SessionImportListEntry,
} from "@bb/server-contract";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Badge } from "@bb/shared-ui/badge";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { Input } from "@bb/shared-ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@bb/shared-ui/select";
import { ProviderIcon } from "@/components/plugin/ProviderIcon";
import { useHosts } from "@/hooks/queries/host-queries";
import {
  useInvalidateSessionImportQueries,
  useSessionImportProviders,
  useSessionImportSessions,
} from "@/hooks/queries/session-import-queries";
import { commitSessionImport } from "@/lib/session-import-api";
import {
  chunkSessionEntries,
  filterNativeSessions,
  groupNativeSessions,
  SESSION_IMPORT_CHUNK_SIZE,
  type SessionImportSort,
} from "./agent-session-groups";
import { sessionImportI18n } from "./session-import-i18n";
import {
  SessionImportFooter,
  SessionImportOutcomeBanner,
  SessionImportProgressBanner,
  type ImportOutcomeState,
  type ImportProgressState,
} from "./SessionImportStatusPanels";
import {
  providerIconSpec,
  SessionImportConversationList,
  SessionImportFolderList,
  SessionImportProviderList,
} from "./SessionImportViews";

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }
  const name = (error as { name?: unknown }).name;
  return name === "AbortError" || name === "CanceledError";
}

function formatImportError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export interface AgentSessionImportBrowserProps {
  active: boolean;
  initialHostId?: string | null;
  initialProviderId?: string | null;
  singleProviderMode?: boolean;
  onImported?: (result: SessionImportCommitResponse) => void;
  onOpenThread?: (threadId: string) => void;
}

export function AgentSessionImportBrowser({
  active,
  initialHostId = null,
  initialProviderId = null,
  singleProviderMode = false,
  onImported,
  onOpenThread,
}: AgentSessionImportBrowserProps) {
  const { t } = sessionImportI18n.useTranslate();
  const hostsQuery = useHosts();
  const onlineHosts = useMemo(
    () => (hostsQuery.data ?? []).filter((host) => host.status === "connected"),
    [hostsQuery.data],
  );

  const [selectedHostOverride, setSelectedHostOverride] = useState<
    string | null
  >(initialHostId);
  const [selectedProviderId, setSelectedProviderId] = useState<string | null>(
    initialProviderId,
  );
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SessionImportSort>("updated");
  const [hideImported, setHideImported] = useState(false);
  const [selectedSessions, setSelectedSessions] = useState<
    ReadonlyMap<string, SessionImportListEntry>
  >(() => new Map());
  const [lastOutcome, setLastOutcome] = useState<ImportOutcomeState | null>(
    null,
  );
  const [importProgress, setImportProgress] =
    useState<ImportProgressState | null>(null);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [renderNow] = useState(() => Date.now());
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const requestedHostId =
    selectedHostOverride ??
    (onlineHosts.length > 0 ? onlineHosts[0]?.id : undefined);

  const providersQuery = useSessionImportProviders({
    hostId: requestedHostId,
    enabled: active,
  });

  const resolvedHostId = providersQuery.data?.hostId ?? requestedHostId ?? null;
  const resolvedHostName =
    providersQuery.data?.hostName ??
    onlineHosts.find((host) => host.id === resolvedHostId)?.name ??
    null;
  const providers = useMemo(
    () => providersQuery.data?.providers ?? [],
    [providersQuery.data],
  );

  const activeProvider = useMemo(
    () =>
      selectedProviderId === null
        ? null
        : (providers.find(
            (provider) => provider.providerId === selectedProviderId,
          ) ?? null),
    [providers, selectedProviderId],
  );

  const effectiveSourceId = useMemo(() => {
    if (activeProvider === null || activeProvider.sources.length === 0) {
      return undefined;
    }
    if (
      selectedSourceId !== null &&
      activeProvider.sources.some((source) => source.id === selectedSourceId)
    ) {
      return selectedSourceId;
    }
    return activeProvider.sources[0]?.id;
  }, [activeProvider, selectedSourceId]);

  const sessionsQuery = useSessionImportSessions({
    hostId: resolvedHostId,
    providerId: activeProvider?.providerId ?? null,
    sourceId: effectiveSourceId,
    enabled: active && activeProvider !== null && resolvedHostId !== null,
  });

  const invalidateSessionImportQueries = useInvalidateSessionImportQueries();
  const isImporting = importProgress !== null;

  const allSessions = useMemo(() => {
    const pages = sessionsQuery.data?.pages ?? [];
    const byId = new Map<string, SessionImportListEntry>();
    for (const page of pages) {
      for (const session of page.sessions) {
        byId.set(session.sessionId, session);
      }
    }
    return [...byId.values()];
  }, [sessionsQuery.data]);

  const sessionsAvailable = sessionsQuery.data?.pages[0]?.available ?? true;

  const folders = useMemo(
    () => groupNativeSessions(allSessions),
    [allSessions],
  );

  const activeFolder = useMemo(
    () =>
      selectedFolderId === null
        ? null
        : (folders.find((folder) => folder.id === selectedFolderId) ?? null),
    [folders, selectedFolderId],
  );

  const filteredFolders = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return folders.filter((folder) => {
      if (hideImported && folder.importedCount === folder.sessions.length) {
        return false;
      }
      if (query.length === 0) return true;
      return (
        folder.name.toLocaleLowerCase().includes(query) ||
        folder.path.toLocaleLowerCase().includes(query) ||
        folder.sessions.some(
          (session) =>
            (session.title?.toLocaleLowerCase().includes(query) ?? false) ||
            session.sessionId.toLocaleLowerCase().includes(query),
        )
      );
    });
  }, [folders, hideImported, search]);

  const visibleSessions = useMemo(() => {
    if (activeFolder === null) return [];
    const filtered = filterNativeSessions(activeFolder.sessions, search, sort);
    return hideImported
      ? filtered.filter((entry) => !entry.imported)
      : filtered;
  }, [activeFolder, hideImported, search, sort]);

  const totalImportedCount = useMemo(
    () => allSessions.filter((entry) => entry.imported).length,
    [allSessions],
  );
  const totalUnimportedCount = allSessions.length - totalImportedCount;

  const resetScopeState = () => {
    setSelectedFolderId(null);
    setSearch("");
    setHideImported(false);
    setSelectedSessions(new Map());
    setLastOutcome(null);
    setCommitError(null);
  };

  const handleHostChange = (hostId: string) => {
    if (isImporting) return;
    setSelectedHostOverride(hostId);
    if (!singleProviderMode) {
      setSelectedProviderId(null);
    }
    setSelectedSourceId(null);
    resetScopeState();
  };

  const handleSelectProvider = (providerId: string) => {
    if (isImporting) return;
    setSelectedProviderId(providerId);
    setSelectedSourceId(null);
    resetScopeState();
  };

  const handleBackToAgents = () => {
    if (isImporting) return;
    setSelectedProviderId(null);
    setSelectedSourceId(null);
    resetScopeState();
  };

  const handleSourceChange = (sourceId: string) => {
    if (isImporting) return;
    setSelectedSourceId(sourceId);
    resetScopeState();
  };

  const toggleSession = (entry: SessionImportListEntry) => {
    if (entry.imported || isImporting) return;
    setSelectedSessions((current) => {
      const next = new Map(current);
      if (next.has(entry.sessionId)) {
        next.delete(entry.sessionId);
        return next;
      }
      next.set(entry.sessionId, entry);
      return next;
    });
  };

  const selectableAcrossFolders = useMemo(
    () =>
      filteredFolders.flatMap((folder) =>
        folder.sessions.filter((entry) => !entry.imported),
      ),
    [filteredFolders],
  );
  const selectableInFolderEntries = useMemo(
    () => visibleSessions.filter((entry) => !entry.imported),
    [visibleSessions],
  );

  const selectedAcrossFoldersCount = useMemo(
    () =>
      selectableAcrossFolders.filter((entry) =>
        selectedSessions.has(entry.sessionId),
      ).length,
    [selectableAcrossFolders, selectedSessions],
  );
  const selectedInFolderCount = useMemo(
    () =>
      selectableInFolderEntries.filter((entry) =>
        selectedSessions.has(entry.sessionId),
      ).length,
    [selectableInFolderEntries, selectedSessions],
  );

  const allAcrossFoldersSelected =
    selectableAcrossFolders.length > 0 &&
    selectedAcrossFoldersCount === selectableAcrossFolders.length;
  const allInFolderSelected =
    selectableInFolderEntries.length > 0 &&
    selectedInFolderCount === selectableInFolderEntries.length;

  const toggleSelectBatch = (
    candidates: readonly SessionImportListEntry[],
    currentlyAllSelected: boolean,
  ) => {
    if (isImporting) return;
    setSelectedSessions((current) => {
      const next = new Map(current);
      if (currentlyAllSelected) {
        for (const entry of candidates) {
          next.delete(entry.sessionId);
        }
        return next;
      }
      for (const entry of candidates) {
        next.set(entry.sessionId, entry);
      }
      return next;
    });
  };

  const toggleSelectAllAcrossFolders = () => {
    toggleSelectBatch(selectableAcrossFolders, allAcrossFoldersSelected);
  };

  const toggleSelectAllInFolder = () => {
    toggleSelectBatch(selectableInFolderEntries, allInFolderSelected);
  };

  const clearSelection = () => {
    if (isImporting) return;
    setSelectedSessions(new Map());
  };

  const handleStopImport = () => {
    abortControllerRef.current?.abort();
  };

  const handleRefresh = () => {
    if (isImporting) return;
    setCommitError(null);
    if (activeProvider === null) {
      void providersQuery.refetch();
    } else {
      void sessionsQuery.refetch();
    }
  };

  const handleCommit = async () => {
    if (
      resolvedHostId === null ||
      activeProvider === null ||
      selectedSessions.size === 0 ||
      abortControllerRef.current !== null
    ) {
      return;
    }
    setCommitError(null);
    setLastOutcome(null);

    const chosen = [...selectedSessions.values()];
    const chunks = chunkSessionEntries(chosen, SESSION_IMPORT_CHUNK_SIZE);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const allImported: SessionImportCommitSuccess[] = [];
    const allFailed: SessionImportCommitFailure[] = [];
    let completedCount = 0;
    let newlyImportedTotal = 0;
    let alreadyImportedTotal = 0;
    let projectsCreatedTotal = 0;
    let stopped = false;
    let fatalError: string | null = null;

    setImportProgress({
      completed: 0,
      total: chosen.length,
      importedCount: 0,
      failedCount: 0,
    });

    for (const chunk of chunks) {
      if (controller.signal.aborted) {
        stopped = true;
        break;
      }

      const payload: SessionImportCommitRequest = {
        hostId: resolvedHostId,
        providerId: activeProvider.providerId,
        ...(effectiveSourceId ? { sourceId: effectiveSourceId } : {}),
        sessions: chunk.map((entry) => ({
          sessionId: entry.sessionId,
          cwd: entry.cwd,
          title: entry.title,
          createdAt: entry.createdAt,
          updatedAt: entry.updatedAt,
        })),
      };

      let response: SessionImportCommitResponse | null = null;
      let caughtError: unknown = null;
      let didThrow = false;
      try {
        response = await commitSessionImport(payload, controller.signal);
      } catch (error) {
        didThrow = true;
        caughtError = error;
      }

      if (didThrow) {
        if (controller.signal.aborted || isAbortError(caughtError)) {
          stopped = true;
        } else {
          fatalError = formatImportError(
            caughtError,
            t("importFailedFallback"),
          );
        }
        break;
      }

      if (response === null) {
        break;
      }

      allImported.push(...response.imported);
      allFailed.push(...response.failed);

      for (const item of response.imported) {
        if (item.alreadyImported) {
          alreadyImportedTotal += 1;
        } else {
          newlyImportedTotal += 1;
          if (item.projectCreated) {
            projectsCreatedTotal += 1;
          }
        }
      }

      completedCount += chunk.length;
      const importedIds = new Set(
        response.imported.map((item) => item.sessionId),
      );

      if (mountedRef.current) {
        setSelectedSessions((current) => {
          const next = new Map(current);
          for (const id of importedIds) {
            next.delete(id);
          }
          return next;
        });
        setImportProgress({
          completed: completedCount,
          total: chosen.length,
          importedCount: newlyImportedTotal,
          failedCount: allFailed.length,
        });
      }
    }

    abortControllerRef.current = null;

    if (allImported.length > 0 || stopped) {
      void invalidateSessionImportQueries();
    }

    if (!mountedRef.current) {
      return;
    }

    setImportProgress(null);

    if (fatalError !== null) {
      setCommitError(fatalError);
    }

    if (allImported.length > 0 || allFailed.length > 0 || stopped) {
      setLastOutcome({
        importedCount: newlyImportedTotal,
        alreadyImportedCount: alreadyImportedTotal,
        projectsCreatedCount: projectsCreatedTotal,
        firstThreadId: allImported[0]?.threadId ?? null,
        failed: allFailed,
        stopped,
      });
    }

    if (allImported.length > 0 || allFailed.length > 0) {
      onImported?.({
        imported: allImported,
        failed: allFailed,
      });
    }

    if (allImported.length > 0 || stopped) {
      const refetched = await sessionsQuery.refetch();
      if (mountedRef.current && refetched.data !== undefined) {
        const nowImportedIds = new Set<string>();
        for (const page of refetched.data.pages) {
          for (const session of page.sessions) {
            if (session.imported) {
              nowImportedIds.add(session.sessionId);
            }
          }
        }
        if (nowImportedIds.size > 0) {
          setSelectedSessions((current) => {
            let changed = false;
            const next = new Map(current);
            for (const id of nowImportedIds) {
              if (next.delete(id)) {
                changed = true;
              }
            }
            return changed ? next : current;
          });
        }
      }
    }
  };

  const isRefreshing =
    providersQuery.isFetching ||
    (activeProvider !== null && sessionsQuery.isFetching);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          {activeProvider === null ? (
            <span className="font-medium text-foreground">
              {singleProviderMode && selectedProviderId !== null
                ? t("loadingAgent")
                : t("localAgents")}
            </span>
          ) : (
            <>
              {!singleProviderMode ? (
                <>
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={handleBackToAgents}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                  >
                    <Icon name="ArrowLeft" className="size-3.5" aria-hidden />
                    {t("backToAgents")}
                  </button>
                  <Icon
                    name="ChevronRight"
                    className="size-3.5 text-muted-foreground"
                    aria-hidden
                  />
                </>
              ) : null}
              {activeFolder === null ? (
                <span className="inline-flex min-w-0 items-center gap-2 font-medium text-foreground">
                  <ProviderIcon
                    providerKind="agent"
                    provider={providerIconSpec(activeProvider)}
                    className="size-4"
                  />
                  <span className="truncate">{activeProvider.displayName}</span>
                </span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFolderId(null);
                      setSearch("");
                    }}
                    className="inline-flex min-w-0 items-center gap-1.5 truncate rounded-md px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-state-hover hover:text-foreground"
                  >
                    <ProviderIcon
                      providerKind="agent"
                      provider={providerIconSpec(activeProvider)}
                      className="size-3.5"
                    />
                    <span className="truncate">
                      {activeProvider.displayName}
                    </span>
                  </button>
                  <Icon
                    name="ChevronRight"
                    className="size-3.5 text-muted-foreground"
                    aria-hidden
                  />
                  <span className="truncate font-medium text-foreground">
                    {activeFolder.name}
                  </span>
                </>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onlineHosts.length > 1 && resolvedHostId !== null ? (
            <Select
              value={resolvedHostId}
              onValueChange={handleHostChange}
              disabled={isImporting}
            >
              <SelectTrigger
                className="h-8 w-44 text-xs"
                aria-label={t("selectMachineAria")}
              >
                <Icon name="Laptop" className="mr-1.5 size-3.5" aria-hidden />
                <SelectValue placeholder={t("selectMachinePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {onlineHosts.map((host) => (
                  <SelectItem key={host.id} value={host.id}>
                    {host.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : resolvedHostName ? (
            <Badge variant="secondary" className="gap-1 font-normal">
              <Icon name="Laptop" className="size-3" aria-hidden />
              {resolvedHostName}
            </Badge>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRefreshing || isImporting}
            onClick={handleRefresh}
          >
            {isRefreshing ? (
              <ActivityMotion
                motion="spin"
                icon="Spinner"
                iconClassName="size-3.5"
                aria-hidden
              />
            ) : (
              <Icon name="FolderSync" className="size-3.5" aria-hidden />
            )}
            {t("refresh")}
          </Button>
        </div>
      </div>

      {activeProvider !== null ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-48 flex-1">
            <Icon
              name="Search"
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={
                activeFolder === null
                  ? t("filterFoldersPlaceholder")
                  : t("searchFolderPlaceholder")
              }
              aria-label={t("searchAria")}
              className="h-8 pl-8 text-xs"
            />
          </div>

          {activeProvider.sources.length > 1 &&
          effectiveSourceId !== undefined ? (
            <Select
              value={effectiveSourceId}
              onValueChange={handleSourceChange}
              disabled={isImporting}
            >
              <SelectTrigger
                className="h-8 max-w-52 text-xs"
                aria-label={t("selectHomeAria")}
              >
                <SelectValue placeholder={t("historySourcePlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {activeProvider.sources.map((source) => (
                  <SelectItem key={source.id} value={source.id}>
                    {source.configured
                      ? t("activeSourcePath", { path: source.path })
                      : source.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}

          {activeFolder !== null ? (
            <Select
              value={sort}
              onValueChange={(value) => setSort(value as SessionImportSort)}
            >
              <SelectTrigger
                className="h-8 w-36 text-xs"
                aria-label={t("sortAria")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="updated">{t("sortUpdated")}</SelectItem>
                <SelectItem value="created">{t("sortCreated")}</SelectItem>
              </SelectContent>
            </Select>
          ) : null}
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-background">
        {activeProvider === null ? (
          <SessionImportProviderList
            isPending={providersQuery.isPending}
            isError={providersQuery.isError}
            error={providersQuery.error}
            singleProviderMode={singleProviderMode}
            resolvedHostId={resolvedHostId}
            providers={providers}
            onRetry={() => void providersQuery.refetch()}
            onSelectProvider={handleSelectProvider}
          />
        ) : sessionsQuery.isPending ? (
          <div className="flex flex-1 items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <ActivityMotion
              motion="spin"
              icon="Spinner"
              iconClassName="size-4"
              aria-hidden
            />
            {t("readingIndex", { name: activeProvider.displayName })}
          </div>
        ) : sessionsQuery.isError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            <Icon
              name="AlertCircle"
              className="size-6 text-destructive"
              aria-hidden
            />
            <p className="text-sm text-muted-foreground">
              {sessionsQuery.error instanceof Error
                ? sessionsQuery.error.message
                : t("readErrorFallback")}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void sessionsQuery.refetch()}
            >
              {t("tryAgain")}
            </Button>
          </div>
        ) : !sessionsAvailable || allSessions.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
            <Icon
              name="Folder"
              className="size-6 text-muted-foreground"
              aria-hidden
            />
            <p className="text-sm font-medium text-foreground">
              {t("noConversationsTitle")}
            </p>
            <p className="text-xs text-muted-foreground">
              {t("noConversationsDesc", { name: activeProvider.displayName })}
            </p>
          </div>
        ) : activeFolder === null ? (
          <SessionImportFolderList
            filteredFolders={filteredFolders}
            selectedSessions={selectedSessions}
            selectableCount={selectableAcrossFolders.length}
            selectedAcrossFoldersCount={selectedAcrossFoldersCount}
            allAcrossFoldersSelected={allAcrossFoldersSelected}
            totalSessionsCount={allSessions.length}
            totalImportedCount={totalImportedCount}
            totalUnimportedCount={totalUnimportedCount}
            hideImported={hideImported}
            search={search}
            isImporting={isImporting}
            hasNextPage={Boolean(sessionsQuery.hasNextPage)}
            isFetchingNextPage={sessionsQuery.isFetchingNextPage}
            onToggleSelectAll={toggleSelectAllAcrossFolders}
            onToggleHideImported={() => setHideImported((current) => !current)}
            onSelectFolder={(folderId) => {
              setSelectedFolderId(folderId);
              setSearch("");
            }}
            onLoadMore={() => void sessionsQuery.fetchNextPage()}
          />
        ) : (
          <SessionImportConversationList
            activeFolder={activeFolder}
            visibleSessions={visibleSessions}
            selectedSessions={selectedSessions}
            selectableCount={selectableInFolderEntries.length}
            selectedInFolderCount={selectedInFolderCount}
            allInFolderSelected={allInFolderSelected}
            hideImported={hideImported}
            search={search}
            sort={sort}
            renderNow={renderNow}
            isImporting={isImporting}
            hasNextPage={Boolean(sessionsQuery.hasNextPage)}
            isFetchingNextPage={sessionsQuery.isFetchingNextPage}
            onToggleSelectAll={toggleSelectAllInFolder}
            onToggleHideImported={() => setHideImported((current) => !current)}
            onToggleSession={toggleSession}
            onOpenThread={onOpenThread}
            onLoadMore={() => void sessionsQuery.fetchNextPage()}
          />
        )}
      </div>

      {importProgress !== null ? (
        <SessionImportProgressBanner
          progress={importProgress}
          onStop={handleStopImport}
        />
      ) : null}

      {commitError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          <Icon name="AlertCircle" className="size-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">{commitError}</span>
        </div>
      ) : null}

      {lastOutcome ? (
        <SessionImportOutcomeBanner
          outcome={lastOutcome}
          onOpenThread={onOpenThread}
        />
      ) : null}

      <SessionImportFooter
        importProgress={importProgress}
        selectedCount={selectedSessions.size}
        canCommit={
          selectedSessions.size > 0 &&
          activeProvider !== null &&
          resolvedHostId !== null
        }
        isImporting={isImporting}
        onClear={clearSelection}
        onCommit={() => void handleCommit()}
      />
    </div>
  );
}
