import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    pulls: "Pull requests",
    empty: "No open pull requests in {scope}.",
    all: "All PRs",
    connection:
      "GitHub CLI could not reach GitHub. Check your network or keychain; the plugin retries by itself. ({error})",
    cli: "GitHub CLI is not available or not authenticated. Install it from cli.github.com, run `gh auth login`, then reload the plugin. ({error})",
    repos:
      "No GitHub repos tracked yet. Create an aina project whose checkout has a GitHub origin remote, or add repos via the extraRepos plugin setting.",
    issuesFiltered: "No issues match this filter.",
    pullsFiltered: "No pull requests match this filter.",
    issuesTracked: "No issues in the tracked repos.",
    pullsTracked: "No pull requests in the tracked repos.",
    tracked: "the tracked repos",
    project: "this project's repos",
  },
  ...localeCatalogs,
});
