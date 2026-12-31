import { createSharedTranslator, getDocumentLocale } from "./document-locale";
import { localeCatalogs } from "./workspace-checkout-display-locales.js";
import type { GitCheckoutRef } from "@bb/domain";
const controlI18n = createSharedTranslator(
  "shared-ui-workspace-checkout-display",
  {
    en: {
      checkout: "Checkout",
      shaCopied: "Commit SHA copied",
      shaCopy: "Copy commit SHA",
      shaError: "Failed to copy commit SHA",
      branch: "Branch",
      branchCopied: "Branch name copied",
      branchCopy: "Copy branch name",
      branchError: "Failed to copy branch name",
    },
    ...localeCatalogs,
  },
);

const SHORT_SHA_LENGTH = 7;

export interface WorkspaceCheckoutDisplay {
  copyErrorMessage: string | null;
  copyLabel: string | null;
  copySuccessMessage: string | null;
  copyValue: string | null;
  label: string;
  rowLabel: string;
  title: string;
}

interface FormatWorkspaceCheckoutDisplayArgs {
  checkout: GitCheckoutRef;
  locale?: string;
}

function shortSha(sha: string): string {
  return sha.slice(0, SHORT_SHA_LENGTH);
}

export function formatWorkspaceCheckoutDisplay({
  checkout,
  locale = getDocumentLocale(),
}: FormatWorkspaceCheckoutDisplayArgs): WorkspaceCheckoutDisplay {
  switch (checkout.kind) {
    case "branch":
      return {
        copyErrorMessage: controlI18n.translate(locale, "branchError"),
        copyLabel: controlI18n.translate(locale, "branchCopy"),
        copySuccessMessage: controlI18n.translate(locale, "branchCopied"),
        copyValue: checkout.branchName,
        label: checkout.branchName,
        rowLabel: controlI18n.translate(locale, "branch"),
        title: `Copy branch name: ${checkout.branchName}`,
      };
    case "detached":
      if (checkout.headSha === null) {
        return {
          copyErrorMessage: null,
          copyLabel: null,
          copySuccessMessage: null,
          copyValue: null,
          label: "detached HEAD",
          rowLabel: controlI18n.translate(locale, "checkout"),
          title: "Detached HEAD",
        };
      }
      return {
        copyErrorMessage: controlI18n.translate(locale, "shaError"),
        copyLabel: controlI18n.translate(locale, "shaCopy"),
        copySuccessMessage: controlI18n.translate(locale, "shaCopied"),
        copyValue: checkout.headSha,
        label: `detached ${shortSha(checkout.headSha)}`,
        rowLabel: controlI18n.translate(locale, "checkout"),
        title: `Detached HEAD: ${checkout.headSha}`,
      };
    case "unborn":
      return {
        copyErrorMessage: null,
        copyLabel: null,
        copySuccessMessage: null,
        copyValue: null,
        label:
          checkout.branchName !== null
            ? `${checkout.branchName} (empty)`
            : "empty repo",
        rowLabel: controlI18n.translate(locale, "checkout"),
        title:
          checkout.branchName !== null
            ? `Empty branch: ${checkout.branchName}`
            : "Empty repository",
      };
    case "unknown":
      return {
        copyErrorMessage: null,
        copyLabel: null,
        copySuccessMessage: null,
        copyValue: null,
        label: "unknown checkout",
        rowLabel: controlI18n.translate(locale, "checkout"),
        title: `Unknown checkout: ${checkout.reason}`,
      };
  }
}
