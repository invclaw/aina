import { useQuery } from "@tanstack/react-query";
import { CREATE_AUTOMATION_PROMPT } from "./composer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  experimental_InfoList as InfoList,
  experimental_InfoListRow as InfoListRow,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type ExperimentalThreadInfoProps,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import type { automationRpcContract } from "./src/rpc.js";
import { toast } from "sonner";
import type {
  AutomationDetailReadResult,
  AutomationDetailResponse,
  AutomationReadResult,
  AutomationResponse,
  AgentExecutionUpdate,
  AutomationRunListResponse,
  AutomationRunResponse,
  AutomationsOverviewResponse,
  ThreadAutomationEntry,
} from "./src/rpc-types";
import { AutomationDetailView } from "./detail-view";
import {
  AutomationOverviewView,
  automationProjectLabel,
  type AutomationCollectionMode,
} from "./overview-view";
import { PERSONAL_PROJECT_ID } from "./lib/format-schedule";
import {
  primaryAutomationRelation,
  rankThreadAutomationEntries,
  type RankedThreadAutomationEntry,
} from "./lib/thread-automation-status.js";
import {
  AutomationStatusAlarmIcon,
  relationLabelKey,
  statusLabelText,
  statusToneClass,
} from "./thread-row-badge.js";
import { Icon } from "@/components/ui/icon";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { buildAutomationEditThreadPrompt } from "./lib/edit-prompt";
import { Button } from "@/components/ui/button";
import { DelayedLoading } from "@/components/ui/delayed-loading";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ResourceListState } from "@/components/ui/resource-list";
import { cn } from "@/lib/utils";
import {
  asSignal,
  automationQueryClient,
  errorText,
  PANEL_PATH,
  parseSubPath,
  useAutomation,
  type DetailRoute,
} from "./automation-route.js";
import { automationsI18n } from "./i18n.js";

type OverviewEntry = AutomationsOverviewResponse["automations"][number];

interface DeleteTarget {
  route: DetailRoute;
  name: string;
}

function useOverview(): {
  entries: OverviewEntry[] | null;
  error: string | null;
  refetch: () => void;
} {
  const rpc = useRpc<typeof automationRpcContract>();
  const [state, setState] = useState<{
    entries: OverviewEntry[] | null;
    error: string | null;
  }>({ entries: null, error: null });
  const refetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestInFlightRef = useRef(false);
  const trailingRefetchRef = useRef(false);

  const runRefetch = useCallback(
    function requestOverview(showLoading: boolean) {
      if (requestInFlightRef.current) {
        trailingRefetchRef.current = true;
        return;
      }
      requestInFlightRef.current = true;
      if (showLoading) {
        setState({ entries: null, error: null });
      }
      rpc
        .call("automations_overview")
        .then(
          (result) => {
            const data = result as AutomationsOverviewResponse;
            setState({ entries: data.automations, error: null });
          },
          (error: unknown) =>
            setState((current) =>
              !showLoading && current.entries !== null
                ? current
                : { entries: null, error: errorText(error) },
            ),
        )
        .finally(() => {
          requestInFlightRef.current = false;
          if (trailingRefetchRef.current) {
            trailingRefetchRef.current = false;
            requestOverview(false);
          }
        });
    },
    [rpc],
  );
  const refetch = useCallback(() => runRefetch(true), [runRefetch]);

  useEffect(() => {
    refetch();
  }, [refetch]);
  useEffect(
    () => () => {
      if (refetchTimerRef.current !== null) {
        clearTimeout(refetchTimerRef.current);
      }
    },
    [],
  );
  const scheduleRefetch = useCallback(() => {
    if (requestInFlightRef.current) {
      trailingRefetchRef.current = true;
      return;
    }
    if (refetchTimerRef.current !== null) return;
    refetchTimerRef.current = setTimeout(() => {
      refetchTimerRef.current = null;
      runRefetch(false);
    }, 75);
  }, [runRefetch]);
  useRealtime("automations", (payload) => {
    if (asSignal(payload) !== null) scheduleRefetch();
  });
  return { ...state, refetch };
}

const THREAD_INFO_AUTOMATION_LIMIT = 5;

function useThreadAutomations(
  threadId: string,
): readonly RankedThreadAutomationEntry[] {
  const rpc = useRpc<typeof automationRpcContract>();
  const queryKey = ["automations-for-thread", threadId];
  const query = useQuery<readonly ThreadAutomationEntry[]>(
    {
      queryKey,
      queryFn: async () => {
        const response = await rpc.call("automations_for_threads", {
          threadIds: [threadId],
        });
        return response.threads[threadId] ?? [];
      },
      staleTime: 30_000,
      retry: false,
    },
    automationQueryClient,
  );
  useRealtime("automations", (payload) => {
    if (asSignal(payload) !== null) {
      void automationQueryClient.invalidateQueries(
        { queryKey },
        { cancelRefetch: false },
      );
    }
  });
  return useMemo(
    () => rankThreadAutomationEntries(query.data ?? []),
    [query.data],
  );
}

function automationInfoSubPath(automation: AutomationReadResult): string {
  const repairable =
    "problem" in automation && automation.problem === "missing-agent-prompt";
  return `${automation.projectId}/${automation.id}${repairable ? "/edit" : ""}`;
}

function AutomationThreadInfoRow({
  ranked,
  busy,
  onClearAttention,
}: {
  ranked: RankedThreadAutomationEntry;
  busy: boolean;
  onClearAttention: (automation: AutomationReadResult) => void;
}) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const { entry, status, detail } = ranked;
  const { automation } = entry;
  const relation = primaryAutomationRelation(entry.relations);
  const statusText = statusLabelText(t, entry, status);
  const titleParts = [
    automation.name,
    t(relationLabelKey(relation)),
    statusText,
    ...(detail !== null ? [detail] : []),
  ];
  const canClearAttention =
    !("problem" in automation) &&
    automation.attentionState === "needs-attention";

  return (
    <InfoListRow
      leading={
        <AutomationStatusAlarmIcon status={status} sizeClassName="size-3" />
      }
      name={automation.name}
      title={titleParts.join(" · ")}
      context={t(relationLabelKey(relation))}
      trailing={
        <span className="flex shrink-0 items-center gap-1">
          <span
            className={cn(
              "shrink-0 text-2xs tabular-nums",
              statusToneClass(status),
            )}
          >
            {statusText}
          </span>
          {canClearAttention ? (
            <TooltipProvider delayDuration={250}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t("markHandled")}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onClearAttention(automation);
                    }}
                    className="relative z-10 flex size-5 shrink-0 items-center justify-center rounded text-warning-text hover:bg-state-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
                  >
                    <Icon name="Check" className="size-3" aria-hidden />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top">{t("markHandled")}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : null}
        </span>
      }
      onSelect={() =>
        navigate.toPluginPanel(PANEL_PATH, {
          subPath: automationInfoSubPath(automation),
        })
      }
    />
  );
}

function AutomationThreadContextRow({
  ranked,
}: {
  ranked: RankedThreadAutomationEntry;
}) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const { entry, status, detail } = ranked;
  const { automation } = entry;
  const relation = primaryAutomationRelation(entry.relations);
  const statusText = statusLabelText(t, entry, status);
  const titleParts = [
    automation.name,
    t(relationLabelKey(relation)),
    statusText,
    ...(detail !== null ? [detail] : []),
  ];

  return (
    <ThreadContextCardRow
      leading={
        <AutomationStatusAlarmIcon status={status} sizeClassName="size-3.5" />
      }
      label={automation.name}
      title={titleParts.join(" · ")}
      trailing={
        <span
          className={cn(
            "shrink-0 text-2xs tabular-nums",
            statusToneClass(status),
          )}
        >
          {statusText}
        </span>
      }
      onClick={() =>
        navigate.toPluginPanel(PANEL_PATH, {
          subPath: automationInfoSubPath(automation),
        })
      }
    />
  );
}

export function AutomationsThreadInfoSection({
  threadId,
}: ExperimentalThreadInfoProps) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof automationRpcContract>();
  const automations = useThreadAutomations(threadId);
  const [busyId, setBusyId] = useState<string | null>(null);

  const clearAttention = useCallback(
    async (automation: AutomationReadResult) => {
      if ("problem" in automation) return;
      setBusyId(automation.id);
      try {
        await rpc.call("automations_set_attention", {
          projectId: automation.projectId,
          automationId: automation.id,
          state: null,
          message: null,
        });
        void automationQueryClient.invalidateQueries(
          { queryKey: ["automations-for-thread", threadId] },
          { cancelRefetch: false },
        );
        void automationQueryClient.invalidateQueries(
          { queryKey: ["automations-thread-links"] },
          { cancelRefetch: false },
        );
        toast.success(t("attentionCleared"));
      } catch (error: unknown) {
        toast.error(t("failedToClearAttention", { error: errorText(error) }));
      } finally {
        setBusyId(null);
      }
    },
    [rpc, t, threadId],
  );

  if (automations.length === 0) return null;
  return (
    <InfoSection
      label={t("automations")}
      count={automations.length}
      trailing={
        <button
          type="button"
          className="text-2xs text-subtle-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: "" })}
        >
          {t("manage")}
        </button>
      }
    >
      <InfoList
        items={automations}
        getKey={(ranked) => ranked.entry.automation.id}
        limit={THREAD_INFO_AUTOMATION_LIMIT}
        renderItem={(ranked) => (
          <AutomationThreadInfoRow
            ranked={ranked}
            busy={busyId === ranked.entry.automation.id}
            onClearAttention={(automation) => void clearAttention(automation)}
          />
        )}
      />
    </InfoSection>
  );
}

export function AutomationsThreadContextSection({
  threadId,
}: ExperimentalThreadContextCardProps) {
  const automations = useThreadAutomations(threadId);
  if (automations.length === 0) return null;
  return (
    <div className="space-y-0.5">
      {automations.map((ranked) => (
        <AutomationThreadContextRow
          key={ranked.entry.automation.id}
          ranked={ranked}
        />
      ))}
    </div>
  );
}

interface RunsState {
  runs: AutomationRunResponse[];
  nextCursor: string | null;
  firstPageSettled: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

function useRuns(
  route: DetailRoute,
): RunsState & { loadMore: () => void; retry: () => void } {
  const rpc = useRpc<typeof automationRpcContract>();
  const { projectId, automationId } = route;
  const [state, setState] = useState<RunsState>({
    runs: [],
    nextCursor: null,
    firstPageSettled: false,
    loading: true,
    loadingMore: false,
    error: null,
  });
  const requestRef = useRef(0);
  const loadMoreInFlightRef = useRef(false);

  const loadFirstPage = useCallback(() => {
    const requestId = ++requestRef.current;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    rpc.call("automations_runs", { projectId, automationId }).then(
      (result) => {
        if (requestRef.current !== requestId) return;
        const page = result as AutomationRunListResponse;
        setState({
          runs: page.runs,
          nextCursor: page.nextCursor,
          firstPageSettled: true,
          loading: false,
          loadingMore: false,
          error: null,
        });
      },
      (error: unknown) => {
        if (requestRef.current !== requestId) return;
        setState({
          runs: [],
          nextCursor: null,
          firstPageSettled: true,
          loading: false,
          loadingMore: false,
          error: errorText(error),
        });
      },
    );
  }, [rpc, projectId, automationId]);

  const loadMore = useCallback(() => {
    if (
      state.nextCursor === null ||
      state.loadingMore ||
      loadMoreInFlightRef.current
    ) {
      return;
    }
    const cursor = state.nextCursor;
    const requestId = requestRef.current;
    loadMoreInFlightRef.current = true;
    setState((prev) => ({ ...prev, loadingMore: true }));
    rpc
      .call("automations_runs", { projectId, automationId, cursor })
      .then(
        (result) => {
          if (requestRef.current !== requestId) return;
          const page = result as AutomationRunListResponse;
          setState((current) => ({
            ...current,
            runs: [...current.runs, ...page.runs],
            nextCursor: page.nextCursor,
            loadingMore: false,
          }));
        },
        (error: unknown) => {
          if (requestRef.current !== requestId) return;
          toast.error(errorText(error));
          setState((current) => ({ ...current, loadingMore: false }));
        },
      )
      .finally(() => {
        loadMoreInFlightRef.current = false;
      });
  }, [rpc, projectId, automationId, state.nextCursor, state.loadingMore]);

  useEffect(() => {
    loadFirstPage();
  }, [loadFirstPage]);
  useRealtime("automations", (payload) => {
    const signal = asSignal(payload);
    if (
      signal !== null &&
      signal.kind === "automation-runs-changed" &&
      signal.projectId === projectId
    ) {
      loadFirstPage();
    }
  });
  return { ...state, loadMore, retry: loadFirstPage };
}

function useMutations() {
  const rpc = useRpc<typeof automationRpcContract>();
  type MutationMethod =
    | "automations_pause"
    | "automations_resume"
    | "automations_run"
    | "automations_delete";
  const call = useCallback(
    (method: MutationMethod, route: DetailRoute) => rpc.call(method, route),
    [rpc],
  );
  return {
    pause: (route: DetailRoute) => call("automations_pause", route),
    resume: (route: DetailRoute) => call("automations_resume", route),
    run: (route: DetailRoute) => call("automations_run", route),
    delete: (route: DetailRoute) => call("automations_delete", route),
    clearAttention: (route: DetailRoute) =>
      rpc.call("automations_set_attention", {
        ...route,
        state: null,
        message: null,
      }),
    update: (route: DetailRoute, agent: AgentExecutionUpdate) =>
      rpc.call("automations_update", { ...route, agent }),
  };
}

function DeleteAutomationDialog({
  open,
  onOpenChange,
  name,
  pending,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = automationsI18n.useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("deleteAutomationTitle")}</DialogTitle>
              <DialogDescription>
                {t("deleteAutomationDesc", { name })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={onCancel}
              >
                {t("cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={onConfirm}
              >
                {t("delete")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function OverviewView({
  onOpenDetail,
  activeMode,
  onModeChange,
}: {
  onOpenDetail: (route: DetailRoute, options?: { editing?: boolean }) => void;
  activeMode: AutomationCollectionMode;
  onModeChange: (mode: AutomationCollectionMode) => void;
}) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const { entries, error, refetch } = useOverview();
  const mutations = useMutations();
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const changeEnabled = useCallback(
    async (enabled: boolean, route: DetailRoute) => {
      const method = enabled ? "resume" : "pause";
      try {
        await mutations[method](route);
      } catch (rpcError: unknown) {
        toast.error(
          t(enabled ? "failedToResume" : "failedToPause", {
            error: errorText(rpcError),
          }),
        );
      }
    },
    [mutations, t],
  );

  const runNow = useCallback(
    async (route: DetailRoute) => {
      try {
        await mutations.run(route);
        toast.success(t("runStarted"));
      } catch (rpcError: unknown) {
        toast.error(t("failedToRun", { error: errorText(rpcError) }));
      }
    },
    [mutations, t],
  );

  const requestDelete = useCallback((route: DetailRoute, name: string) => {
    setDeleteTarget({ route, name });
  }, []);

  const closeDelete = useCallback(() => {
    if (!deleting) setDeleteTarget(null);
  }, [deleting]);

  const confirmDelete = useCallback(() => {
    if (deleteTarget === null) return;
    setDeleting(true);
    mutations
      .delete(deleteTarget.route)
      .then(
        () => {
          toast.success(t("automationDeleted"));
          setDeleteTarget(null);
          refetch();
        },
        (rpcError: unknown) =>
          toast.error(t("failedToDelete", { error: errorText(rpcError) })),
      )
      .finally(() => setDeleting(false));
  }, [deleteTarget, mutations, refetch, t]);

  const createViaChat = useCallback(
    (prompt?: string) => {
      navigate.toCompose({
        focusPrompt: true,
        initialPrompt: prompt ?? CREATE_AUTOMATION_PROMPT,
        experimental_replacePrompt: true,
      });
    },
    [navigate],
  );

  return (
    <>
      <AutomationOverviewView
        entries={entries}
        error={error}
        onRetry={refetch}
        onOpenDetail={onOpenDetail}
        onEnabledChange={changeEnabled}
        onRunNow={runNow}
        onDelete={requestDelete}
        onCreateViaChat={createViaChat}
        activeMode={activeMode}
        onModeChange={onModeChange}
      />
      <DeleteAutomationDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) closeDelete();
        }}
        name={deleteTarget?.name ?? ""}
        pending={deleting}
        onConfirm={confirmDelete}
        onCancel={closeDelete}
      />
    </>
  );
}

function DetailView({
  route,
  initialEditing,
  onBack,
}: {
  route: DetailRoute;
  initialEditing: boolean;
  onBack: () => void;
}) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const { automation, error, refetch } = useAutomation(route);
  const [editingRequested, setEditingRequested] = useState(initialEditing);
  const overviewState = useOverview();
  const runsState = useRuns(route);
  const mutations = useMutations();
  const [actionPending, setActionPending] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const openThread = useCallback(
    (threadId: string) => navigate.toThread(threadId),
    [navigate],
  );

  const editViaThread = useCallback(
    (target: AutomationResponse) => {
      navigate.toCompose({
        focusPrompt: true,
        initialPrompt: buildAutomationEditThreadPrompt({
          name: target.name,
          projectId: route.projectId,
          automationId: route.automationId,
        }),
        experimental_replacePrompt: true,
      });
    },
    [navigate, route],
  );

  const runAction = useCallback(
    (method: "pause" | "resume" | "run") => {
      setActionPending(true);
      mutations[method](route)
        .then(
          () => {
            if (method === "run") toast.success(t("runStarted"));
          },
          (rpcError: unknown) =>
            toast.error(
              t(
                method === "pause"
                  ? "failedToPause"
                  : method === "resume"
                    ? "failedToResume"
                    : "failedToRun",
                { error: errorText(rpcError) },
              ),
            ),
        )
        .finally(() => setActionPending(false));
    },
    [mutations, route, t],
  );

  const openEdit = useCallback(() => {
    if (automation === null || "problem" in automation) return;
    if (automation.execution.mode === "agent") {
      setEditingRequested(true);
      return;
    }
    editViaThread(automation);
  }, [automation, editViaThread]);

  const updateAgent = useCallback(
    async (agent: AgentExecutionUpdate) => {
      setActionPending(true);
      try {
        await mutations.update(route, agent);
        toast.success(t("automationUpdated"));
        setEditingRequested(false);
        refetch();
      } catch (rpcError: unknown) {
        toast.error(t("failedToUpdate", { error: errorText(rpcError) }));
        throw rpcError;
      } finally {
        setActionPending(false);
      }
    },
    [mutations, refetch, route, t],
  );

  const confirmDelete = useCallback(() => {
    setDeleting(true);
    mutations
      .delete(route)
      .then(
        () => {
          toast.success(t("automationDeleted"));
          setDeleteOpen(false);
          onBack();
        },
        (rpcError: unknown) =>
          toast.error(t("failedToDelete", { error: errorText(rpcError) })),
      )
      .finally(() => setDeleting(false));
  }, [mutations, route, onBack, t]);

  const clearAttention = useCallback(() => {
    setActionPending(true);
    mutations
      .clearAttention(route)
      .then(
        () => {
          toast.success(t("attentionCleared"));
          refetch();
        },
        (rpcError: unknown) =>
          toast.error(
            t("failedToClearAttention", { error: errorText(rpcError) }),
          ),
      )
      .finally(() => setActionPending(false));
  }, [mutations, refetch, route, t]);

  if (error !== null) {
    return (
      <ResourceListState
        state="error"
        message={t("couldntLoadAutomation", { error })}
        layout="detail"
        onRetry={refetch}
      />
    );
  }

  if (automation === null || !runsState.firstPageSettled) {
    return (
      <DelayedLoading>
        <ResourceListState
          state="loading"
          message={t("loadingAutomation")}
          layout="detail"
        />
      </DelayedLoading>
    );
  }

  const deleteDialog = (
    <DeleteAutomationDialog
      open={deleteOpen}
      onOpenChange={setDeleteOpen}
      name={automation.name}
      pending={deleting}
      onConfirm={confirmDelete}
      onCancel={() => setDeleteOpen(false)}
    />
  );

  if ("problem" in automation && automation.problem === "invalid-stored-data") {
    return (
      <>
        <div className="mx-auto w-full max-w-3xl space-y-3">
          <ResourceListState
            state="error"
            message={t("storedAutomationConfigUnreadable")}
            layout="detail"
            onRetry={refetch}
          />
          <div className="flex justify-center">
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteOpen(true)}
            >
              {t("deleteAutomationButton")}
            </Button>
          </div>
        </div>
        {deleteDialog}
      </>
    );
  }

  const requiresPrompt =
    automation.execution.mode === "agent" && automation.execution.prompt === "";
  const readableAutomation: AutomationDetailResponse = automation;

  const overviewEntry = overviewState.entries?.find(
    (entry) =>
      entry.automation.projectId === route.projectId &&
      entry.automation.id === route.automationId,
  );
  const projectLabel =
    overviewEntry !== undefined
      ? automationProjectLabel(overviewEntry.project)
      : route.projectId === PERSONAL_PROJECT_ID
        ? t("personalProject")
        : route.projectId;

  return (
    <AutomationDetailView
      automation={readableAutomation}
      projectLabel={projectLabel}
      runsState={runsState}
      actionPending={actionPending}
      editing={requiresPrompt || editingRequested}
      onToggle={(checked) => runAction(checked ? "resume" : "pause")}
      onEdit={openEdit}
      onCancelEdit={requiresPrompt ? onBack : () => setEditingRequested(false)}
      onUpdateAgent={updateAgent}
      onRunNow={() => runAction("run")}
      onClearAttention={clearAttention}
      onDelete={() => setDeleteOpen(true)}
      onOpenThread={openThread}
      footer={deleteDialog}
    />
  );
}

function AutomationsPageFrame({
  fill,
  children,
}: {
  fill: boolean;
  children: ReactNode;
}) {
  return (
    <div className="h-full min-h-0 flex-1 overflow-y-auto">
      <div
        className={cn(
          "mx-auto box-border min-h-full w-full max-w-5xl px-4 pb-4 pt-3 md:px-5 md:pt-4",
          fill && "h-full",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function AutomationsPanel({ subPath }: PluginNavPanelProps) {
  const navigate = useBbNavigate();
  const parsedRoute = useMemo(() => parseSubPath(subPath), [subPath]);
  const collectionMode: AutomationCollectionMode =
    subPath === "browse" ? "browse" : "installed";
  const openDetail = useCallback(
    (next: DetailRoute, options?: { editing?: boolean }) => {
      navigate.toPluginPanel(PANEL_PATH, {
        subPath: `${next.projectId}/${next.automationId}${
          options?.editing ? "/edit" : ""
        }`,
      });
    },
    [navigate],
  );
  const backToList = useCallback(() => {
    navigate.toPluginPanel(PANEL_PATH, { subPath: "" });
  }, [navigate]);
  const changeCollectionMode = useCallback(
    (mode: AutomationCollectionMode) => {
      navigate.toPluginPanel(PANEL_PATH, {
        subPath: mode === "browse" ? "browse" : "",
      });
    },
    [navigate],
  );
  if (parsedRoute !== null) {
    return (
      <AutomationsPageFrame fill={false}>
        <DetailView
          route={parsedRoute.route}
          initialEditing={parsedRoute.editing}
          onBack={backToList}
        />
      </AutomationsPageFrame>
    );
  }
  return (
    <AutomationsPageFrame fill>
      <OverviewView
        onOpenDetail={openDetail}
        activeMode={collectionMode}
        onModeChange={changeCollectionMode}
      />
    </AutomationsPageFrame>
  );
}
