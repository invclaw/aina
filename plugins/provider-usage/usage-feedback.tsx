import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { providerUsageI18n } from "./i18n.js";
import type {
  UsageMachine,
  UsageProvider,
  UsageWindow,
} from "./usage-schema.js";

export const usageFeedbackMessages = {
  get loading() {
    return providerUsageI18n.t("loading");
  },
  get noSources() {
    return providerUsageI18n.t("noSources");
  },
  get loadFailed() {
    return providerUsageI18n.t("loadFailed");
  },
  get refreshFailed() {
    return providerUsageI18n.t("refreshFailed");
  },
  get unavailable() {
    return providerUsageI18n.t("unavailable");
  },
  get resetSinceUpdate() {
    return providerUsageI18n.t("resetSinceUpdate");
  },
  get noLimits() {
    return providerUsageI18n.t("noLimits");
  },
} as const;

export function currentUsageWindows(
  windows: readonly UsageWindow[],
): UsageWindow[] {
  const now = Date.now();
  return windows.filter(
    (window) =>
      window.resetsAt === null || !(Date.parse(window.resetsAt) <= now),
  );
}

export function emptyWindowsMessage(reported: readonly UsageWindow[]): string {
  return reported.length === 0
    ? providerUsageI18n.t("noLimits")
    : providerUsageI18n.t("resetSinceUpdate");
}

export function refreshErrorNotice(
  refreshError: string,
  showsWindows: boolean,
): string {
  return showsWindows
    ? providerUsageI18n.t("refreshErrorShowingLast", { error: refreshError })
    : refreshError;
}

export function hasReportedUsage(providers: readonly UsageProvider[]): boolean {
  return providers.some((provider) => provider.usage !== null);
}

export function emptyUsageMessage(machine: UsageMachine): string {
  return machine.id.startsWith("source:")
    ? providerUsageI18n.t("noAccountsReport")
    : providerUsageI18n.t("noProvidersReport");
}

export function offlineUsageMessage(
  machine: UsageMachine,
  hasUsage: boolean,
): string {
  return hasUsage
    ? providerUsageI18n.t("offlineShowingLast", {
        machine: machine.displayName,
      })
    : providerUsageI18n.t("offlineWillRefresh", {
        machine: machine.displayName,
      });
}

export function UsageFeedback({
  message,
  loading = false,
  className,
}: {
  message: string;
  loading?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex min-w-0 items-start text-xs text-muted-foreground",
        !loading && "gap-2 rounded-md bg-muted/60 px-2.5 py-2",
        className,
      )}
    >
      {loading ? null : (
        <Icon
          name="Info"
          aria-hidden="true"
          className="mt-0.5 size-3.5 shrink-0"
        />
      )}
      <span className="min-w-0 flex-1">{message}</span>
    </div>
  );
}
