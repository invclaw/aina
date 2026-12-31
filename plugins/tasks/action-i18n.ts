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
    side: "{parts} — open in side panel",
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
