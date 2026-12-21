import { useRef } from "react";
import type { Thread } from "@bb/domain";
import { Button } from "@bb/shared-ui/button";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { useFormatChildThreadCount } from "@/lib/child-thread-copy";

const CHILD_THREADS_PLACEHOLDER = "{childThreads}";

const threadArchiveDialogI18n = createAppI18n("thread-archive-dialog", {
  en: {
    archiveOneTitle: "Archive thread?",
    archiveManyTitle: "Archive {count} threads?",
    stopsRunningWork: "This will stop current work. ",
    childThreadsSingle:
      "Its {childThreads} will be archived too. Archived threads stay available and can be unarchived.",
    childThreadsMany:
      "Their {childThreads} will be archived too. Archived threads stay available and can be unarchived.",
    cancel: "Cancel",
    archive: "Archive",
  },
});

export interface ThreadArchiveDialogTarget {
  threads: readonly Thread[];
  childThreadCount: number;
  stopsRunningWork: boolean;
}

export interface ThreadArchiveDialogProps<
  Target extends ThreadArchiveDialogTarget,
> {
  target: Target | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onArchive: (target: Target) => void;
}

export function ThreadArchiveDialog<Target extends ThreadArchiveDialogTarget>({
  target,
  pending,
  onOpenChange,
  onArchive,
}: ThreadArchiveDialogProps<Target>) {
  const contentRef = useRef<HTMLDivElement>(null);

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent
        ref={contentRef}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current
            ?.querySelector<HTMLButtonElement>('button[type="submit"]')
            ?.focus();
        }}
      >
        {target ? (
          <ThreadArchiveDialogContent
            target={target}
            pending={pending}
            onOpenChange={onOpenChange}
            onArchive={onArchive}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface ThreadArchiveDialogContentProps<
  Target extends ThreadArchiveDialogTarget,
> {
  target: Target;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onArchive: (target: Target) => void;
}

export function ThreadArchiveDialogContent<
  Target extends ThreadArchiveDialogTarget,
>({
  target,
  pending,
  onOpenChange,
  onArchive,
}: ThreadArchiveDialogContentProps<Target>) {
  const { t } = threadArchiveDialogI18n.useTranslate();
  const formatChildCount = useFormatChildThreadCount();
  const { childThreadCount, threads, stopsRunningWork } = target;
  const single = threads.length === 1;

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending) {
          onArchive(target);
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {single
            ? t("archiveOneTitle")
            : t("archiveManyTitle", { count: threads.length })}
        </DialogTitle>
        <DialogDescription>
          {stopsRunningWork ? t("stopsRunningWork") : null}
          {(() => {
            const template = t(
              single ? "childThreadsSingle" : "childThreadsMany",
            );
            const [before, after = ""] = template.split(
              CHILD_THREADS_PLACEHOLDER,
            );
            return (
              <>
                {before}
                <span className="font-semibold">
                  {formatChildCount(childThreadCount)}
                </span>
                {after}
              </>
            );
          })()}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => onOpenChange(false)}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {t("archive")}
        </Button>
      </DialogFooter>
    </form>
  );
}
