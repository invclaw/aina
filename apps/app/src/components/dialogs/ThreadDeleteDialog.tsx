import type { Thread } from "@bb/domain";
import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "@bb/shared-ui/confirm-delete-dialog";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { useFormatChildThreadCount } from "@/lib/child-thread-copy";

const CHILD_THREADS_PLACEHOLDER = "{childThreads}";

const threadDeleteDialogI18n = createAppI18n("thread-delete-dialog", {
  en: {
    deleteOneTitle: "Delete thread?",
    deleteManyTitle: "Delete {count} threads?",
    deleteOneConfirm: "Delete thread",
    deleteManyConfirm: "Delete {count} threads",
    childThreadsSingle: "Its {childThreads} will be deleted too. ",
    childThreadsMany: "Their {childThreads} will be deleted too. ",
    cannotUndo: "This action cannot be undone.",
  },
});

export interface ThreadDeleteDialogTarget {
  threads: readonly Thread[];
  childThreadCount?: number;
}

export interface ThreadDeleteDialogProps<
  Target extends ThreadDeleteDialogTarget,
> {
  target: Target | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (target: Target) => void;
}

export function ThreadDeleteDialog<Target extends ThreadDeleteDialogTarget>({
  target,
  pending,
  onOpenChange,
  onDelete,
}: ThreadDeleteDialogProps<Target>) {
  return (
    <ConfirmDeleteDialog open={target !== null} onOpenChange={onOpenChange}>
      {target ? (
        <ThreadDeleteDialogContent
          target={target}
          pending={pending}
          onOpenChange={onOpenChange}
          onDelete={onDelete}
        />
      ) : null}
    </ConfirmDeleteDialog>
  );
}

interface ThreadDeleteDialogContentProps<
  Target extends ThreadDeleteDialogTarget,
> {
  target: Target;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (target: Target) => void;
}

export function ThreadDeleteDialogContent<
  Target extends ThreadDeleteDialogTarget,
>({
  target,
  pending,
  onOpenChange,
  onDelete,
}: ThreadDeleteDialogContentProps<Target>) {
  const { t } = threadDeleteDialogI18n.useTranslate();
  const formatChildCount = useFormatChildThreadCount();
  const single = target.threads.length === 1;
  const count = target.threads.length;

  return (
    <ConfirmDeleteDialogContent
      title={single ? t("deleteOneTitle") : t("deleteManyTitle", { count })}
      description={
        <>
          {target.childThreadCount
            ? (() => {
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
                      {formatChildCount(target.childThreadCount)}
                    </span>
                    {after}
                  </>
                );
              })()
            : null}
          {t("cannotUndo")}
        </>
      }
      confirmLabel={
        single ? t("deleteOneConfirm") : t("deleteManyConfirm", { count })
      }
      pending={pending}
      onConfirm={() => onDelete(target)}
      onCancel={() => onOpenChange(false)}
    />
  );
}
