import type {
  EditableSkillScope,
  SkillScope,
  SkillSummary,
} from "@bb/server-contract";
import { experimental_getLocale, skillsI18n } from "./i18n";

function rootScopeLabel(
  scope: Exclude<SkillScope, "provider-user" | "provider-project">,
): string {
  const locale = experimental_getLocale();
  switch (scope) {
    case "bb-builtin":
      return skillsI18n.tFor(locale, "scopeBuiltIn");
    case "bb-user":
      return skillsI18n.tFor(locale, "scopeBbUser");
    case "bb-project":
      return skillsI18n.tFor(locale, "scopeBbProject");
    case "shared-user":
      return skillsI18n.tFor(locale, "scopeSharedUser");
    case "shared-project":
      return skillsI18n.tFor(locale, "scopeSharedProject");
    case "plugin":
      return skillsI18n.tFor(locale, "scopePlugin");
  }
}

export function skillScopeLabel(
  skill: Pick<SkillSummary, "scope" | "providers">,
  providerDisplayName?: string,
): string {
  const locale = experimental_getLocale();
  if (skill.scope === "provider-user" || skill.scope === "provider-project") {
    const root =
      skill.scope === "provider-user"
        ? skillsI18n.tFor(locale, "scopeUserSuffix")
        : skillsI18n.tFor(locale, "scopeProjectSuffix");
    const [provider, ...others] = skill.providers;
    const providerLabel =
      providerDisplayName ??
      (provider === undefined || others.length > 0
        ? skillsI18n.tFor(locale, "shared")
        : provider);
    return `${providerLabel} · ${root}`;
  }
  return rootScopeLabel(skill.scope);
}

export function isSkillEditable(
  skill: SkillSummary,
): skill is SkillSummary & { scope: EditableSkillScope } {
  switch (skill.scope) {
    case "bb-user":
    case "bb-project":
      return true;
    case "provider-user":
    case "provider-project":
      return skill.manageable;
    case "shared-user":
    case "shared-project":
    case "bb-builtin":
    case "plugin":
      return false;
  }
}
