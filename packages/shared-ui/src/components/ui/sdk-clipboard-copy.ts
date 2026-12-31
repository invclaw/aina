import {
  createSharedTranslator,
  getDocumentLocale,
} from "../../lib/document-locale";
import { localeCatalogs } from "./sdk-clipboard-copy-locales.js";
import { useCallback } from "react";
import { toast } from "sonner";
import { experimental_copyToClipboard } from "@get-bb/plugin-sdk/app";
import { useCopiedFeedback } from "./copy-button";
const controlI18n = createSharedTranslator("shared-ui-sdk-clipboard-copy", {
  en: {
    copied: "Copied",
    failed: "Failed to copy",
  },
  ...localeCatalogs,
});

export function useSdkClipboardCopy({
  text,
  successMessage = null,
  errorMessage,
}: {
  text: string;
  successMessage?: string | null;
  errorMessage?: string;
}) {
  const { t: uiText } = controlI18n.useTranslate();

  const { copied, markCopied } = useCopiedFeedback();
  const copy = useCallback(async () => {
    if (!text || copied) return;
    if (await experimental_copyToClipboard({ text })) {
      markCopied();
      if (successMessage !== null) toast.success(successMessage);
    } else {
      toast.error(errorMessage ?? uiText("failed"));
    }
  }, [uiText, copied, errorMessage, markCopied, successMessage, text]);
  return { copied, copy };
}

export async function copyTextWithSdkToast(
  text: string,
  {
    successMessage = controlI18n.translate(getDocumentLocale(), "copied"),
  }: { successMessage?: string } = {},
): Promise<void> {
  if (await experimental_copyToClipboard({ text })) {
    toast.success(successMessage);
  } else {
    toast.error("Failed to copy");
  }
}
