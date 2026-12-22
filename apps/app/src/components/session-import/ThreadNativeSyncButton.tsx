import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Button } from "@bb/shared-ui/button";
import { COARSE_POINTER_ICON_SIZE_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { Icon } from "@bb/shared-ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { cn } from "@bb/shared-ui/lib/utils";
import { HEADER_ICON_BUTTON_CLASS } from "@/components/layout/AppPageHeader";
import { appToast } from "@/components/ui/app-toast";
import { invalidateThreadSyncedCaches } from "@/hooks/cache-owners/session-import-cache-owner";
import {
  fetchSessionImportSyncStatus,
  syncSessionImportThread,
} from "@/lib/session-import-api";
import { sessionImportI18n } from "./session-import-i18n";

const SYNCED_EVENT_NAME = "bb:session-import-synced";

export interface ThreadNativeSyncButtonProps {
  threadId: string;
  supportsSessionImport: boolean;
  isActive: boolean;
  archived: boolean;
}

export function ThreadNativeSyncButton({
  threadId,
  supportsSessionImport,
  isActive,
  archived,
}: ThreadNativeSyncButtonProps) {
  const { t } = sessionImportI18n.useTranslate();
  const queryClient = useQueryClient();
  const [outdatedThreadId, setOutdatedThreadId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!supportsSessionImport || archived || isActive) return;
    const controller = new AbortController();
    const runCheck = () => {
      if (controller.signal.aborted) return;
      void fetchSessionImportSyncStatus(
        { threadIds: [threadId] },
        controller.signal,
      )
        .then((response) => {
          if (controller.signal.aborted) return;
          const needs = response.threads.some(
            (entry) => entry.threadId === threadId,
          );
          setOutdatedThreadId(needs ? threadId : null);
        })
        .catch(() => undefined);
    };
    runCheck();

    const onFocusOrVisible = () => {
      if (document.visibilityState === "hidden") return;
      runCheck();
    };
    const onSynced = (event: Event) => {
      const customEvent = event as CustomEvent<{ threadId?: string }>;
      if (customEvent.detail?.threadId === threadId) {
        setOutdatedThreadId((current) =>
          current === threadId ? null : current,
        );
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    window.addEventListener(SYNCED_EVENT_NAME, onSynced);

    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
      window.removeEventListener(SYNCED_EVENT_NAME, onSynced);
    };
  }, [archived, isActive, supportsSessionImport, threadId]);

  const handleSync = async () => {
    if (isSyncing || isActive) return;
    setIsSyncing(true);
    let syncError: unknown = null;
    let result: Awaited<ReturnType<typeof syncSessionImportThread>> | null =
      null;
    try {
      result = await syncSessionImportThread({ threadId });
    } catch (error) {
      syncError = error;
    }

    if (mountedRef.current) {
      setIsSyncing(false);
    }

    if (syncError !== null || result === null) {
      const message =
        syncError instanceof Error
          ? syncError.message
          : t("syncFailedFallback");
      appToast.error(message);
      return;
    }

    if (mountedRef.current) {
      setOutdatedThreadId((current) => (current === threadId ? null : current));
    }
    window.dispatchEvent(
      new CustomEvent(SYNCED_EVENT_NAME, { detail: { threadId } }),
    );
    await invalidateThreadSyncedCaches(queryClient, threadId);

    if (result.addedTurns > 0) {
      const label =
        result.addedTurns === 1
          ? t("syncedOneNewTurn")
          : t("syncedManyNewTurns", { count: result.addedTurns });
      appToast.success(label);
    } else if (result.addedItems > 0) {
      appToast.success(t("syncedUpdates"));
    } else {
      appToast.message(t("syncAlreadyUpToDate"));
    }
  };

  if (!supportsSessionImport || archived) {
    return null;
  }

  const hasUpdates = outdatedThreadId === threadId && !isActive;

  const tooltip = hasUpdates
    ? t("syncHeaderUpdatesTooltip")
    : t("syncHeaderTooltip");

  if (hasUpdates) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isSyncing || isActive}
            data-thread-header-sync="updates"
            aria-label={tooltip}
            className="h-7 gap-1 rounded-md border border-primary/25 bg-primary/10 px-2 text-xs font-medium text-primary hover:bg-primary/15 hover:text-primary"
            onClick={() => void handleSync()}
          >
            {isSyncing ? (
              <ActivityMotion
                motion="spin"
                icon="Spinner"
                className="size-3.5 shrink-0"
                aria-hidden
              />
            ) : (
              <Icon
                name="RotateCcw"
                className="size-3.5 shrink-0"
                aria-hidden
              />
            )}
            <span>{isSyncing ? t("syncingButton") : t("syncButton")}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{tooltip}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isSyncing || isActive}
          data-thread-header-sync="idle"
          aria-label={tooltip}
          className={cn("rounded-md p-0", HEADER_ICON_BUTTON_CLASS)}
          onClick={() => void handleSync()}
        >
          {isSyncing ? (
            <ActivityMotion
              motion="spin"
              icon="Spinner"
              className={COARSE_POINTER_ICON_SIZE_CLASS}
              aria-hidden
            />
          ) : (
            <Icon
              name="RotateCcw"
              className={COARSE_POINTER_ICON_SIZE_CLASS}
              aria-hidden
            />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}
