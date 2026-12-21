import { useMemo } from "react";
import { ResourceCreateButton } from "@bb/shared-ui/resource-list";
import { CREATE_SKILL_PROMPT } from "@bb/client-core";
import { skillsI18n } from "./i18n";

const EXAMPLE_SPECS = [
  {
    labelKey: "exPrReviewLabel",
    descKey: "exPrReviewDesc",
    icon: "GitPullRequest",
    englishBrief:
      "reviews a GitHub PR, checks changed files, runs focused tests, and returns blocking findings first",
  },
  {
    labelKey: "exReleaseNotesLabel",
    descKey: "exReleaseNotesDesc",
    icon: "FileText",
    englishBrief:
      "turns merged PRs into concise customer-facing release notes with links and risk notes",
  },
  {
    labelKey: "exIncidentDebugLabel",
    descKey: "exIncidentDebugDesc",
    icon: "Bug",
    englishBrief:
      "collects logs, recent deploys, and failing checks before proposing the smallest fix",
  },
] as const;

export function CreateSkillButton({
  onCreate,
}: {
  onCreate: (prompt?: string) => void;
}) {
  const { t } = skillsI18n.useI18n();
  const examples = useMemo(
    () =>
      EXAMPLE_SPECS.map((spec) => ({
        label: t(spec.labelKey),
        icon: spec.icon,
        description: t(spec.descKey),
        prompt: CREATE_SKILL_PROMPT + spec.englishBrief + ".",
      })),
    [t],
  );
  return (
    <ResourceCreateButton
      label={t("newBbSkill")}
      templates={examples}
      onCreate={onCreate}
    />
  );
}
