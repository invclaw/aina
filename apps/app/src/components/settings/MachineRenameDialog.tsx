import { useState, type FormEvent, type RefObject } from "react";
import type { Host } from "@bb/domain";
import { Button } from "@bb/shared-ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { Input } from "@bb/shared-ui/input";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { RenameDialog } from "@bb/shared-ui/rename-dialog";

const HOST_NAME_MAX_LENGTH = 100;

const machineRenameI18n = createAppI18n(
  "components-settings-machine-rename-dialog",
  {
    en: {
      title: "Rename machine",
      description: "Choose a new name for {name}.",
      machineNameAria: "Machine name",
      submit: "Rename machine",
    },
  },
);

interface MachineRenameDialogProps {
  target: Host | null;
  pending: boolean;
  errorMessage: string | null;
  onOpenChange: (open: boolean) => void;
  onRename: (host: Host, name: string) => void;
}

export function MachineRenameDialog({
  target,
  pending,
  errorMessage,
  onOpenChange,
  onRename,
}: MachineRenameDialogProps) {
  return (
    <RenameDialog open={target !== null} onOpenChange={onOpenChange}>
      {(inputRef) =>
        target ? (
          <MachineRenameDialogContent
            key={target.id}
            target={target}
            pending={pending}
            errorMessage={errorMessage}
            onRename={onRename}
            inputRef={inputRef}
          />
        ) : null
      }
    </RenameDialog>
  );
}

function MachineRenameDialogContent({
  target,
  pending,
  errorMessage,
  onRename,
  inputRef,
}: {
  target: Host;
  pending: boolean;
  errorMessage: string | null;
  onRename: (host: Host, name: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const { t } = machineRenameI18n.useTranslate();
  const [nextName, setNextName] = useState(target.name);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const trimmed = nextName.trim();
    if (trimmed.length === 0) return;
    onRename(target, trimmed);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("title")}</DialogTitle>
        <DialogDescription>
          {t("description", { name: target.name })}
        </DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div className="space-y-2">
          <Input
            ref={inputRef}
            aria-label={t("machineNameAria")}
            value={nextName}
            maxLength={HOST_NAME_MAX_LENGTH}
            autoCorrect="off"
            spellCheck={false}
            disabled={pending}
            onChange={(event) => setNextName(event.target.value)}
          />
          {errorMessage !== null ? (
            <p className="text-sm text-destructive">{errorMessage}</p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            type="submit"
            disabled={pending || nextName.trim().length === 0}
          >
            {t("submit")}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
