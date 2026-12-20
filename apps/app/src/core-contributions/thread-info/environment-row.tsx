import type { ExperimentalThreadInfoProps } from "@get-bb/plugin-sdk";
import {
  experimental_DetailRow as DetailRow,
  experimental_machineIconName,
  experimental_ProviderIcon as ProviderIcon,
  experimental_useEnvironment as useEnvironment,
  experimental_useSidebarThreadActions as useSidebarThreadActions,
  experimental_useThread as useThread,
  useEnvironmentProviders,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import { createSharedTranslator } from "@bb/shared-ui/lib/document-locale";

const DETAIL_ROW_ICON_CLASS =
  "size-(--bb-detail-row-icon-size) min-h-0 min-w-0 shrink-0 text-subtle-foreground";

const environmentRowI18n = createSharedTranslator(
  "core-contributions-environment-row",
  {
    en: {
      environment: "Environment",
      newThreadInEnv: "New thread in environment",
      machine: "Machine",
      unavailable: "unavailable",
      connected: "connected",
      offline: "offline",
      offlineParens: "(offline)",
      projectCheckoutName: "Project checkout",
      gitWorktreeName: "Worktree",
      personalWorkspaceName: "Personal folder",
      provisioning: "Provisioning",
      envUnavailable: "Environment unavailable",
    },
  },
);

function localizeEnvironmentRowLabel(
  label: string,
  t: ReturnType<typeof environmentRowI18n.useTranslate>["t"],
): string {
  if (label === "Project checkout") return t("projectCheckoutName");
  if (label === "Worktree") return t("gitWorktreeName");
  if (label === "Personal folder") return t("personalWorkspaceName");
  if (label === "Provisioning") return t("provisioning");
  if (label === "Environment unavailable") return t("envUnavailable");
  return label;
}

export default function EnvironmentRow({
  threadId,
  environment: threadEnvironment,
}: ExperimentalThreadInfoProps) {
  const { t } = environmentRowI18n.useTranslate();
  const { environment } = useEnvironment(threadEnvironment?.id ?? "");
  const { thread } = useThread(threadId);
  const environmentProviders = useEnvironmentProviders();
  const { openNewThread } = useSidebarThreadActions();
  if (environment === null || thread === null) return null;
  const provider =
    environment.environmentProviderId === null
      ? null
      : (environmentProviders.providers.find(
          (candidate) => candidate.id === environment.environmentProviderId,
        ) ?? null);
  const showCreateThreadButton =
    environment.hostLifecycle === "active" &&
    environment.status === "ready" &&
    environment.path !== null;
  const machine = environment.host?.named === true ? environment.host : null;
  const displayLabel = localizeEnvironmentRowLabel(environment.label, t);
  return (
    <>
      <DetailRow
        label={
          provider !== null ? (
            <span className="flex items-center gap-1.5">
              <ProviderIcon
                providerKind="environment"
                provider={provider}
                fallback="Zap"
                className={DETAIL_ROW_ICON_CLASS}
              />
              <span className="min-w-0 truncate">{t("environment")}</span>
            </span>
          ) : (
            t("environment")
          )
        }
        icon={
          provider !== null
            ? undefined
            : (environment.host?.icon ??
              experimental_machineIconName({ kind: null, os: null }))
        }
      >
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate" title={displayLabel}>
            {displayLabel}
          </span>
          {showCreateThreadButton ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={t("newThreadInEnv")}
                  onClick={() => {
                    openNewThread({
                      projectId: thread.projectId,
                      environmentId: environment.id,
                      experimental_placement: {
                        sectionId: thread.sectionId,
                        pinned: thread.pinnedAt !== null,
                      },
                      focusPrompt: true,
                    });
                  }}
                  className="inline-flex shrink-0 items-center justify-center rounded-md p-0.5 text-subtle-foreground transition-colors hover:bg-state-hover hover:text-foreground"
                >
                  <Icon
                    name="MessageSquarePlus"
                    className="size-3 shrink-0 max-md:pointer-coarse:size-4"
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t("newThreadInEnv")}</TooltipContent>
            </Tooltip>
          ) : null}
        </span>
      </DetailRow>
      {machine !== null ? (
        <DetailRow
          label={
            <span className="flex items-center gap-1.5">
              {machine.machineProvider === null ? (
                <Icon
                  name={machine.icon}
                  className={cn("size-3.5 shrink-0", DETAIL_ROW_ICON_CLASS)}
                  aria-hidden
                />
              ) : (
                <ProviderIcon
                  providerKind="machine"
                  provider={machine.machineProvider}
                  fallback="Zap"
                  className={cn("size-3.5 shrink-0", DETAIL_ROW_ICON_CLASS)}
                />
              )}
              <span className="min-w-0 truncate">{t("machine")}</span>
            </span>
          }
        >
          <span
            className="flex min-w-0 items-center gap-1"
            title={`${machine.name} (${
              environment.hostLifecycle !== "active"
                ? t("unavailable")
                : machine.connected
                  ? t("connected")
                  : t("offline")
            })`}
          >
            <span className="min-w-0 truncate">{machine.name}</span>
            {machine.connected ||
            environment.hostLifecycle !== "active" ? null : (
              <span className="shrink-0 text-muted-foreground">
                {t("offlineParens")}
              </span>
            )}
          </span>
        </DetailRow>
      ) : null}
    </>
  );
}
