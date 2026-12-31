import { machineActionsI18n } from "@/lib/i18n/machine-actions";
import {
  BB_DESKTOP_PAIR_SERVER_NOT_DEVICE_TARGET,
  type BbDesktopApi,
} from "@bb/desktop-contract";
import { asHttpError, getHttpErrorMessage } from "@/lib/http-error";
import { sdk } from "@/lib/sdk";

export class DesktopPairingError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "DesktopPairingError";
    this.code = code;
  }
}

export async function redeemPairingCode(
  code: string,
  desktop: Pick<BbDesktopApi, "pairServer"> | null,
): Promise<void> {
  if (desktop?.pairServer !== undefined) {
    const result = await desktop.pairServer({ code });
    if (result.ok) return;
    if (result.code !== BB_DESKTOP_PAIR_SERVER_NOT_DEVICE_TARGET) {
      throw new DesktopPairingError(result.code, result.message);
    }
  }
  await sdk.experimental_access.redeemPairing({ kind: "browser", code });
}

function pairingCodeMessage(code: string | null | undefined): string | null {
  switch (code) {
    case "invalid_pairing_code":
      return machineActionsI18n.t("invalid");
    case "pairing_rate_limited":
      return machineActionsI18n.t("attempts");
    case "credential_requires_https":
      return machineActionsI18n.t("https");
    default:
      return null;
  }
}

export function pairingErrorMessage(error: unknown): string {
  if (error instanceof DesktopPairingError) {
    return pairingCodeMessage(error.code) ?? error.message;
  }
  const httpError = asHttpError(error);
  if (httpError === null) return machineActionsI18n.t("reach");
  return (
    pairingCodeMessage(httpError.code) ??
    getHttpErrorMessage(httpError) ??
    machineActionsI18n.t("signin")
  );
}
