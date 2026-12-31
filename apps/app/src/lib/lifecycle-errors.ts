import { lifecycleI18n } from "@/lib/i18n/lifecycle";
import { assertNever } from "@bb/core-ui";
import { BbHttpError } from "@bb/sdk/browser";
import {
  lifecycleApiErrorSchema,
  type LifecycleApiError,
} from "@bb/server-contract";
import { HttpError } from "./api";

type LifecycleErrorSeverity = "info" | "warning" | "error";
export type LifecycleErrorOperation =
  | "archive_thread"
  | "create_thread"
  | "edit_message"
  | "load_diff"
  | "load_git_status"
  | "load_thread_storage"
  | "open_terminal"
  | "queue_message"
  | "reorder_queued_message"
  | "resolve_interaction"
  | "send_message"
  | "send_queued_message"
  | "set_queued_message_group_boundary"
  | "stop_thread"
  | "update_queued_message"
  | "update_merge_base";

export interface LifecycleErrorDescription {
  body: string;
  severity: LifecycleErrorSeverity;
  title: string;
}

interface DescribeLifecycleErrorOptions {
  error: unknown;
  operation?: LifecycleErrorOperation | undefined;
}

interface LifecycleDescriptionArgs {
  body: string;
  operation?: LifecycleErrorOperation | undefined;
  severity: LifecycleErrorSeverity;
  title: string;
}

interface LifecycleDescriptionWithoutSeverityArgs {
  body: string;
  operation?: LifecycleErrorOperation | undefined;
  title: string;
}

interface EnvironmentNotReadyDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "environment_not_ready" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface ThreadEnvironmentUnavailableDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "thread_environment_unavailable" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface ThreadNotWritableDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "thread_not_writable" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface HostUnavailableDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "host_unavailable" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface ProjectUnavailableDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "project_unavailable" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface ParentThreadInvalidDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "parent_thread_invalid" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface DispatchRejectedDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "dispatch_rejected" }>;
  operation?: LifecycleErrorOperation | undefined;
}

interface DispatchHookFailedDescriptionArgs {
  error: Extract<LifecycleApiError, { code: "dispatch_hook_failed" }>;
  operation?: LifecycleErrorOperation | undefined;
}

function operationTitle(operation: LifecycleErrorOperation): string {
  switch (operation) {
    case "archive_thread":
      return lifecycleI18n.t("archive");
    case "create_thread":
      return lifecycleI18n.t("create");
    case "edit_message":
      return lifecycleI18n.t("edit");
    case "load_diff":
      return lifecycleI18n.t("diff");
    case "load_git_status":
      return lifecycleI18n.t("status");
    case "load_thread_storage":
      return lifecycleI18n.t("storage");
    case "open_terminal":
      return lifecycleI18n.t("terminal");
    case "queue_message":
      return lifecycleI18n.t("queue");
    case "reorder_queued_message":
      return lifecycleI18n.t("reorder");
    case "resolve_interaction":
      return lifecycleI18n.t("response");
    case "send_message":
      return lifecycleI18n.t("send");
    case "send_queued_message":
      return lifecycleI18n.t("sendQueued");
    case "set_queued_message_group_boundary":
      return lifecycleI18n.t("group");
    case "stop_thread":
      return lifecycleI18n.t("stop");
    case "update_queued_message":
      return lifecycleI18n.t("update");
    case "update_merge_base":
      return lifecycleI18n.t("mergeBase");
    default:
      return assertNever(operation);
  }
}

function lifecycleDescription({
  body,
  operation,
  severity,
  title,
}: LifecycleDescriptionArgs): LifecycleErrorDescription {
  return {
    title: operation ? operationTitle(operation) : title,
    body,
    severity,
  };
}

function info({
  body,
  operation,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({ title, body, operation, severity: "info" });
}

function warning({
  body,
  operation,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({ title, body, operation, severity: "warning" });
}

function errorDescription({
  body,
  operation,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({ title, body, operation, severity: "error" });
}

function describeEnvironmentNotReady({
  error,
  operation,
}: EnvironmentNotReadyDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.environmentStatus) {
    case "creating":
    case "provisioning":
      return info({
        operation,
        title: lifecycleI18n.t("starting"),
        body: lifecycleI18n.t("stillStarting"),
      });
    case "ready":
      return warning({
        operation,
        title: lifecycleI18n.t("unavailable"),
        body: lifecycleI18n.t("unavailableBody"),
      });
    case "error":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("setup"),
        body: lifecycleI18n.t("setupBody"),
      });
    case "destroyed":
      return warning({
        operation,
        title: lifecycleI18n.t("unavailable"),
        body: lifecycleI18n.t("gone"),
      });
    default:
      return assertNever(details.environmentStatus);
  }
}

function describeThreadEnvironmentUnavailable({
  error,
  operation,
}: ThreadEnvironmentUnavailableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "never_attached":
      return info({
        operation,
        title: lifecycleI18n.t("unavailable"),
        body: lifecycleI18n.t("notReady"),
      });
    case "destroyed":
      return warning({
        operation,
        title: lifecycleI18n.t("unavailable"),
        body: lifecycleI18n.t("gone"),
      });
    case "provisioning":
      return info({
        operation,
        title: lifecycleI18n.t("starting"),
        body: lifecycleI18n.t("stillStarting"),
      });
    case "errored":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("setup"),
        body: lifecycleI18n.t("setupBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeThreadNotWritable({
  error,
  operation,
}: ThreadNotWritableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "archived":
      return info({
        operation,
        title: lifecycleI18n.t("archived"),
        body: lifecycleI18n.t("unarchive"),
      });
    case "stopping":
      return warning({
        operation,
        title: lifecycleI18n.t("stopping"),
        body: lifecycleI18n.t("stoppingBody"),
      });
    case "deleted":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("deleted"),
        body: lifecycleI18n.t("deletedBody"),
      });
    case "not_started":
      return info({
        operation,
        title: lifecycleI18n.t("threadStarting"),
        body: lifecycleI18n.t("threadStartingBody"),
      });
    case "not_active":
      return warning({
        operation,
        title: lifecycleI18n.t("idle"),
        body: lifecycleI18n.t("idleBody"),
      });
    case "errored":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("failed"),
        body: lifecycleI18n.t("failedBody"),
      });
    case "already_active":
      return warning({
        operation,
        title: lifecycleI18n.t("running"),
        body: lifecycleI18n.t("runningBody"),
      });
    case "still_starting":
      return info({
        operation,
        title: lifecycleI18n.t("threadStarting"),
        body: lifecycleI18n.t("threadStartingBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeHostUnavailable({
  error,
  operation,
}: HostUnavailableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "suspended":
      return warning({
        operation,
        title: lifecycleI18n.t("paused"),
        body: lifecycleI18n.t("pausedBody"),
      });
    case "disconnected":
      return warning({
        operation,
        title: lifecycleI18n.t("offline"),
        body: lifecycleI18n.t("offlineBody"),
      });
    case "destroyed":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("removed"),
        body: lifecycleI18n.t("removedBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeProjectUnavailable({
  error,
  operation,
}: ProjectUnavailableDescriptionArgs): LifecycleErrorDescription {
  switch (error.details.reason) {
    case "pending_deletion":
      return info({
        operation,
        title: lifecycleI18n.t("deletingProject"),
        body: lifecycleI18n.t("deletingBody"),
      });
    case "deleted":
      return errorDescription({
        operation,
        title: lifecycleI18n.t("deletedProject"),
        body: lifecycleI18n.t("deletedProjectBody"),
      });
    default:
      return assertNever(error.details.reason);
  }
}

function describeParentThreadInvalid({
  error,
  operation,
}: ParentThreadInvalidDescriptionArgs): LifecycleErrorDescription {
  const isSenderThread = error.details.subject === "sender";
  const title = isSenderThread
    ? lifecycleI18n.t("sender")
    : lifecycleI18n.t("parent");

  switch (error.details.reason) {
    case "not_found":
      return errorDescription({
        operation,
        title,
        body: isSenderThread
          ? lifecycleI18n.t("senderGone")
          : lifecycleI18n.t("parentGone"),
      });
    case "archived":
      return warning({
        operation,
        title,
        body: isSenderThread
          ? lifecycleI18n.t("senderArchived")
          : lifecycleI18n.t("parentArchived"),
      });
    case "deleted":
      return errorDescription({
        operation,
        title,
        body: isSenderThread
          ? lifecycleI18n.t("senderDeleted")
          : lifecycleI18n.t("parentDeleted"),
      });
    case "self":
      return errorDescription({
        operation,
        title,
        body: lifecycleI18n.t("self"),
      });
    case "cycle":
      return errorDescription({
        operation,
        title,
        body: lifecycleI18n.t("descendant"),
      });
    case "too_deep":
      return errorDescription({
        operation,
        title,
        body: lifecycleI18n.t("depth"),
      });
    default:
      return assertNever(error.details.reason);
  }
}

function describeDispatchRejected({
  error,
  operation,
}: DispatchRejectedDescriptionArgs): LifecycleErrorDescription {
  return warning({
    operation,
    title: lifecycleI18n.t("blocked"),
    body: lifecycleI18n.t("blockedBody", {
      plugin: error.details.pluginId,
      reason: error.message,
    }),
  });
}

function describeDispatchHookFailed({
  error,
  operation,
}: DispatchHookFailedDescriptionArgs): LifecycleErrorDescription {
  const reason = error.message.trim();
  const sentence = reason.endsWith(".") ? reason : `${reason}.`;
  return errorDescription({
    operation,
    title: lifecycleI18n.t("hook"),
    body: lifecycleI18n.t("hookBody", { reason: sentence }),
  });
}

function parseLifecycleError(error: unknown): LifecycleApiError | null {
  if (!(error instanceof HttpError) && !(error instanceof BbHttpError)) {
    return null;
  }

  const result = lifecycleApiErrorSchema.safeParse(error.body);
  return result.success ? result.data : null;
}

export function isHostDisconnectedError(error: unknown): boolean {
  const lifecycleError = parseLifecycleError(error);
  return (
    lifecycleError?.code === "host_unavailable" &&
    lifecycleError.details.reason === "disconnected"
  );
}

export function formatLifecycleErrorDescription(
  description: LifecycleErrorDescription,
): string {
  return lifecycleI18n.t("description", {
    title: description.title,
    body: description.body,
  });
}

export function describeLifecycleError({
  error,
  operation,
}: DescribeLifecycleErrorOptions): LifecycleErrorDescription | null {
  const lifecycleError = parseLifecycleError(error);
  if (!lifecycleError) {
    return null;
  }

  switch (lifecycleError.code) {
    case "environment_not_ready":
      return describeEnvironmentNotReady({
        error: lifecycleError,
        operation,
      });
    case "thread_environment_unavailable":
      return describeThreadEnvironmentUnavailable({
        error: lifecycleError,
        operation,
      });
    case "thread_not_writable":
      return describeThreadNotWritable({ error: lifecycleError, operation });
    case "host_unavailable":
      return describeHostUnavailable({ error: lifecycleError, operation });
    case "project_unavailable":
      return describeProjectUnavailable({
        error: lifecycleError,
        operation,
      });
    case "parent_thread_invalid":
      return describeParentThreadInvalid({
        error: lifecycleError,
        operation,
      });
    case "dispatch_rejected":
      return describeDispatchRejected({ error: lifecycleError, operation });
    case "dispatch_hook_failed":
      return describeDispatchHookFailed({ error: lifecycleError, operation });
    default:
      return assertNever(lifecycleError);
  }
}
