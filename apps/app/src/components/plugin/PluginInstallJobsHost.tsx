import { panelActionsI18n } from "@/lib/i18n/panel-actions";
import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  PluginInstallJob,
  PluginInstallJobState,
} from "@bb/server-contract";
import { appToast } from "@/components/ui/app-toast";
import { usePluginNotificationAction } from "@/components/plugin/PluginNotificationDescription";
import {
  applyInstalledPlugin,
  invalidatePluginCatalogSearch,
  invalidatePluginList,
} from "@/hooks/cache-owners/plugin-cache-owner";
import {
  isActivePluginInstallJob,
  useCancelPluginInstallJob,
  type ActivePluginInstallJob,
} from "@/hooks/queries/plugin-install-job-queries";

function toastId(job: PluginInstallJob): string {
  return `plugin-install:${job.id}`;
}

function progressTitle(job: ActivePluginInstallJob): string {
  switch (job.state) {
    case "queued":
      return panelActionsI18n.t("queued");
    case "running":
      return panelActionsI18n.t("installing");
    case "cancelling":
      return panelActionsI18n.t("cancelling");
  }
}

export function reportPluginInstallJobs({
  jobs,
  seenStates,
  queryClient,
  cancelJob,
  action,
}: {
  jobs: readonly PluginInstallJob[];
  seenStates: Map<string, PluginInstallJobState>;
  queryClient: QueryClient;
  cancelJob: (jobId: string) => void;
  action: ReturnType<typeof usePluginNotificationAction>;
}): void {
  for (const job of jobs) {
    const previous = seenStates.get(job.id);
    seenStates.set(job.id, job.state);
    if (previous === job.state) continue;
    const id = toastId(job);
    if (isActivePluginInstallJob(job)) {
      appToast.loading(progressTitle(job), {
        id,
        description: job.displayName,
        ...(job.state === "cancelling"
          ? {}
          : {
              action: {
                label: panelActionsI18n.t("cancel"),
                onClick: (event) => {
                  event.preventDefault();
                  cancelJob(job.id);
                },
              },
            }),
      });
      continue;
    }
    if (previous === undefined) continue;
    if (job.state === "succeeded") {
      applyInstalledPlugin({ queryClient, plugin: job.plugin });
      void invalidatePluginList({ queryClient });
      invalidatePluginCatalogSearch({ queryClient });
      const name = job.plugin.name ?? job.plugin.id;
      if (job.plugin.sourceNotice === null) {
        appToast.success("Plugin installed", {
          id,
          description: name,
          action: action(job.plugin.id, "app"),
        });
      } else {
        appToast.warning(`${name} installed`, {
          id,
          description: job.plugin.sourceNotice,
          action: action(job.plugin.id, "app"),
        });
      }
    } else if (job.state === "failed") {
      appToast.error("Plugin installation failed", {
        id,
        description: `${job.displayName} — ${job.error}`,
        ...(job.target.kind === "catalog"
          ? { action: action(job.target.entryId, "catalog") }
          : {}),
      });
    } else {
      appToast.message("Plugin install cancelled", {
        id,
        description: job.displayName,
      });
    }
  }
}

export function PluginInstallJobsHost({
  jobs,
}: {
  jobs: readonly PluginInstallJob[];
}) {
  const action = usePluginNotificationAction();
  const queryClient = useQueryClient();
  const { mutate: cancelJob } = useCancelPluginInstallJob();
  const { t } = panelActionsI18n.useTranslate();
  const lastTranslator = useRef(t);
  const seenStates = useRef(new Map<string, PluginInstallJobState>());

  useEffect(() => {
    if (lastTranslator.current !== t) {
      lastTranslator.current = t;
      for (const job of jobs) {
        if (isActivePluginInstallJob(job)) seenStates.current.delete(job.id);
      }
    }
    reportPluginInstallJobs({
      jobs,
      seenStates: seenStates.current,
      queryClient,
      cancelJob,
      action,
    });
  }, [t, cancelJob, jobs, queryClient, action]);

  return null;
}
