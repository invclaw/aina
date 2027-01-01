import type { SessionImportCommitResponse } from "@bb/server-contract";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Button } from "@bb/shared-ui/button";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { sessionImportI18n } from "./session-import-i18n";

export interface ImportProgressState {
  completed: number;
  total: number;
  importedCount: number;
  failedCount: number;
}

export interface ImportOutcomeState {
  importedCount: number;
  alreadyImportedCount: number;
  projectsCreatedCount: number;
  firstThreadId: string | null;
  failed: SessionImportCommitResponse["failed"];
  stopped: boolean;
}

export function SessionImportProgressBanner({
  progress,
  onStop,
}: {
  progress: ImportProgressState;
  onStop: () => void;
}) {
  const { t } = sessionImportI18n.useTranslate();
  const importPercent =
    progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <ActivityMotion
            motion="spin"
            icon="Spinner"
            iconClassName="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate font-medium text-foreground">
            {t("importingConversations")}
          </span>
          <span className="shrink-0 tabular-nums text-muted-foreground">
            {progress.completed} / {progress.total}
            {progress.failedCount > 0
              ? t("progressFailedSuffix", { count: progress.failedCount })
              : ""}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="tabular-nums text-muted-foreground">
            {importPercent}%
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 gap-1 px-2 text-xs"
            onClick={onStop}
          >
            <Icon name="Square" className="size-2.5 fill-current" aria-hidden />
            {t("stop")}
          </Button>
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={t("progressAria")}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.completed}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${importPercent}%` }}
        />
      </div>
    </div>
  );
}

export function SessionImportOutcomeBanner({
  outcome,
  onOpenThread,
}: {
  outcome: ImportOutcomeState;
  onOpenThread?: (threadId: string) => void;
}) {
  const { t } = sessionImportI18n.useTranslate();
  const hasFailures = outcome.failed.length > 0;
  const stoppedEmpty = outcome.stopped && outcome.importedCount === 0;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-recessed px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Icon
            name={hasFailures || stoppedEmpty ? "AlertCircle" : "CircleCheck"}
            className={cn(
              "size-4 shrink-0",
              hasFailures
                ? "text-destructive"
                : stoppedEmpty
                  ? "text-muted-foreground"
                  : "text-success",
            )}
            aria-hidden
          />
          <span className="text-foreground">
            {outcome.stopped
              ? outcome.importedCount > 0
                ? outcome.importedCount === 1
                  ? t("stoppedImportedOne")
                  : t("stoppedImportedMany", { count: outcome.importedCount })
                : outcome.alreadyImportedCount > 0
                  ? t("stoppedAlreadyImported", {
                      count: outcome.alreadyImportedCount,
                    })
                  : t("importStopped")
              : outcome.importedCount > 0
                ? outcome.importedCount === 1
                  ? t("importedOne")
                  : t("importedMany", { count: outcome.importedCount })
                : outcome.alreadyImportedCount > 0
                  ? t("alreadyImportedCount", {
                      count: outcome.alreadyImportedCount,
                    })
                  : t("noNewImported")}
            {outcome.projectsCreatedCount > 0
              ? outcome.projectsCreatedCount === 1
                ? t("createdProjectsOneSuffix")
                : t("createdProjectsManySuffix", {
                    count: outcome.projectsCreatedCount,
                  })
              : ""}
            {hasFailures
              ? t("failedRetrySuffix", { count: outcome.failed.length })
              : ""}
          </span>
        </div>
        {onOpenThread && outcome.firstThreadId ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-xs"
            onClick={() => onOpenThread(outcome.firstThreadId!)}
          >
            {t("openConversation")}
          </Button>
        ) : null}
      </div>
      {hasFailures ? (
        <ul className="space-y-1 border-t border-border/70 pt-1.5 text-destructive">
          {outcome.failed.slice(0, 5).map((item) => (
            <li key={item.sessionId} className="truncate font-mono">
              {item.sessionId}: {item.error}
            </li>
          ))}
          {outcome.failed.length > 5 ? (
            <li className="text-muted-foreground">
              {t("andMoreFailures", { count: outcome.failed.length - 5 })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

export function SessionImportFooter({
  importProgress,
  selectedCount,
  canCommit,
  isImporting,
  onClear,
  onCommit,
}: {
  importProgress: ImportProgressState | null;
  selectedCount: number;
  canCommit: boolean;
  isImporting: boolean;
  onClear: () => void;
  onCommit: () => void;
}) {
  const { t } = sessionImportI18n.useTranslate();

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
      <p className="text-xs text-muted-foreground">
        {importProgress !== null
          ? t("footerImporting")
          : selectedCount > 0
            ? t("footerSelected", { count: selectedCount })
            : t("footerReadOnly")}
      </p>

      <div className="flex items-center gap-2">
        {selectedCount > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isImporting}
            onClick={onClear}
          >
            {t("clear")}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          disabled={!canCommit || isImporting}
          onClick={onCommit}
        >
          {isImporting ? (
            <ActivityMotion
              motion="spin"
              icon="Spinner"
              iconClassName="size-3.5"
              aria-hidden
            />
          ) : (
            <Icon name="Download" className="size-3.5" aria-hidden />
          )}
          {importProgress !== null
            ? t("importingProgressButton", {
                completed: importProgress.completed,
                total: importProgress.total,
              })
            : selectedCount > 0
              ? t("importSelectedCount", { count: selectedCount })
              : t("importSelected")}
        </Button>
      </div>
    </div>
  );
}
