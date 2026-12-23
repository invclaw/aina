import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { COMPOSER_LOCALE_CATALOGS } from "./locales/index.js";

export const EN_COMPOSER_MESSAGES = {
  defaultPlaceholder: "Ask anything. @ to mention files, folders, or sections",
  submitEnter: "Submit (Enter)",
  collapsePromptBox: "Collapse prompt box",
  suggestions: "Suggestions",
  startVoiceInput: "Start voice input",
  stopRun: "Stop run",
  promptActions: "Prompt actions",
  attachFiles: "Attach files",
  skills: "Skills",
  plan: "Plan",
  goal: "Goal",
  send: "Send",
  queue: "Queue",
  steer: "Steer",
  sendOptions: "Send options",
  threadStorage: "Thread storage",
  folder: "Folder",
  parent: "parent",
  childThread: "child thread",
  sameParent: "same parent",
  sameEnvironment: "same environment",
  sameEnvCompact: "same env",
  projectPrefix: "Project: {label}",
  sectionPrefix: "Section: {label}",
  attachmentPrefix: "Attachment: {label}",
  untitledThread: "Untitled thread",
  closeSuggestions: "Close suggestions",
  updatingResults: "Updating results",
  noMatchingMentions: "No matching mentions",
  typeToSearchMentions: "Type to search mentions",
  searchingCommands: "Searching commands…",
  searchingMentions: "Searching mentions…",
  failedLoadCommands: "Failed to load commands",
  failedLoadSuggestions: "Failed to load suggestions",
  copiedImageAttachFailed: "The copied image could not be attached",
  copiedImagesAttachFailed: "The copied images could not be attached",
  someCopiedImagesAttachFailed: "Some copied images could not be attached",
} satisfies Record<string, string>;

export type ComposerMessages = Readonly<typeof EN_COMPOSER_MESSAGES>;

export const composerPluginI18n = experimental_createPluginI18n({
  en: EN_COMPOSER_MESSAGES,
  ...COMPOSER_LOCALE_CATALOGS,
});
