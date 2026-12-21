import type { ThreadRuntimeDisplayStatus } from "@bb/domain";
import { assertNever } from "@bb/core-ui";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

const followUpPlaceholderI18n = createAppI18n(
  "components-promptbox-follow-up-placeholder",
  {
    en: {
      provisioning: "Setting up environment...",
      starting: "Starting thread...",
      stopping: "Queue a message to run after the stop",
      waitingForHost: "Queue a message for when the host reconnects",
      error: "Send a follow-up message",
      defaultFull:
        "Ask for a follow-up. @ to mention files, folders, sections, or threads",
      provisioningCompact: "Setting up...",
      startingCompact: "Starting...",
      stoppingCompact: "Queue for after the stop",
      waitingForHostCompact: "Queue for when the host is back",
      errorCompact: "Send a follow-up",
      defaultCompact: "Ask a follow-up",
    },
  },
);

export function getFollowUpPromptPlaceholder(
  displayStatus: ThreadRuntimeDisplayStatus,
  locale: string = getAppI18nLocale(),
): string {
  switch (displayStatus) {
    case "provisioning":
      return followUpPlaceholderI18n.translate(locale, "provisioning");
    case "starting":
      return followUpPlaceholderI18n.translate(locale, "starting");
    case "stopping":
      return followUpPlaceholderI18n.translate(locale, "stopping");
    case "waiting-for-host":
      return followUpPlaceholderI18n.translate(locale, "waitingForHost");
    case "error":
      return followUpPlaceholderI18n.translate(locale, "error");
    case "pending":
    case "idle":
    case "active":
      return followUpPlaceholderI18n.translate(locale, "defaultFull");
    default:
      return assertNever(displayStatus);
  }
}

export function getCompactFollowUpPromptPlaceholder(
  displayStatus: ThreadRuntimeDisplayStatus,
  locale: string = getAppI18nLocale(),
): string {
  switch (displayStatus) {
    case "provisioning":
      return followUpPlaceholderI18n.translate(locale, "provisioningCompact");
    case "starting":
      return followUpPlaceholderI18n.translate(locale, "startingCompact");
    case "stopping":
      return followUpPlaceholderI18n.translate(locale, "stoppingCompact");
    case "waiting-for-host":
      return followUpPlaceholderI18n.translate(locale, "waitingForHostCompact");
    case "error":
      return followUpPlaceholderI18n.translate(locale, "errorCompact");
    case "pending":
    case "idle":
    case "active":
      return followUpPlaceholderI18n.translate(locale, "defaultCompact");
    default:
      return assertNever(displayStatus);
  }
}
