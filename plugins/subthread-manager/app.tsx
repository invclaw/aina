import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  definePluginApp,
  experimental_THREAD_CONTEXT_SEGMENT_GROUPS,
  experimental_useAppPanel,
  useBbNavigate,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextSegmentInput,
  type ExperimentalThreadContextSegmentProps,
  type PluginPendingInteractionProps,
  type StandardSchemaV1InferOutput,
} from "@get-bb/plugin-sdk/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChoiceDropdownSetting } from "@/components/ui/settings-choice-dropdown";
import {
  SETTINGS_INLINE_SELECT_CLASS,
  SettingsList,
  SettingsListItem,
  SettingsListMessage,
} from "@/components/ui/settings-section";
import { Switch } from "@/components/ui/switch";
import { isNonImeKey } from "@/lib/ime-keyboard";
import {
  APPROVAL_RENDERER_ID,
  approvalPayloadSchema,
  MAX_BATCH_SIZE,
  MAX_CONCURRENT_CHILDREN,
  MAX_DEPTH,
  MAX_TOTAL_CHILDREN,
  MIN_BATCH_SIZE,
  MIN_CONCURRENT_CHILDREN,
  MIN_DEPTH,
  MIN_TOTAL_CHILDREN,
  STATE_CHANGED_CHANNEL,
  type AggregationMode,
  type ChildRole,
  type CompletionCleanup,
  type DelegationMode,
  type EnvironmentStrategy,
  type PolicyRule,
  type PolicySource,
  type subthreadManagerRpcContract,
  type TrackedChildStatus,
} from "./src/contracts.js";
import { subthreadI18n } from "./src/i18n.js";

type ConfigurationView = StandardSchemaV1InferOutput<
  (typeof subthreadManagerRpcContract)["getConfiguration"]["output"]
>;
type ThreadOverviewView = StandardSchemaV1InferOutput<
  (typeof subthreadManagerRpcContract)["getThreadOverview"]["output"]
>;

const SUBTHREADS_TAB_ID = "subthreads";
const INHERIT_VALUE = "__inherit__";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function modeLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  mode: DelegationMode,
): string {
  switch (mode) {
    case "off":
      return t("modeOffTitle");
    case "ask":
      return t("modeAskTitle");
    case "auto":
      return t("modeAutoTitle");
  }
}

function roleLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  role: ChildRole,
): string {
  switch (role) {
    case "research":
      return t("roleResearch");
    case "implement":
      return t("roleImplement");
    case "review":
      return t("roleReview");
  }
}

function envLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  strategy: EnvironmentStrategy,
): string {
  return strategy === "worktree" ? t("envWorktree") : t("envShareParent");
}

function statusLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  status: TrackedChildStatus,
): string {
  switch (status) {
    case "active":
      return t("statusActive");
    case "completed":
      return t("statusCompleted");
    case "failed":
      return t("statusFailed");
    case "archived":
      return t("statusArchived");
    case "deleted":
      return t("statusDeleted");
    case "cancelled":
      return t("statusCancelled");
  }
}

function sourceLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  source: PolicySource,
): string {
  switch (source) {
    case "global":
      return t("sourceGlobal");
    case "project":
      return t("sourceProject");
    case "thread":
      return t("sourceThread");
  }
}

function aggregationLabel(
  t: ReturnType<typeof subthreadI18n.useT>,
  aggregation: AggregationMode,
): string {
  return aggregation === "batch"
    ? t("aggregationBatchTitle")
    : t("aggregationIndividualTitle");
}

type NumericPolicyField =
  | "maxConcurrentChildren"
  | "maxTotalChildren"
  | "maxDepth"
  | "maxBatchSize";

const NUMERIC_BOUNDS: Record<NumericPolicyField, { min: number; max: number }> =
  {
    maxConcurrentChildren: {
      min: MIN_CONCURRENT_CHILDREN,
      max: MAX_CONCURRENT_CHILDREN,
    },
    maxTotalChildren: { min: MIN_TOTAL_CHILDREN, max: MAX_TOTAL_CHILDREN },
    maxDepth: { min: MIN_DEPTH, max: MAX_DEPTH },
    maxBatchSize: { min: MIN_BATCH_SIZE, max: MAX_BATCH_SIZE },
  };

function numericDraftsFor(
  global: PolicyRule,
): Record<NumericPolicyField, string> {
  return {
    maxConcurrentChildren: String(global.maxConcurrentChildren),
    maxTotalChildren: String(global.maxTotalChildren),
    maxDepth: String(global.maxDepth),
    maxBatchSize: String(global.maxBatchSize),
  };
}

function SubthreadManagerSettings() {
  const t = subthreadI18n.useT();
  const rpc = useRpc<typeof subthreadManagerRpcContract>();
  const [view, setView] = useState<ConfigurationView | null>(null);
  const [drafts, setDrafts] = useState<Record<NumericPolicyField, string>>({
    maxConcurrentChildren: "3",
    maxTotalChildren: "8",
    maxDepth: "1",
    maxBatchSize: "4",
  });
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<NumericPolicyField | null>(
    null,
  );
  const activeRef = useRef(true);
  const savingRef = useRef(false);

  const applyView = useCallback((next: ConfigurationView) => {
    setView(next);
    setDrafts(numericDraftsFor(next.config.global));
  }, []);

  const refetch = useCallback(() => {
    if (savingRef.current) return;
    void rpc.call("getConfiguration", null).then(
      (next) => {
        if (!activeRef.current || savingRef.current) return;
        applyView(next);
        setError(null);
        setSaveState("saved");
      },
      (loadError: unknown) => {
        if (!activeRef.current) return;
        setError(errorMessage(loadError));
        setSaveState("error");
      },
    );
  }, [applyView, rpc]);

  useEffect(() => {
    activeRef.current = true;
    refetch();
    return () => {
      activeRef.current = false;
    };
  }, [refetch]);

  useRealtime(STATE_CHANGED_CHANNEL, refetch);

  async function saveGlobal(nextGlobal: PolicyRule): Promise<void> {
    savingRef.current = true;
    setSaveState("saving");
    setError(null);
    try {
      const saved = await rpc.call("setGlobalPolicy", nextGlobal);
      if (!activeRef.current) return;
      applyView(saved);
      setSaveState("saved");
    } catch (saveError) {
      if (!activeRef.current) return;
      setError(errorMessage(saveError));
      setSaveState("error");
    } finally {
      savingRef.current = false;
    }
  }

  async function saveProjectMode(
    projectId: string,
    selected: string,
  ): Promise<void> {
    savingRef.current = true;
    setSaveState("saving");
    setError(null);
    try {
      const existing =
        view?.config.projectOverrides.find(
          (entry) => entry.projectId === projectId,
        )?.override ?? {};
      const nextOverride =
        selected === INHERIT_VALUE
          ? (() => {
              const { mode: _omitted, ...rest } = existing;
              return Object.keys(rest).length === 0 ? null : rest;
            })()
          : { ...existing, mode: selected as DelegationMode };
      const saved = await rpc.call("setProjectOverride", {
        projectId,
        override: nextOverride,
      });
      if (!activeRef.current) return;
      applyView(saved);
      setSaveState("saved");
    } catch (saveError) {
      if (!activeRef.current) return;
      setError(errorMessage(saveError));
      setSaveState("error");
    } finally {
      savingRef.current = false;
    }
  }

  function commitNumericField(field: NumericPolicyField): void {
    if (view === null) return;
    const bounds = NUMERIC_BOUNDS[field];
    const raw = drafts[field].trim();
    if (!/^\d+$/u.test(raw)) {
      setInvalidField(field);
      return;
    }
    const parsed = Number(raw);
    if (
      !Number.isSafeInteger(parsed) ||
      parsed < bounds.min ||
      parsed > bounds.max
    ) {
      setInvalidField(field);
      return;
    }
    setInvalidField(null);
    if (view.config.global[field] === parsed) return;
    void saveGlobal({ ...view.config.global, [field]: parsed });
  }

  if (view === null) {
    return (
      <SettingsList>
        <SettingsListMessage tone={error === null ? "muted" : "error"}>
          {error ?? t("loadingPolicy")}
        </SettingsListMessage>
      </SettingsList>
    );
  }

  const global = view.config.global;
  const disabled = saveState === "saving";

  const modeOptions = [
    {
      key: "off",
      title: t("modeOffTitle"),
      description: t("modeOffDescription"),
    },
    {
      key: "ask",
      title: t("modeAskTitle"),
      description: t("modeAskDescription"),
    },
    {
      key: "auto",
      title: t("modeAutoTitle"),
      description: t("modeAutoDescription"),
    },
  ] as const;

  const aggregationOptions = [
    {
      key: "batch",
      title: t("aggregationBatchTitle"),
      description: t("aggregationBatchDescription"),
    },
    {
      key: "individual",
      title: t("aggregationIndividualTitle"),
      description: t("aggregationIndividualDescription"),
    },
  ] as const;

  const cleanupOptions = [
    {
      key: "keep",
      title: t("cleanupKeepTitle"),
      description: t("cleanupKeepDescription"),
    },
    {
      key: "stop",
      title: t("cleanupStopTitle"),
      description: t("cleanupStopDescription"),
    },
    {
      key: "archive",
      title: t("cleanupArchiveTitle"),
      description: t("cleanupArchiveDescription"),
    },
  ] as const;

  const invalidBounds =
    invalidField === null ? null : NUMERIC_BOUNDS[invalidField];

  return (
    <div className="w-full space-y-5">
      <SettingsList>
        <ChoiceDropdownSetting
          label={t("defaultModeLabel")}
          description={t("defaultModeDescription")}
          triggerAriaLabel={t("defaultModeAriaLabel")}
          options={modeOptions}
          selected={{
            key: global.mode,
            title: modeLabel(t, global.mode),
          }}
          disabled={disabled}
          onSelect={(key) => {
            const nextMode = key as DelegationMode;
            if (nextMode !== global.mode) {
              void saveGlobal({ ...global, mode: nextMode });
            }
          }}
        />
      </SettingsList>

      <SettingsList
        title={t("limitsSectionTitle")}
        description={t("limitsSectionDescription")}
      >
        {(
          [
            [
              "maxConcurrentChildren",
              t("maxConcurrentTitle"),
              t("maxConcurrentDescription"),
              t("maxConcurrentAriaLabel"),
            ],
            [
              "maxTotalChildren",
              t("maxTotalTitle"),
              t("maxTotalDescription"),
              t("maxTotalAriaLabel"),
            ],
            [
              "maxDepth",
              t("maxDepthTitle"),
              t("maxDepthDescription"),
              t("maxDepthAriaLabel"),
            ],
            [
              "maxBatchSize",
              t("maxBatchTitle"),
              t("maxBatchDescription"),
              t("maxBatchAriaLabel"),
            ],
          ] as const
        ).map(([field, title, description, ariaLabel]) => {
          const bounds = NUMERIC_BOUNDS[field];
          return (
            <SettingsListItem
              key={field}
              title={title}
              description={description}
              control={
                <Input
                  aria-label={ariaLabel}
                  aria-invalid={invalidField === field}
                  className="w-24"
                  disabled={disabled}
                  inputMode="numeric"
                  min={bounds.min}
                  max={bounds.max}
                  step={1}
                  type="number"
                  value={drafts[field]}
                  onBlur={() => commitNumericField(field)}
                  onChange={(event) => {
                    setDrafts((current) => ({
                      ...current,
                      [field]: event.target.value,
                    }));
                    if (invalidField === field) setInvalidField(null);
                  }}
                  onKeyDown={(event) => {
                    if (isNonImeKey(event, "Enter")) event.currentTarget.blur();
                  }}
                />
              }
            />
          );
        })}
      </SettingsList>

      <SettingsList
        title={t("coordinationSectionTitle")}
        description={t("coordinationSectionDescription")}
      >
        <ChoiceDropdownSetting
          label={t("aggregationLabel")}
          description={t("aggregationDescription")}
          triggerAriaLabel={t("aggregationAriaLabel")}
          options={aggregationOptions}
          selected={{
            key: global.aggregation,
            title: aggregationLabel(t, global.aggregation),
          }}
          disabled={disabled}
          onSelect={(key) => {
            const nextAggregation = key as AggregationMode;
            if (nextAggregation !== global.aggregation) {
              void saveGlobal({ ...global, aggregation: nextAggregation });
            }
          }}
        />
        <ChoiceDropdownSetting
          label={t("cleanupLabel")}
          description={t("cleanupDescription")}
          triggerAriaLabel={t("cleanupAriaLabel")}
          options={cleanupOptions}
          selected={{
            key: global.completionCleanup,
            title:
              global.completionCleanup === "keep"
                ? t("cleanupKeepTitle")
                : global.completionCleanup === "stop"
                  ? t("cleanupStopTitle")
                  : t("cleanupArchiveTitle"),
          }}
          disabled={disabled}
          onSelect={(key) => {
            const nextCleanup = key as CompletionCleanup;
            if (nextCleanup !== global.completionCleanup) {
              void saveGlobal({ ...global, completionCleanup: nextCleanup });
            }
          }}
        />
        <SettingsListItem
          title={t("reviewProviderTitle")}
          description={t("reviewProviderDescription")}
          control={
            <Switch
              aria-label={t("reviewProviderAriaLabel")}
              checked={global.preferDifferentReviewProvider}
              disabled={disabled}
              onCheckedChange={(checked) => {
                void saveGlobal({
                  ...global,
                  preferDifferentReviewProvider: checked,
                });
              }}
            />
          }
        />
      </SettingsList>

      <SettingsList
        title={t("projectOverridesTitle")}
        description={t("projectOverridesDescription")}
      >
        {view.projects.length === 0 ? (
          <SettingsListMessage>{t("noProjects")}</SettingsListMessage>
        ) : (
          view.projects.map((project) => {
            const overrideMode =
              view.config.projectOverrides.find(
                (entry) => entry.projectId === project.id,
              )?.override.mode ?? INHERIT_VALUE;
            return (
              <SettingsListItem
                key={project.id}
                title={project.name}
                control={
                  <Select
                    disabled={disabled}
                    value={overrideMode}
                    onValueChange={(value) => {
                      void saveProjectMode(project.id, value);
                    }}
                  >
                    <SelectTrigger
                      aria-label={t("projectModeAriaLabel", {
                        project: project.name,
                      })}
                      className={SETTINGS_INLINE_SELECT_CLASS}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent align="end">
                      <SelectItem value={INHERIT_VALUE}>
                        {t("inheritGlobal", {
                          mode: modeLabel(t, global.mode),
                        })}
                      </SelectItem>
                      <SelectItem value="off">{t("modeOffTitle")}</SelectItem>
                      <SelectItem value="ask">{t("modeAskTitle")}</SelectItem>
                      <SelectItem value="auto">{t("modeAutoTitle")}</SelectItem>
                    </SelectContent>
                  </Select>
                }
              />
            );
          })
        )}
      </SettingsList>

      <div className="flex min-h-5 justify-end" aria-live="polite">
        {invalidBounds !== null ? (
          <span className="text-xs text-destructive" role="alert">
            {t("invalidIntegerRange", {
              min: invalidBounds.min,
              max: invalidBounds.max,
            })}
          </span>
        ) : error !== null ? (
          <span className="text-xs text-destructive" role="alert">
            {error}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground" role="status">
            {saveState === "saving" ? t("saving") : t("saved")}
          </span>
        )}
      </div>
    </div>
  );
}

function DelegationApprovalCard({
  interaction,
  submit,
  cancel,
}: PluginPendingInteractionProps) {
  const t = subthreadI18n.useT();
  const parsed = useMemo(
    () => approvalPayloadSchema.safeParse(interaction.payload),
    [interaction.payload],
  );
  const defaultSelection = useMemo(
    () => (parsed.success ? parsed.data.tasks.map((task) => task.index) : []),
    [parsed],
  );
  const [selectionState, setSelectionState] = useState<{
    interactionId: string;
    indices: number[];
  }>(() => ({
    interactionId: interaction.id,
    indices: defaultSelection,
  }));
  const [busy, setBusy] = useState(false);

  const selected =
    selectionState.interactionId === interaction.id
      ? selectionState.indices
      : defaultSelection;

  if (!parsed.success) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {t("approvalInvalidPayload")}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void cancel().catch(() => {});
          }}
        >
          {t("approvalCancel")}
        </Button>
      </div>
    );
  }

  const payload = parsed.data;
  const selectedSet = new Set(selected);

  function toggleTask(index: number): void {
    setSelectionState((current) => {
      const base =
        current.interactionId === interaction.id
          ? current.indices
          : defaultSelection;
      const next = base.includes(index)
        ? base.filter((item) => item !== index)
        : [...base, index].sort((a, b) => a - b);
      return { interactionId: interaction.id, indices: next };
    });
  }

  async function handleApprove(): Promise<void> {
    setBusy(true);
    try {
      await submit({
        decision: "approve",
        approvedIndices: selected,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDecline(): Promise<void> {
    setBusy(true);
    try {
      await submit({ decision: "decline" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <Icon name="Fork" className="size-4 shrink-0 text-muted-foreground" />
          <span>{t("approvalHeader", { count: payload.tasks.length })}</span>
        </div>
        <p className="text-xs text-muted-foreground">{payload.summary}</p>
        <p className="text-2xs text-muted-foreground">
          {t("approvalBudgetLine", {
            current: payload.currentTotal,
            max: payload.maxTotal,
            concurrent: payload.maxConcurrent,
            aggregation: aggregationLabel(t, payload.aggregation),
          })}
        </p>
      </div>

      <div className="space-y-2">
        {payload.tasks.map((task) => {
          const checked = selectedSet.has(task.index);
          return (
            <label
              key={task.index}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-surface-recessed p-2.5"
            >
              <Checkbox
                aria-label={t("approvalSelectTaskAriaLabel", {
                  title: task.title,
                })}
                checked={checked}
                disabled={busy}
                onCheckedChange={() => toggleTask(task.index)}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-medium text-foreground">
                    {task.title}
                  </span>
                  <Badge variant="secondary">{roleLabel(t, task.role)}</Badge>
                  <Badge variant="outline">
                    {envLabel(t, task.environmentStrategy)}
                  </Badge>
                  {task.providerLabel !== null ? (
                    <Badge variant="outline">{task.providerLabel}</Badge>
                  ) : null}
                </div>
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {task.promptPreview}
                </p>
              </div>
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            void handleDecline();
          }}
        >
          {t("approvalDecline")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || selected.length === 0}
          onClick={() => {
            void handleApprove();
          }}
        >
          {t("approvalApproveSelected", { count: selected.length })}
        </Button>
      </div>
    </div>
  );
}

function useThreadOverview(threadId: string) {
  const rpc = useRpc<typeof subthreadManagerRpcContract>();
  const [overview, setOverview] = useState<ThreadOverviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRef = useRef(true);

  const refetch = useCallback(() => {
    void rpc.call("getThreadOverview", { threadId }).then(
      (next) => {
        if (!activeRef.current) return;
        setOverview(next);
        setError(null);
      },
      (loadError: unknown) => {
        if (!activeRef.current) return;
        setError(errorMessage(loadError));
      },
    );
  }, [rpc, threadId]);

  useEffect(() => {
    activeRef.current = true;
    refetch();
    return () => {
      activeRef.current = false;
    };
  }, [refetch]);

  useRealtime(STATE_CHANGED_CHANNEL, refetch);

  return { overview, setOverview, error, setError, refetch, rpc };
}

function ThreadSubthreadsPanel({ threadId }: { threadId: string }) {
  const t = subthreadI18n.useT();
  const navigate = useBbNavigate();
  const { overview, setOverview, error, setError, rpc } =
    useThreadOverview(threadId);
  const [busy, setBusy] = useState(false);

  if (overview === null) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        {error ?? t("loadingThread")}
      </div>
    );
  }

  const overrideValue = overview.threadOverride?.mode ?? INHERIT_VALUE;
  const hasActiveChildren = overview.activeCount > 0;
  const hasCompletedChildren = overview.children.some(
    (child) => child.status === "completed",
  );

  async function changeOverride(selected: string): Promise<void> {
    if (overview === null) return;
    setBusy(true);
    setError(null);
    try {
      const existing = overview.threadOverride ?? {};
      const nextOverride =
        selected === INHERIT_VALUE
          ? (() => {
              const { mode: _omitted, ...rest } = existing;
              return Object.keys(rest).length === 0 ? null : rest;
            })()
          : { ...existing, mode: selected as DelegationMode };
      const updated = await rpc.call("setThreadOverride", {
        threadId,
        override: nextOverride,
      });
      setOverview(updated);
    } catch (mutationError) {
      setError(errorMessage(mutationError));
    } finally {
      setBusy(false);
    }
  }

  async function handleStopChild(childThreadId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const updated = await rpc.call("stopChild", {
        parentThreadId: threadId,
        childThreadId,
      });
      setOverview(updated);
    } catch (mutationError) {
      setError(errorMessage(mutationError));
    } finally {
      setBusy(false);
    }
  }

  async function handleStopAll(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const updated = await rpc.call("stopAllChildren", {
        parentThreadId: threadId,
      });
      setOverview(updated);
    } catch (mutationError) {
      setError(errorMessage(mutationError));
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveCompleted(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const updated = await rpc.call("archiveCompletedChildren", {
        parentThreadId: threadId,
      });
      setOverview(updated);
    } catch (mutationError) {
      setError(errorMessage(mutationError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-2 rounded-md border border-border bg-surface-recessed p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">
              {t("panelModeLabel")}
            </div>
            <div className="text-2xs text-muted-foreground">
              {t("panelSourceLabel", {
                source: sourceLabel(t, overview.policySource),
              })}
            </div>
          </div>
          <Select
            disabled={busy}
            value={overrideValue}
            onValueChange={(value) => {
              void changeOverride(value);
            }}
          >
            <SelectTrigger
              aria-label={t("panelModeAriaLabel")}
              className={SETTINGS_INLINE_SELECT_CLASS}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value={INHERIT_VALUE}>
                {t("inheritParent", {
                  mode: modeLabel(t, overview.effectivePolicy.mode),
                })}
              </SelectItem>
              <SelectItem value="off">{t("modeOffTitle")}</SelectItem>
              <SelectItem value="ask">{t("modeAskTitle")}</SelectItem>
              <SelectItem value="auto">{t("modeAutoTitle")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <p className="text-xs text-muted-foreground">
          {t("panelBudgetLine", {
            active: overview.activeCount,
            maxConcurrent: overview.effectivePolicy.maxConcurrentChildren,
            total: overview.totalCount,
            maxTotal: overview.effectivePolicy.maxTotalChildren,
            depth: overview.depth,
            maxDepth: overview.effectivePolicy.maxDepth,
          })}
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !hasActiveChildren}
            onClick={() => {
              void handleStopAll();
            }}
          >
            {t("panelStopAll")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !hasCompletedChildren}
            onClick={() => {
              void handleArchiveCompleted();
            }}
          >
            {t("panelArchiveCompleted")}
          </Button>
        </div>
      </div>

      {error !== null ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div className="space-y-2">
        <div className="text-xs font-medium text-muted-foreground">
          {t("panelChildrenHeading", { count: overview.children.length })}
        </div>
        {overview.children.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t("panelNoChildren")}
          </p>
        ) : (
          <div className="space-y-2">
            {overview.children.map((child) => (
              <div
                key={child.threadId}
                className="flex items-start justify-between gap-2 rounded-md border border-border p-2.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="h-auto max-w-full justify-start p-0 text-left font-medium"
                    aria-label={t("panelOpenThread", { title: child.title })}
                    onClick={() => {
                      navigate.toThread(child.threadId);
                    }}
                  >
                    <span className="truncate">{child.title}</span>
                  </Button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        child.status === "failed"
                          ? "destructive"
                          : child.status === "active"
                            ? "default"
                            : "secondary"
                      }
                    >
                      {statusLabel(t, child.status)}
                    </Badge>
                    <Badge variant="outline">{roleLabel(t, child.role)}</Badge>
                    <Badge variant="outline">
                      {envLabel(t, child.environmentStrategy)}
                    </Badge>
                  </div>
                </div>
                {child.status === "active" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      void handleStopChild(child.threadId);
                    }}
                  >
                    {t("panelStopChild")}
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {overview.batches.length > 0 ? (
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">
            {t("panelBatchesHeading", { count: overview.batches.length })}
          </div>
          <div className="space-y-1.5">
            {overview.batches.map((batch) => {
              const settled = batch.childThreadIds.filter((id) => {
                const match = overview.children.find(
                  (child) => child.threadId === id,
                );
                return match !== undefined && match.status !== "active";
              }).length;
              return (
                <div
                  key={batch.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border px-2.5 py-2 text-xs"
                >
                  <span className="min-w-0 truncate text-foreground">
                    {batch.summary}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="text-muted-foreground">
                      {t("panelBatchProgress", {
                        done: settled,
                        total: batch.childThreadIds.length,
                      })}
                    </span>
                    <Badge variant="secondary">
                      {batch.summaryDelivered
                        ? t("panelBatchDelivered")
                        : t("panelBatchWaiting")}
                    </Badge>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function useSubthreadsSegmentVisible(
  input: ExperimentalThreadContextSegmentInput,
): boolean {
  const { overview } = useThreadOverview(input.threadId);
  if (overview === null) return false;
  return overview.totalCount > 0 || overview.threadOverride !== null;
}

function SubthreadsContextSummary({
  threadId,
}: ExperimentalThreadContextSegmentProps) {
  const t = subthreadI18n.useT();
  const { overview } = useThreadOverview(threadId);
  if (overview === null) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <Icon name="Fork" className="size-3.5 shrink-0" />
      <span>
        {t("contextSegmentSummary", {
          active: overview.activeCount,
          maxConcurrent: overview.effectivePolicy.maxConcurrentChildren,
          mode: modeLabel(t, overview.effectivePolicy.mode),
        })}
      </span>
    </span>
  );
}

function SubthreadsContextAction(
  _props: ExperimentalThreadContextSegmentProps,
) {
  const t = subthreadI18n.useT();
  const panel = experimental_useAppPanel();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-6 px-2 text-xs"
      onClick={() => {
        panel.openTab({
          tab: {
            id: SUBTHREADS_TAB_ID,
            context: { kind: "thread" },
            availability: "action",
          },
        });
      }}
    >
      {t("contextSegmentOpen")}
    </Button>
  );
}

export default definePluginApp((app) => {
  app.slots.settingsSection({
    id: "policy",
    component: SubthreadManagerSettings,
  });
  app.slots.pendingInteraction({
    id: APPROVAL_RENDERER_ID,
    component: DelegationApprovalCard,
  });
  app.slots.experimental_tab({
    context: { kind: "thread" },
    availability: "action",
    id: SUBTHREADS_TAB_ID,
    title: subthreadI18n.t("tabTitle"),
    icon: "Fork",
    component: ThreadSubthreadsPanel,
  });
  app.slots.experimental_threadContextSegment({
    id: "subthreads-summary",
    title: subthreadI18n.t("tabTitle"),
    group: experimental_THREAD_CONTEXT_SEGMENT_GROUPS.thread,
    order: 20,
    summary: SubthreadsContextSummary,
    action: SubthreadsContextAction,
    useVisible: useSubthreadsSegmentVisible,
  });
});
