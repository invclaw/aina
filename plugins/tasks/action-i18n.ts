import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    bold: "Bold",
    italic: "Italic",
    inline: "Inline code",
    heading: "Heading",
    bullet: "Bullet list",
    checklist: "Checklist",
    code: "Code block",
    quote: "Quote",
    unlink: "Unlink",
    none: "Not linked",

    side: "{key} — {title}, {status} — open in side panel",
    sidePriority:
      "{key} — {title}, {status}, {priority} priority — open in side panel",
    backlog: "backlog",
    todo: "todo",
    in_progress: "in progress",
    in_review: "in review",
    done: "done",
    canceled: "canceled",
    urgent: "urgent",
    high: "high",
    medium: "medium",
    low: "low",
    starting: "Agent starting",
    working: "Agent working",
    agents: "{count} agents working",
    failedOne:
      "The comment posted, but {count} attachment failed to upload — retry below.",
    failedMany:
      "The comment posted, but {count} attachments failed to upload — retry below.",
  },
  ...localeCatalogs,
});
