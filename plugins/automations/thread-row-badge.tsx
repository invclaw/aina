import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadRowMetadataDataInput,
  type ExperimentalThreadRowMetadataProps,
} from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import { ActivityMotion } from "@/components/ui/activity-motion";
import { Icon } from "@/components/ui/icon";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { automationRpcContract } from "./src/rpc.js";
import type {
  AutomationReadResult,
  AutomationThreadRelation,
  ThreadAutomationEntry,
} from "./src/rpc-types";
import {
  asSignal,
  automationQueryClient,
  errorText,
  PANEL_PATH,
} from "./automation-route.js";
import { automationsI18n } from "./i18n.js";
import { formatScheduleStatusLabel } from "./lib/format-schedule.js";
import {
  primaryAutomationRelation,
  summarizeSidebarThreadAutomations,
  type AutomationThreadStatus,
  type RankedThreadAutomationEntry,
} from "./lib/thread-automation-status.js";

export type ThreadAutomationsMap = Readonly<
  Record<string, readonly ThreadAutomationEntry[]>
>;

const REALTIME_INVALIDATE_DELAY_MS = 75;
const THREAD_LINKS_QUERY_KEY = ["automations-thread-links"] as const;

function automationDetailSubPath(automation: AutomationReadResult): string {
  const repairable =
    "problem" in automation && automation.problem === "missing-agent-prompt";
  return `${automation.projectId}/${automation.id}${repairable ? "/edit" : ""}`;
}

export function relationLabelKey(
  relation: AutomationThreadRelation,
): "relationTarget" | "relationCreated" | "relationRun" {
  switch (relation) {
    case "target":
      return "relationTarget";
    case "created":
      return "relationCreated";
    case "run":
      return "relationRun";
  }
}

export function statusLabelText(
  t: ReturnType<typeof automationsI18n.useI18n>["t"],
  entry: ThreadAutomationEntry,
  status: AutomationThreadStatus,
): string {
  const { automation } = entry;
  if ("problem" in automation) {
    return automation.problem === "missing-agent-prompt"
      ? t("promptRequired")
      : t("invalidData");
  }
  switch (status) {
    case "needs-attention":
      return automation.attentionState === "waiting-interaction"
        ? t("waitingForInput")
        : t("needsAttention");
    case "failed":
      return t("failed");
    case "running":
      return t("running");
    case "triggered":
      return t("triggered");
    case "scheduled":
      return formatScheduleStatusLabel(automation);
    case "inactive":
      return formatScheduleStatusLabel(automation);
  }
}

export function statusToneClass(status: AutomationThreadStatus): string {
  switch (status) {
    case "needs-attention":
      return "text-warning-text";
    case "failed":
      return "text-destructive-text";
    case "running":
      return "text-attention";
    case "triggered":
      return "text-success-foreground";
    case "scheduled":
    case "inactive":
      return "text-subtle-foreground";
  }
}

export function AutomationStatusAlarmIcon({
  status,
  sizeClassName = "size-3.5",
}: {
  status: AutomationThreadStatus;
  sizeClassName?: string;
}) {
  const iconName = status === "triggered" ? "AlarmClockCheck" : "AlarmClock";
  const colorClass =
    status === "needs-attention"
      ? "text-warning"
      : status === "failed"
        ? "text-destructive"
        : status === "running"
          ? "text-attention"
          : status === "triggered"
            ? "text-success"
            : "text-muted-foreground";
  const dotClass =
    status === "needs-attention"
      ? "bg-warning"
      : status === "failed"
        ? "bg-destructive"
        : status === "running"
          ? "bg-attention"
          : null;

  const glyph =
    status === "running" ? (
      <ActivityMotion motion="shine" active className="inline-flex shrink-0">
        <Icon
          name={iconName}
          fallback="Clock"
          className={cn(sizeClassName, "shrink-0", colorClass)}
          aria-hidden
        />
      </ActivityMotion>
    ) : (
      <Icon
        name={iconName}
        fallback="Clock"
        className={cn(sizeClassName, "shrink-0", colorClass)}
        aria-hidden
      />
    );

  if (dotClass === null) {
    return (
      <span className="relative inline-flex shrink-0 items-center justify-center">
        {glyph}
      </span>
    );
  }

  return (
    <span className="relative inline-flex shrink-0 items-center justify-center">
      {glyph}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute -right-0.5 -top-0.5 size-1.5 rounded-full ring-1 ring-sidebar",
          dotClass,
        )}
      />
    </span>
  );
}

export function useThreadAutomationsBatch({
  threads,
}: ExperimentalThreadRowMetadataDataInput): ThreadAutomationsMap | undefined {
  const rpc = useRpc<typeof automationRpcContract>();
  const hasThreads = threads.length > 0;

  const query = useQuery<ThreadAutomationsMap>(
    {
      queryKey: THREAD_LINKS_QUERY_KEY,
      queryFn: async () => {
        const response = await rpc.call("automations_thread_links", null);
        return response.threads;
      },
      enabled: hasThreads,
      staleTime: 30_000,
      placeholderData: (previous) => previous,
      retry: false,
    },
    automationQueryClient,
  );

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  useRealtime("automations", (payload) => {
    if (asSignal(payload) === null || !hasThreads) return;
    if (timerRef.current !== null) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void automationQueryClient.invalidateQueries(
        { queryKey: THREAD_LINKS_QUERY_KEY },
        { cancelRefetch: false },
      );
    }, REALTIME_INVALIDATE_DELAY_MS);
  });

  return query.data;
}

function MultiAutomationPopoverItem({
  ranked,
  busyId,
  onOpen,
  onClearAttention,
}: {
  ranked: RankedThreadAutomationEntry;
  busyId: string | null;
  onOpen: (automation: AutomationReadResult) => void;
  onClearAttention: (automation: AutomationReadResult) => void;
}) {
  const { t } = automationsI18n.useI18n();
  const { entry, status, detail } = ranked;
  const { automation } = entry;
  const relation = primaryAutomationRelation(entry.relations);
  const canClearAttention =
    !("problem" in automation) &&
    automation.attentionState === "needs-attention";

  return (
    <div className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1.5 transition-colors hover:bg-state-hover">
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => onOpen(automation)}
      >
        <span className="mt-0.5 inline-flex shrink-0">
          <AutomationStatusAlarmIcon status={status} sizeClassName="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-foreground">
            {automation.name}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs">
            <span className={statusToneClass(status)}>
              {statusLabelText(t, entry, status)}
            </span>
            <span aria-hidden className="text-subtle-foreground">
              ·
            </span>
            <span className="text-subtle-foreground">
              {t(relationLabelKey(relation))}
            </span>
          </span>
          {detail !== null ? (
            <span className="mt-0.5 line-clamp-2 block text-2xs text-muted-foreground">
              {detail}
            </span>
          ) : null}
        </span>
      </button>
      {canClearAttention ? (
        <TooltipProvider delayDuration={250}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={busyId === automation.id}
                aria-label={t("markHandled")}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onClearAttention(automation);
                }}
                className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-state-active hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
              >
                <Icon name="Check" className="size-3" aria-hidden />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">{t("markHandled")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : null}
    </div>
  );
}

function LinkedThreadRowAutomationBadge({
  thread,
  entries: rawEntries,
}: {
  thread: ExperimentalThreadRowMetadataProps<
    ThreadAutomationsMap | undefined
  >["thread"];
  entries: readonly ThreadAutomationEntry[];
}) {
  const { t } = automationsI18n.useI18n();
  const navigate = useBbNavigate();
  const rpc = useRpc<typeof automationRpcContract>();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const summary = useMemo(
    () => summarizeSidebarThreadAutomations(rawEntries, thread),
    [rawEntries, thread],
  );

  const openAutomation = useCallback(
    (automation: AutomationReadResult) => {
      setOpen(false);
      navigate.toPluginPanel(PANEL_PATH, {
        subPath: automationDetailSubPath(automation),
      });
    },
    [navigate],
  );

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
          { queryKey: THREAD_LINKS_QUERY_KEY },
          { cancelRefetch: false },
        );
        void automationQueryClient.invalidateQueries(
          { queryKey: ["automations-for-thread", thread.id] },
          { cancelRefetch: false },
        );
        toast.success(t("attentionCleared"));
      } catch (error: unknown) {
        toast.error(t("failedToClearAttention", { error: errorText(error) }));
      } finally {
        setBusyId(null);
      }
    },
    [rpc, t, thread.id],
  );

  if (summary === null) return null;

  const { status, entries, primary } = summary;
  const primaryStatusText = statusLabelText(t, primary.entry, primary.status);

  if (entries.length === 1) {
    const automation = primary.entry.automation;
    const ariaLabel = t("openAutomationAria", { name: automation.name });
    return (
      <TooltipProvider delayDuration={250}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              data-automation-row-badge={status}
              aria-label={ariaLabel}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openAutomation(automation);
              }}
              className="inline-flex size-4 max-md:pointer-coarse:size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <AutomationStatusAlarmIcon
                status={status}
                sizeClassName="size-3.5"
              />
            </button>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-72">
            <div className="truncate font-medium">{automation.name}</div>
            <div className="text-primary-foreground/80">
              {primaryStatusText} ·{" "}
              {t(
                relationLabelKey(
                  primaryAutomationRelation(primary.entry.relations),
                ),
              )}
            </div>
            {primary.detail !== null ? (
              <div className="mt-0.5 line-clamp-2 text-primary-foreground/75">
                {primary.detail}
              </div>
            ) : null}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  const ariaLabel = t("viewThreadAutomationsAria", { count: entries.length });
  return (
    <TooltipProvider delayDuration={250}>
      <Popover open={open} onOpenChange={setOpen}>
        <Tooltip open={open ? false : undefined}>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-automation-row-badge={status}
                aria-label={ariaLabel}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                className="inline-flex size-4 max-md:pointer-coarse:size-6 shrink-0 cursor-pointer items-center justify-center rounded-sm transition-colors hover:bg-state-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <AutomationStatusAlarmIcon
                  status={status}
                  sizeClassName="size-3.5"
                />
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-72">
            <div className="font-medium">
              {t("threadAutomationsTooltipCount", { count: entries.length })}
            </div>
            <div className="truncate text-primary-foreground/80">
              {primary.entry.automation.name} · {primaryStatusText}
            </div>
            {primary.detail !== null ? (
              <div className="mt-0.5 line-clamp-2 text-primary-foreground/75">
                {primary.detail}
              </div>
            ) : null}
          </TooltipContent>
        </Tooltip>
        <PopoverContent
          align="start"
          side="right"
          sideOffset={8}
          className="w-72 p-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex items-center justify-between px-2 py-1 text-2xs font-medium text-subtle-foreground">
            <span>{t("linkedAutomationsTitle")}</span>
            <span className="tabular-nums">{entries.length}</span>
          </div>
          <div className="space-y-0.5">
            {entries.map((ranked) => (
              <MultiAutomationPopoverItem
                key={ranked.entry.automation.id}
                ranked={ranked}
                busyId={busyId}
                onOpen={openAutomation}
                onClearAttention={(automation) =>
                  void clearAttention(automation)
                }
              />
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}

export function ThreadRowAutomationBadge({
  thread,
  data,
}: ExperimentalThreadRowMetadataProps<ThreadAutomationsMap | undefined>) {
  const entries = data?.[thread.id];
  if (entries === undefined || entries.length === 0) return null;
  return <LinkedThreadRowAutomationBadge thread={thread} entries={entries} />;
}
