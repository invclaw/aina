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

interface LifecycleTranslation {
  operation?: LifecycleErrorOperation | undefined;
  t: typeof lifecycleI18n.t;
}

interface LifecycleDescriptionArgs extends LifecycleTranslation {
  body: string;
  severity: LifecycleErrorSeverity;
  title: string;
}

interface LifecycleDescriptionWithoutSeverityArgs extends LifecycleTranslation {
  body: string;
  title: string;
}

interface EnvironmentNotReadyDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "environment_not_ready" }>;
}

interface ThreadEnvironmentUnavailableDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "thread_environment_unavailable" }>;
}

interface ThreadNotWritableDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "thread_not_writable" }>;
}

interface HostUnavailableDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "host_unavailable" }>;
}

interface ProjectUnavailableDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "project_unavailable" }>;
}

interface ParentThreadInvalidDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "parent_thread_invalid" }>;
}

interface DispatchRejectedDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "dispatch_rejected" }>;
}

interface DispatchHookFailedDescriptionArgs extends LifecycleTranslation {
  error: Extract<LifecycleApiError, { code: "dispatch_hook_failed" }>;
}

function operationTitle(
  operation: LifecycleErrorOperation,
  t: typeof lifecycleI18n.t,
): string {
  switch (operation) {
    case "archive_thread":
      return t("archive");
    case "create_thread":
      return t("create");
    case "edit_message":
      return t("edit");
    case "load_diff":
      return t("diff");
    case "load_git_status":
      return t("status");
    case "load_thread_storage":
      return t("storage");
    case "open_terminal":
      return t("terminal");
    case "queue_message":
      return t("queue");
    case "reorder_queued_message":
      return t("reorder");
    case "resolve_interaction":
      return t("response");
    case "send_message":
      return t("send");
    case "send_queued_message":
      return t("sendQueued");
    case "set_queued_message_group_boundary":
      return t("group");
    case "stop_thread":
      return t("stop");
    case "update_queued_message":
      return t("update");
    case "update_merge_base":
      return t("mergeBase");
    default:
      return assertNever(operation);
  }
}

function lifecycleDescription({
  body,
  operation,
  t,
  severity,
  title,
}: LifecycleDescriptionArgs): LifecycleErrorDescription {
  return {
    title: operation ? operationTitle(operation, t) : title,
    body,
    severity,
  };
}

function info({
  body,
  operation,
  t,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({ title, body, operation, t, severity: "info" });
}

function warning({
  body,
  operation,
  t,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({
    title,
    body,
    operation,
    t,
    severity: "warning",
  });
}

function errorDescription({
  body,
  operation,
  t,
  title,
}: LifecycleDescriptionWithoutSeverityArgs): LifecycleErrorDescription {
  return lifecycleDescription({ title, body, operation, t, severity: "error" });
}

function describeEnvironmentNotReady({
  error,
  operation,
  t,
}: EnvironmentNotReadyDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.environmentStatus) {
    case "creating":
    case "provisioning":
      return info({
        operation,
        t,
        title: t("starting"),
        body: t("stillStarting"),
      });
    case "ready":
      return warning({
        operation,
        t,
        title: t("unavailable"),
        body: t("unavailableBody"),
      });
    case "error":
      return errorDescription({
        operation,
        t,
        title: t("setup"),
        body: t("setupBody"),
      });
    case "destroyed":
      return warning({
        operation,
        t,
        title: t("unavailable"),
        body: t("gone"),
      });
    default:
      return assertNever(details.environmentStatus);
  }
}

function describeThreadEnvironmentUnavailable({
  error,
  operation,
  t,
}: ThreadEnvironmentUnavailableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "never_attached":
      return info({
        operation,
        t,
        title: t("unavailable"),
        body: t("notReady"),
      });
    case "destroyed":
      return warning({
        operation,
        t,
        title: t("unavailable"),
        body: t("gone"),
      });
    case "provisioning":
      return info({
        operation,
        t,
        title: t("starting"),
        body: t("stillStarting"),
      });
    case "errored":
      return errorDescription({
        operation,
        t,
        title: t("setup"),
        body: t("setupBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeThreadNotWritable({
  error,
  operation,
  t,
}: ThreadNotWritableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "archived":
      return info({
        operation,
        t,
        title: t("archived"),
        body: t("unarchive"),
      });
    case "stopping":
      return warning({
        operation,
        t,
        title: t("stopping"),
        body: t("stoppingBody"),
      });
    case "deleted":
      return errorDescription({
        operation,
        t,
        title: t("deleted"),
        body: t("deletedBody"),
      });
    case "not_started":
      return info({
        operation,
        t,
        title: t("threadStarting"),
        body: t("threadStartingBody"),
      });
    case "not_active":
      return warning({
        operation,
        t,
        title: t("idle"),
        body: t("idleBody"),
      });
    case "errored":
      return errorDescription({
        operation,
        t,
        title: t("failed"),
        body: t("failedBody"),
      });
    case "already_active":
      return warning({
        operation,
        t,
        title: t("running"),
        body: t("runningBody"),
      });
    case "still_starting":
      return info({
        operation,
        t,
        title: t("threadStarting"),
        body: t("threadStartingBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeHostUnavailable({
  error,
  operation,
  t,
}: HostUnavailableDescriptionArgs): LifecycleErrorDescription {
  const { details } = error;
  switch (details.reason) {
    case "suspended":
      return warning({
        operation,
        t,
        title: t("paused"),
        body: t("pausedBody"),
      });
    case "disconnected":
      return warning({
        operation,
        t,
        title: t("offline"),
        body: t("offlineBody"),
      });
    case "destroyed":
      return errorDescription({
        operation,
        t,
        title: t("removed"),
        body: t("removedBody"),
      });
    default:
      return assertNever(details.reason);
  }
}

function describeProjectUnavailable({
  error,
  operation,
  t,
}: ProjectUnavailableDescriptionArgs): LifecycleErrorDescription {
  switch (error.details.reason) {
    case "pending_deletion":
      return info({
        operation,
        t,
        title: t("deletingProject"),
        body: t("deletingBody"),
      });
    case "deleted":
      return errorDescription({
        operation,
        t,
        title: t("deletedProject"),
        body: t("deletedProjectBody"),
      });
    default:
      return assertNever(error.details.reason);
  }
}

function describeParentThreadInvalid({
  error,
  operation,
  t,
}: ParentThreadInvalidDescriptionArgs): LifecycleErrorDescription {
  const isSenderThread = error.details.subject === "sender";
  const title = isSenderThread ? t("sender") : t("parent");

  switch (error.details.reason) {
    case "not_found":
      return errorDescription({
        operation,
        t,
        title,
        body: isSenderThread ? t("senderGone") : t("parentGone"),
      });
    case "archived":
      return warning({
        operation,
        t,
        title,
        body: isSenderThread ? t("senderArchived") : t("parentArchived"),
      });
    case "deleted":
      return errorDescription({
        operation,
        t,
        title,
        body: isSenderThread ? t("senderDeleted") : t("parentDeleted"),
      });
    case "self":
      return errorDescription({
        operation,
        t,
        title,
        body: t("self"),
      });
    case "cycle":
      return errorDescription({
        operation,
        t,
        title,
        body: t("descendant"),
      });
    case "too_deep":
      return errorDescription({
        operation,
        t,
        title,
        body: t("depth"),
      });
    default:
      return assertNever(error.details.reason);
  }
}

function describeDispatchRejected({
  error,
  operation,
  t,
}: DispatchRejectedDescriptionArgs): LifecycleErrorDescription {
  return warning({
    operation,
    t,
    title: t("blocked"),
    body: t("blockedBody", {
      plugin: error.details.pluginId,
      reason: error.message,
    }),
  });
}

function describeDispatchHookFailed({
  error,
  operation,
  t,
}: DispatchHookFailedDescriptionArgs): LifecycleErrorDescription {
  const reason = error.message.trim();
  const sentence = reason.endsWith(".") ? reason : `${reason}.`;
  return errorDescription({
    operation,
    t,
    title: t("hook"),
    body: t("hookBody", { reason: sentence }),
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
  t = lifecycleI18n.t,
): string {
  return t("description", {
    title: description.title,
    body: description.body,
  });
}

export function describeLifecycleError(
  { error, operation }: DescribeLifecycleErrorOptions,
  t = lifecycleI18n.t,
): LifecycleErrorDescription | null {
  const lifecycleError = parseLifecycleError(error);
  if (!lifecycleError) {
    return null;
  }

  switch (lifecycleError.code) {
    case "environment_not_ready":
      return describeEnvironmentNotReady({
        error: lifecycleError,
        operation,
        t,
      });
    case "thread_environment_unavailable":
      return describeThreadEnvironmentUnavailable({
        error: lifecycleError,
        operation,
        t,
      });
    case "thread_not_writable":
      return describeThreadNotWritable({ error: lifecycleError, operation, t });
    case "host_unavailable":
      return describeHostUnavailable({ error: lifecycleError, operation, t });
    case "project_unavailable":
      return describeProjectUnavailable({
        error: lifecycleError,
        operation,
        t,
      });
    case "parent_thread_invalid":
      return describeParentThreadInvalid({
        error: lifecycleError,
        operation,
        t,
      });
    case "dispatch_rejected":
      return describeDispatchRejected({ error: lifecycleError, operation, t });
    case "dispatch_hook_failed":
      return describeDispatchHookFailed({
        error: lifecycleError,
        operation,
        t,
      });
    default:
      return assertNever(lifecycleError);
  }
}
