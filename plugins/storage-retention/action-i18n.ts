import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    devOne: "Remove {count} development instance ({size})?",
    devMany: "Remove {count} development instances ({size})?",
    checkoutOne: "Remove {count} leftover checkout ({size})?",
    checkoutMany: "Remove {count} leftover checkouts ({size})?",
    treeOne: "Remove {count} worktree ({size})?",
    treeMany: "Remove {count} worktrees ({size})?",
    unusedOne: "Remove {count} worktree not used in {time} ({size})?",
    unusedMany: "Remove {count} worktrees not used in {time} ({size})?",
    largeOne: "Delete {count} large file ({size})?",
    largeMany: "Delete {count} large files ({size})?",
    archived: "Clear all archived thread files?",
    orphan: "Remove {size} of orphaned storage?",
    anyway: "Remove “{label}” anyway ({size})?",
    stop: "Stop and remove “{label}” ({size})?",
    hourly: "Checks hourly",
    off: "Off",
    untitled: "Untitled thread",
    open: "Open",
  },
  ...localeCatalogs,
});
