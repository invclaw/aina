import { useId, useState, type FormEvent } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@bb/shared-ui/dropdown-menu";
import { Icon } from "@bb/shared-ui/icon";
import {
  deriveProjectNameFromPath,
  getProjectPathValidationMessage,
  normalizeProjectPathInput,
  type Host,
} from "@bb/domain";
import type { HostPlatform } from "@bb/host-daemon-contract";
import { Button } from "@bb/shared-ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bb/shared-ui/dialog";
import { Input } from "@bb/shared-ui/input";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { LazyRemotePathBrowser } from "@/components/dialogs/LazyRemotePathBrowser";
import { MachineStatusDot } from "@/components/machines/MachineStatusDot";
import { usePointerCoarse } from "@bb/shared-ui/hooks/use-pointer-coarse";
import { selectHosts } from "@/hooks/queries/host-queries";
import { projectPathDialogTargetHostId } from "./project-path-dialog-target";

export type ProjectPathDialogTarget =
  | {
      kind: "create";
    }
  | {
      kind: "update";
      projectId: string;
      projectName: string;
      currentPath: string;
      hostId: string;
      hostName: string;
    }
  | {
      kind: "add-source";
      projectId: string;
      projectName: string;
    }
  | {
      kind: "add-folder";
      projectId: string;
      projectName: string;
      sourceId: string;
      hostId: string;
      hostName: string;
    }
  | {
      kind: "change-folder";
      projectId: string;
      projectName: string;
      sourceId: string;
      folderId: string;
      currentPath: string;
      hostId: string;
      hostName: string;
    };

export type ProjectPathDialogSubmitHandler = (
  target: ProjectPathDialogTarget,
  path: string,
  hostId: string | null,
) => Promise<void> | void;

export interface ProjectPathDialogProps {
  target: ProjectPathDialogTarget | null;
  pending?: boolean;
  platform: HostPlatform | null;
  hostId: string | null;
  hostName: string | null;
  hosts?: readonly Host[];
  onOpenChange: (open: boolean) => void;
  onSubmit: ProjectPathDialogSubmitHandler;
}

const projectPathDialogI18n = createAppI18n(
  "components-dialogs-project-path-dialog",
  {
    en: {
      titleCreate: "Add project",
      titleUpdate: "Update project path",
      titleAddSource: "Add project source",
      titleAddFolder: "Add folder",
      titleChangeFolder: "Change folder",
      submitCreate: "Add project",
      submitUpdate: "Save path",
      submitAddSource: "Add source",
      submitAddFolder: "Add folder",
      submitChangeFolder: "Save folder",
      wslDesc:
        "Enter an absolute WSL path{hostSuffix} to the project folder, such as /home/me/repo or /mnt/c/...",
      winDesc:
        "Enter an absolute Windows path{hostSuffix} to the project folder, such as C:\\Users\\me\\repo.",
      defaultDesc: "Enter an absolute path{hostSuffix} to the project folder.",
      onHostSuffix: " on {host}",
      chooseFolderError: "Choose a folder.",
      chooseProjectFolderError: "Choose a project folder.",
      deriveNameError: "Could not derive a project name from that path.",
      folderTargetDesc:
        "Every thread in {project} on {host} can read and write this folder. Pick a folder outside the project's checkout.",
      browseDesc:
        "Browse to the project folder{hostSuffix}, or edit the path directly.",
      noMachineOnlineDesc:
        "No machine is online. Start one to choose a project folder.",
      machineAria: "Machine",
      selectMachine: "Select a machine",
      offline: "Offline",
      allMachinesOffline:
        "Every machine is offline. Bring one online to browse its folders.",
      projectPathAria: "Project path",
      projectNamePrefix: "Project name:",
    },
  },
);

export function ProjectPathDialog({
  target,
  pending = false,
  platform,
  hostId,
  hostName,
  hosts,
  onOpenChange,
  onSubmit,
}: ProjectPathDialogProps) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {target ? (
          <ProjectPathDialogContent
            key={target.kind === "create" ? "create" : target.projectId}
            target={target}
            pending={pending}
            platform={platform}
            hostId={hostId}
            hostName={hostName}
            hosts={hosts}
            onSubmit={onSubmit}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

interface ProjectPathDialogContentProps {
  target: ProjectPathDialogTarget;
  pending: boolean;
  platform: HostPlatform | null;
  hostId: string | null;
  hostName: string | null;
  hosts?: readonly Host[];
  onSubmit: ProjectPathDialogSubmitHandler;
}

interface PlatformCopy {
  description: string;
  placeholder: string;
}

function getDialogTitle(
  kind: ProjectPathDialogTarget["kind"],
  locale: string,
): string {
  switch (kind) {
    case "create":
      return projectPathDialogI18n.translate(locale, "titleCreate");
    case "update":
      return projectPathDialogI18n.translate(locale, "titleUpdate");
    case "add-source":
      return projectPathDialogI18n.translate(locale, "titleAddSource");
    case "add-folder":
      return projectPathDialogI18n.translate(locale, "titleAddFolder");
    case "change-folder":
      return projectPathDialogI18n.translate(locale, "titleChangeFolder");
  }
}

function getDialogSubmitLabel(
  kind: ProjectPathDialogTarget["kind"],
  locale: string,
): string {
  switch (kind) {
    case "create":
      return projectPathDialogI18n.translate(locale, "submitCreate");
    case "update":
      return projectPathDialogI18n.translate(locale, "submitUpdate");
    case "add-source":
      return projectPathDialogI18n.translate(locale, "submitAddSource");
    case "add-folder":
      return projectPathDialogI18n.translate(locale, "submitAddFolder");
    case "change-folder":
      return projectPathDialogI18n.translate(locale, "submitChangeFolder");
  }
}

function getPlatformCopy(
  platform: HostPlatform | null,
  hostName: string | null,
  locale: string,
): PlatformCopy {
  const placeholder = "/path/to/project";
  const hostSuffix = hostName
    ? projectPathDialogI18n.translate(locale, "onHostSuffix", {
        host: hostName,
      })
    : "";
  if (platform === "wsl") {
    return {
      description: projectPathDialogI18n.translate(locale, "wslDesc", {
        hostSuffix,
      }),
      placeholder,
    };
  }
  if (platform === "win32") {
    return {
      description: projectPathDialogI18n.translate(locale, "winDesc", {
        hostSuffix,
      }),
      placeholder: "C:\\path\\to\\project",
    };
  }
  return {
    description: projectPathDialogI18n.translate(locale, "defaultDesc", {
      hostSuffix,
    }),
    placeholder,
  };
}

export function ProjectPathDialogContent({
  target,
  pending,
  platform,
  hostId,
  hostName,
  hosts,
  onSubmit,
}: ProjectPathDialogContentProps) {
  const { locale, t } = projectPathDialogI18n.useTranslate();
  const inputId = useId();
  const isPointerCoarse = usePointerCoarse();
  const targetHostId = projectPathDialogTargetHostId(target) ?? hostId;
  const targetHostName =
    target.kind === "update" ||
    target.kind === "add-folder" ||
    target.kind === "change-folder"
      ? target.hostName
      : hostName;
  const targetCurrentPath =
    target.kind === "update" || target.kind === "change-folder"
      ? target.currentPath
      : null;
  const isFolderTarget =
    target.kind === "add-folder" || target.kind === "change-folder";
  const machineOptions =
    target.kind === "create" ? selectHosts(hosts, "all") : undefined;
  const firstConnectedHostId = machineOptions?.find(
    (host) => host.status === "connected",
  )?.id;
  const [selectedHostIdState, setSelectedHostId] = useState(
    targetHostId ?? firstConnectedHostId ?? null,
  );
  const selectedHostId =
    machineOptions === undefined ||
    machineOptions.some(
      (host) => host.id === selectedHostIdState && host.status === "connected",
    )
      ? selectedHostIdState
      : (firstConnectedHostId ?? null);
  const selectedHost = machineOptions?.find(
    (host) => host.id === selectedHostId,
  );
  const selectedHostName = selectedHost?.name ?? targetHostName;
  const selectedHostConnected =
    selectedHost === undefined || selectedHost.status === "connected";
  const showMachinePicker = (machineOptions?.length ?? 0) > 1;
  const noMachineAvailable =
    machineOptions !== undefined && selectedHostId === null;
  const [manualPath, setManualPath] = useState(targetCurrentPath ?? "");
  const [browserDirectory, setBrowserDirectory] = useState<string | null>(
    targetCurrentPath,
  );
  const [validationMessage, setValidationMessage] = useState<string | null>(
    null,
  );
  const copy = getPlatformCopy(platform, selectedHostName, locale);
  const placeholder = targetCurrentPath || copy.placeholder;

  const selectedPath = selectedHostId
    ? browserDirectory
    : normalizeProjectPathInput(manualPath) || null;
  const derivedProjectName = selectedPath
    ? deriveProjectNameFromPath(selectedPath)
    : "";

  const [validatedPath, setValidatedPath] = useState(selectedPath);
  if (validatedPath !== selectedPath) {
    setValidatedPath(selectedPath);
    setValidationMessage(null);
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;

    if (!selectedPath) {
      setValidationMessage(
        isFolderTarget ? t("chooseFolderError") : t("chooseProjectFolderError"),
      );
      return;
    }

    const normalizedPath = normalizeProjectPathInput(selectedPath);
    const pathValidationMessage =
      getProjectPathValidationMessage(normalizedPath);
    if (pathValidationMessage) {
      setValidationMessage(pathValidationMessage);
      return;
    }

    if (
      target.kind === "create" &&
      !deriveProjectNameFromPath(normalizedPath)
    ) {
      setValidationMessage(t("deriveNameError"));
      return;
    }

    void onSubmit(target, normalizedPath, selectedHostId);
  };

  const hostSuffix = selectedHostName
    ? t("onHostSuffix", { host: selectedHostName })
    : "";

  return (
    <>
      <DialogHeader>
        <DialogTitle>{getDialogTitle(target.kind, locale)}</DialogTitle>
        <DialogDescription>
          {isFolderTarget
            ? t("folderTargetDesc", {
                project: target.projectName,
                host: target.hostName,
              })
            : selectedHostId
              ? t("browseDesc", { hostSuffix })
              : noMachineAvailable
                ? t("noMachineOnlineDesc")
                : copy.description}
        </DialogDescription>
      </DialogHeader>
      <form className="min-w-0 space-y-4" onSubmit={handleSubmit}>
        {showMachinePicker ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild disabled={pending}>
              <Button
                type="button"
                variant="outline"
                aria-label={t("machineAria")}
                disabled={pending}
                className="w-full justify-between font-normal"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {selectedHost ? (
                    <MachineStatusDot connected={selectedHostConnected} />
                  ) : null}
                  <span className="min-w-0 truncate">
                    {selectedHost?.name ?? t("selectMachine")}
                  </span>
                </span>
                <Icon
                  name="ChevronDown"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              mobileTitle={t("machineAria")}
              className="max-h-72 w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
            >
              {machineOptions?.map((host) => {
                const connected = host.status === "connected";
                return (
                  <DropdownMenuItem
                    key={host.id}
                    disabled={!connected}
                    className="flex items-center gap-2"
                    onSelect={() => {
                      if (!connected) return;
                      setSelectedHostId(host.id);
                      setBrowserDirectory(null);
                    }}
                  >
                    <MachineStatusDot connected={connected} />
                    <span className="min-w-0 flex-1 truncate">{host.name}</span>
                    {!connected ? (
                      <span className="shrink-0 text-xs text-subtle-foreground">
                        {t("offline")}
                      </span>
                    ) : null}
                    <Icon
                      name="Check"
                      className={cn(
                        "size-4 shrink-0",
                        host.id === selectedHostId
                          ? "opacity-100"
                          : "opacity-0",
                      )}
                    />
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {selectedHostId ? (
          <LazyRemotePathBrowser
            key={selectedHostId}
            hostId={selectedHostId}
            initialPath={targetCurrentPath}
            allowCreateFolder={target.kind === "create"}
            onDirectoryChange={setBrowserDirectory}
            disabled={pending || !selectedHostConnected}
          />
        ) : noMachineAvailable ? (
          <p className="rounded-md border px-3 py-6 text-center text-sm text-muted-foreground">
            {t("allMachinesOffline")}
          </p>
        ) : (
          <Input
            id={inputId}
            aria-label={t("projectPathAria")}
            value={manualPath}
            autoFocus={!isPointerCoarse}
            disabled={pending}
            placeholder={placeholder}
            onChange={(event) => {
              setManualPath(event.target.value);
            }}
          />
        )}
        {(derivedProjectName && target.kind === "create") ||
        validationMessage ? (
          <div className="space-y-1">
            {target.kind === "create" && derivedProjectName ? (
              <p className="flex min-w-0 gap-1 text-sm text-muted-foreground">
                <span className="shrink-0">{t("projectNamePrefix")}</span>
                <span className="min-w-0 truncate font-medium text-foreground">
                  {derivedProjectName}
                </span>
              </p>
            ) : null}
            {validationMessage ? (
              <p className="text-sm text-destructive">{validationMessage}</p>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button
            type="submit"
            disabled={
              pending ||
              !selectedPath ||
              !selectedHostConnected ||
              noMachineAvailable
            }
          >
            {getDialogSubmitLabel(target.kind, locale)}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
