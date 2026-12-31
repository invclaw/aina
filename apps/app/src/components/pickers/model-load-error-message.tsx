import { machineActionsI18n } from "@/lib/i18n/machine-actions";
import { ExpandableText } from "@bb/shared-ui/expandable-text";
import type { ReactNode } from "react";
import type { SystemExecutionOptionsModelLoadError } from "@bb/server-contract";
import { useUrlAnchorClickHandler } from "@/lib/url-open-routing";

interface ModelLoadErrorMessageProps {
  error: SystemExecutionOptionsModelLoadError;
  providerLabel: string;
  installUrl?: string;
}

interface FormatModelLoadErrorTextArgs {
  error: SystemExecutionOptionsModelLoadError;
  providerLabel: string;
}

export function formatModelLoadErrorSummary({
  providerLabel,
}: Pick<FormatModelLoadErrorTextArgs, "providerLabel">): string {
  return `Could not load models for ${providerLabel}.`;
}

export function formatModelLoadErrorReason(
  { error }: Pick<FormatModelLoadErrorTextArgs, "error">,
  translateMachineActions = machineActionsI18n.t,
): string | null {
  switch (error.code) {
    case "provider_unavailable":
      return translateMachineActions("provider");
    case "missing_executable":
      return translateMachineActions("cli");
    case "auth_required":
      return translateMachineActions("signedOut");
    case "timeout":
      return translateMachineActions("timeout");
    case "failed":
      return error.detail;
  }
}

export function formatModelLoadErrorText(
  args: FormatModelLoadErrorTextArgs,
  translateMachineActions = machineActionsI18n.t,
): string {
  const summary = formatModelLoadErrorSummary(args);
  const reason = formatModelLoadErrorReason(args, translateMachineActions);
  return reason === null ? summary : `${summary} ${reason}.`;
}

export function formatModelLoadErrorTitle(
  args: FormatModelLoadErrorTextArgs,
  translateMachineActions = machineActionsI18n.t,
): string {
  const summary = formatModelLoadErrorSummary(args);
  const detail =
    args.error.detail ??
    formatModelLoadErrorReason(args, translateMachineActions);
  return detail === null ? summary : `${summary}\n${detail}`;
}

export function ModelLoadErrorMessage({
  error,
  providerLabel,
  installUrl,
}: ModelLoadErrorMessageProps): ReactNode {
  const { t: translateMachineActions } = machineActionsI18n.useTranslate();

  const helpUrl = error.code === "missing_executable" ? installUrl : undefined;
  const handleHelpLinkClick = useUrlAnchorClickHandler(helpUrl);
  const reason = formatModelLoadErrorReason({ error }, translateMachineActions);
  const signInGuidance =
    error.code === "auth_required" && error.detail !== reason
      ? error.detail
      : null;

  return (
    <>
      <span className="block">
        {formatModelLoadErrorSummary({ providerLabel })}
      </span>
      {reason === null ? null : (
        <ExpandableText
          expandLabel={translateMachineActions("details")}
          className="mt-1 opacity-80"
        >
          {helpUrl === undefined ? (
            reason
          ) : (
            <a
              href={helpUrl}
              target="_blank"
              rel="noreferrer"
              onClick={handleHelpLinkClick}
              className="underline underline-offset-2 hover:text-foreground"
            >
              {reason}
            </a>
          )}
        </ExpandableText>
      )}
      {signInGuidance === null ? null : (
        <ExpandableText
          expandLabel={translateMachineActions("details")}
          className="mt-1 opacity-80"
        >
          {signInGuidance}
        </ExpandableText>
      )}
    </>
  );
}
