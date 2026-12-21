import { PERSONAL_PROJECT_ID } from "@bb/domain";
import { getSkillsLibraryRoutePath, getSkillsRoutePath } from "@bb/client-core";
import { useQuery } from "@tanstack/react-query";
import { useSdk, type PluginNavPanelProps } from "@get-bb/plugin-sdk/app";
import {
  projectSkillsOptions,
  registryEntryOptions,
  skillsQueryClient,
} from "./detail-queries";
import { parseSkillsPage } from "./routes";
import { skillsI18n } from "./i18n";

export function useSkillsPageTitle({ subPath }: PluginNavPanelProps) {
  const { t } = skillsI18n.useI18n();
  const page = parseSkillsPage(subPath);
  const sdk = useSdk();
  const client = skillsQueryClient(sdk);
  const local = useQuery(
    {
      ...projectSkillsOptions(sdk, PERSONAL_PROJECT_ID),
      enabled: page.kind === "skill",
      refetchOnMount: false,
      select: (data) =>
        page.kind === "skill"
          ? data.skills.find((skill) => skill.id === page.id)?.name
          : undefined,
    },
    client,
  );
  const registry = useQuery(
    registryEntryOptions(sdk, page.kind === "registry" ? page.id : undefined),
    client,
  );
  if (page.kind === "not-found") return null;
  const library = page.kind === "library" || page.kind === "skill";
  const collection = library ? t("mySkills") : t("browse");
  const skillsTitle = t("skills");
  if (!("id" in page))
    return {
      title: collection,
      windowTitle: `${collection} · ${skillsTitle}`,
    };
  const label =
    page.kind === "skill"
      ? (local.data ?? t("skill"))
      : (registry.data?.name ?? t("registrySkill"));
  return {
    breadcrumbs: [
      {
        label: collection,
        to: library ? getSkillsLibraryRoutePath() : getSkillsRoutePath(),
      },
      { label },
    ],
    windowTitle: `${label} · ${skillsTitle}`,
  };
}
