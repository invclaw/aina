import { machineActionsI18n } from "@/lib/i18n/machine-actions";
import { useState } from "react";
import type { Host, LastServerMove } from "@bb/domain";
import { Button } from "@bb/shared-ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { ConfirmDeleteDialog } from "@bb/shared-ui/confirm-delete-dialog";
import { appToast } from "@/components/ui/app-toast";
import {
  SettingsRow,
  SettingsRowList,
  SettingsSection,
} from "@bb/shared-ui/settings-section";
import { useDeleteOldServerCopy } from "@/hooks/mutations/server-move-mutations";
import { getMutationErrorMessage } from "@/lib/mutation-errors";

export function hasOldServerCopy(
  host: Host,
  lastMove: LastServerMove | null,
): lastMove is LastServerMove {
  return (
    lastMove !== null &&
    lastMove.fromHostId === host.id &&
    lastMove.oldCopyDeletedAt === null
  );
}

export function oldServerCopyDescription(
  host: Host,
  lastMove: LastServerMove,
  translateMachineActions = machineActionsI18n.t,
): string {
  return translateMachineActions(
    host.status === "connected" ? "oldCopy" : "oldCopyOffline",
    { source: host.name, target: lastMove.toHostName },
  );
}

export function OldServerCopySection({
  host,
  lastMove,
}: {
  host: Host;
  lastMove: LastServerMove;
}) {
  const { t: translateMachineActions } = machineActionsI18n.useTranslate();

  const deleteOldCopy = useDeleteOldServerCopy();
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <OldServerCopySectionView
        host={host}
        lastMove={lastMove}
        onDelete={() => {
          deleteOldCopy.reset();
          setConfirmOpen(true);
        }}
      />
      <ConfirmDeleteDialog
        modal={false}
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open && !deleteOldCopy.isPending) {
            deleteOldCopy.reset();
            setConfirmOpen(false);
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>Delete the old server copy?</DialogTitle>
          <DialogDescription>
            This permanently deletes the database, settings and plugin data{" "}
            {host.name} kept when the server moved to {lastMove.toHostName}. The
            server on {lastMove.toHostName} is not affected.
          </DialogDescription>
        </DialogHeader>
        {deleteOldCopy.isError ? (
          <p className="text-sm text-destructive-text" role="alert">
            {getMutationErrorMessage({
              error: deleteOldCopy.error,
              fallbackMessage: translateMachineActions("delete", {
                host: host.name,
              }),
            })}
          </p>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="destructive"
            disabled={deleteOldCopy.isPending}
            onClick={() =>
              deleteOldCopy.mutate(host.id, {
                onSuccess: (result) => {
                  setConfirmOpen(false);
                  appToast.success(
                    result.deleted
                      ? `Deleted the old server copy on ${host.name}`
                      : `No old server copy was left on ${host.name}`,
                  );
                },
              })
            }
          >
            {deleteOldCopy.isPending ? "Deleting…" : "Delete old copy"}
          </Button>
        </DialogFooter>
      </ConfirmDeleteDialog>
    </>
  );
}

export function OldServerCopySectionView({
  host,
  lastMove,
  onDelete,
}: {
  host: Host;
  lastMove: LastServerMove;
  onDelete: () => void;
}) {
  const { t: translateMachineActions } = machineActionsI18n.useTranslate();

  return (
    <SettingsSection
      title="Old server copy"
      description={oldServerCopyDescription(
        host,
        lastMove,
        translateMachineActions,
      )}
    >
      <SettingsRowList>
        <SettingsRow>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={host.status !== "connected"}
            onClick={onDelete}
          >
            Delete old copy
          </Button>
        </SettingsRow>
      </SettingsRowList>
    </SettingsSection>
  );
}
