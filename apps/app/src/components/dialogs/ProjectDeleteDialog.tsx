import {
  ConfirmDeleteDialog,
  ConfirmDeleteDialogContent,
} from "@bb/shared-ui/confirm-delete-dialog";
import { createAppI18n } from "@/lib/i18n/create-namespace";

export interface ProjectDeleteDialogTarget {
  id: string;
  name: string;
}

export interface ProjectDeleteDialogProps {
  target: ProjectDeleteDialogTarget | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: (projectId: string) => void;
}

const projectDeleteI18n = createAppI18n(
  "components-dialogs-project-delete-dialog",
  {
    en: {
      title: "Remove project?",
      description:
        'Remove "{name}" and all of its threads? This cannot be undone.',
      confirm: "Remove project",
    },
  },
);

export function ProjectDeleteDialog({
  target,
  pending,
  onOpenChange,
  onDelete,
}: ProjectDeleteDialogProps) {
  return (
    <ConfirmDeleteDialog open={target !== null} onOpenChange={onOpenChange}>
      {target ? (
        <ProjectDeleteDialogContent
          target={target}
          pending={pending}
          onDelete={onDelete}
        />
      ) : null}
    </ConfirmDeleteDialog>
  );
}

interface ProjectDeleteDialogContentProps {
  target: ProjectDeleteDialogTarget;
  pending: boolean;
  onDelete: (projectId: string) => void;
}

export function ProjectDeleteDialogContent({
  target,
  pending,
  onDelete,
}: ProjectDeleteDialogContentProps) {
  const { t } = projectDeleteI18n.useTranslate();
  return (
    <ConfirmDeleteDialogContent
      title={t("title")}
      description={t("description", { name: target.name })}
      confirmLabel={t("confirm")}
      pending={pending}
      onConfirm={() => onDelete(target.id)}
    />
  );
}
