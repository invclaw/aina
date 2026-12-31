import { createElement, useCallback } from "react";
import { lifecycleI18n } from "./i18n/lifecycle";
import { mutationErrorsI18n } from "./i18n/mutation-errors";
import { extractErrorMessage, toRecord } from "@bb/core-ui";
import { appToast } from "@/components/ui/app-toast";
import { asHttpError, getHttpErrorMessage } from "./http-error";
import {
  describeLifecycleError,
  formatLifecycleErrorDescription,
  type LifecycleErrorOperation,
} from "./lifecycle-errors";

const GENERIC_REQUEST_FAILED_MESSAGE = "Request failed";
const TRAILING_PERIOD_PATTERN = /\.$/u;

interface MutationErrorMessageOptions {
  error: unknown;
  fallbackMessage: string;
  lifecycleOperation?: LifecycleErrorOperation | undefined;
}

export type MutationErrorKey = keyof typeof mutationErrorsI18n.catalog.en;
function isMutationErrorKey(key: unknown): key is MutationErrorKey {
  return (
    typeof key === "string" && Object.hasOwn(mutationErrorsI18n.catalog.en, key)
  );
}
interface MutationErrorMeta {
  errorKey?: MutationErrorKey;
  errorMessage?: string;
  lifecycleOperation?: LifecycleErrorOperation;
  showErrorToast?: boolean;
}

type MutationErrorMetaInput = Readonly<Record<string, unknown>> | undefined;

function normalizeMessage(message: string): string {
  return message.replace(/\s+/g, " ").trim();
}

export function isAbortLikeError(error: unknown): boolean {
  return toRecord(error)?.name === "AbortError";
}

function isNetworkTransportError(error: unknown): boolean {
  if (asHttpError(error) !== null || isAbortLikeError(error)) {
    return false;
  }

  const record = toRecord(error);
  if (!record || typeof record.message !== "string") {
    return false;
  }

  const normalizedMessage = normalizeMessage(record.message).toLowerCase();
  return (
    normalizedMessage.includes("failed to fetch") ||
    normalizedMessage.includes("load failed") ||
    normalizedMessage.includes("networkerror")
  );
}

function toLifecycleErrorOperation(
  value: unknown,
): LifecycleErrorOperation | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  switch (value) {
    case "archive_thread":
    case "create_thread":
    case "edit_message":
    case "load_diff":
    case "load_git_status":
    case "load_thread_storage":
    case "open_terminal":
    case "queue_message":
    case "reorder_queued_message":
    case "resolve_interaction":
    case "send_message":
    case "send_queued_message":
    case "set_queued_message_group_boundary":
    case "stop_thread":
    case "update_queued_message":
    case "update_merge_base":
      return value;
    default:
      return undefined;
  }
}

export function getMutationErrorMeta(
  value: MutationErrorMetaInput,
): MutationErrorMeta {
  if (!value) {
    return {};
  }

  const key = value.errorKey;
  const errorMessage = isMutationErrorKey(key)
    ? mutationErrorsI18n.t(key)
    : typeof value.errorMessage === "string"
      ? normalizeMessage(value.errorMessage)
      : undefined;
  const showErrorToast =
    typeof value.showErrorToast === "boolean"
      ? value.showErrorToast
      : undefined;
  const lifecycleOperation = toLifecycleErrorOperation(
    value.lifecycleOperation,
  );

  return {
    ...(isMutationErrorKey(key) ? { errorKey: key } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    ...(lifecycleOperation ? { lifecycleOperation } : {}),
    ...(showErrorToast === undefined ? {} : { showErrorToast }),
  };
}

export function getMutationErrorMessage(
  { error, fallbackMessage, lifecycleOperation }: MutationErrorMessageOptions,
  translateLifecycle = lifecycleI18n.t,
  translateMutation = mutationErrorsI18n.t,
): string {
  const lifecycleErrorDescription = describeLifecycleError(
    {
      error,
      operation: lifecycleOperation,
    },
    translateLifecycle,
  );
  if (lifecycleErrorDescription) {
    return formatLifecycleErrorDescription(
      lifecycleErrorDescription,
      translateLifecycle,
    );
  }

  const httpError = asHttpError(error);
  if (httpError !== null) {
    return getHttpErrorMessage(httpError) ?? fallbackMessage;
  }

  if (isNetworkTransportError(error)) {
    return translateMutation("network");
  }

  const extractedMessage = extractErrorMessage(error);
  if (!extractedMessage) {
    return fallbackMessage;
  }

  const normalizedMessage = normalizeMessage(extractedMessage);
  return normalizedMessage.length > 0 ? normalizedMessage : fallbackMessage;
}

export function useMutationErrorMessage() {
  const { t: translateLifecycle } = lifecycleI18n.useTranslate();
  const { t: translateMutation } = mutationErrorsI18n.useTranslate();
  return useCallback(
    (options: MutationErrorMessageOptions) =>
      getMutationErrorMessage(options, translateLifecycle, translateMutation),
    [translateLifecycle, translateMutation],
  );
}

export function shouldShowMutationErrorToast(error: unknown): boolean {
  return !isAbortLikeError(error);
}

function MutationText({ messageKey }: { messageKey: MutationErrorKey }) {
  const { t } = mutationErrorsI18n.useTranslate();
  return t(messageKey).replace(TRAILING_PERIOD_PATTERN, "");
}

function LifecycleText({
  error,
  operation,
  field,
}: {
  error: unknown;
  operation: LifecycleErrorOperation | undefined;
  field: "title" | "body";
}) {
  const { t } = lifecycleI18n.useTranslate();
  return describeLifecycleError({ error, operation }, t)?.[field];
}

export function showMutationErrorToast({
  errorKey,
  error,
  fallbackMessage,
  lifecycleOperation,
}: MutationErrorMessageOptions & {
  errorKey?: MutationErrorKey | undefined;
}): void {
  if (!shouldShowMutationErrorToast(error)) {
    return;
  }

  const lifecycleDescription = describeLifecycleError({
    error,
    operation: lifecycleOperation,
  });
  if (lifecycleDescription) {
    const props = { error, operation: lifecycleOperation };
    appToast.error(createElement(LifecycleText, { ...props, field: "title" }), {
      description: createElement(LifecycleText, { ...props, field: "body" }),
    });
    return;
  }

  const message = getMutationErrorMessage({
    error,
    fallbackMessage,
    lifecycleOperation,
  }).replace(TRAILING_PERIOD_PATTERN, "");
  if (
    message === GENERIC_REQUEST_FAILED_MESSAGE ||
    message === mutationErrorsI18n.t("request")
  ) {
    appToast.error(
      createElement(MutationText, { messageKey: "requestTitle" }),
      {
        description: createElement(MutationText, { messageKey: "retryHint" }),
      },
    );
    return;
  }

  const title = normalizeMessage(fallbackMessage).replace(
    TRAILING_PERIOD_PATTERN,
    "",
  );
  appToast.error(
    errorKey ? createElement(MutationText, { messageKey: errorKey }) : title,
    message === title
      ? undefined
      : {
          description: isNetworkTransportError(error)
            ? createElement(MutationText, { messageKey: "network" })
            : message,
        },
  );
}

export function reportMutationError(
  options: MutationErrorMessageOptions,
): Error {
  showMutationErrorToast(options);
  return new Error(getMutationErrorMessage(options));
}
