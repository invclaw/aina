import { Button } from "@bb/shared-ui/button";
import { PROJECT_LIST_ACTION_BUTTON_CLASS } from "@bb/shared-ui/sidebar-row-classes";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  definePluginApp,
  experimental_lazy,
  UrlLink,
  type PluginNavPanelProps,
} from "@get-bb/plugin-sdk/app";
import { MY_SKILLS, PANEL_PATH, parseSkillsPage } from "./routes";
import { useSkillsPageTitle } from "./page-title";
import { skillsI18n } from "./i18n";

const SkillsPanel = experimental_lazy(() => import("./panel"));

function SkillsSidebar({ subPath }: PluginNavPanelProps) {
  const { t } = skillsI18n.useI18n();
  const { kind } = parseSkillsPage(subPath);
  const pages = [
    {
      id: "browse",
      label: t("browseSkills"),
      subPath: "",
      active: kind === "browse" || kind === "registry",
    },
    {
      id: "my-skills",
      label: t("mySkills"),
      subPath: "/" + MY_SKILLS,
      active: kind === "library" || kind === "skill",
    },
  ];
  return (
    <div className="mt-1 space-y-0.5">
      {pages.map((page) => (
        <Button
          asChild
          key={page.id}
          variant="ghost"
          size="sm"
          className={cn(
            PROJECT_LIST_ACTION_BUTTON_CLASS,
            "w-full",
            page.active && "bg-sidebar-accent text-sidebar-foreground",
          )}
        >
          <UrlLink
            href={`/plugins/bb--skills/${PANEL_PATH}${page.subPath}`}
            aria-current={page.active ? "page" : undefined}
          >
            <span className="min-w-0 flex-1 truncate text-left">
              {page.label}
            </span>
          </UrlLink>
        </Button>
      ))}
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "library",
    path: PANEL_PATH,
    title: "Skills",
    icon: "Zap",
    component: SkillsPanel,
    experimental_usePageTitle: useSkillsPageTitle,
    experimental_sidebar: SkillsSidebar,
  });
});
