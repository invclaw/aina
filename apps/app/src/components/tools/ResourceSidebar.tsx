import { useLocation } from "react-router-dom";
import { pluginsI18n } from "@/components/plugin/plugins-i18n";
import {
  SectionSidebar,
  SectionSidebarRow,
} from "@/components/sidebar/SectionSidebar";
import type { RouteSidebarProps } from "@/components/layout/routeSidebar";
import { getPluginPages, resolveToolsActivePage } from "./tools-navigation";

export function ResourceSidebar(props: RouteSidebarProps) {
  const { locale, t } = pluginsI18n.useTranslate();
  const location = useLocation();
  const activePage = resolveToolsActivePage(location.pathname, location.search);
  const pages = getPluginPages(locale);
  return (
    <SectionSidebar title={t("plugins")} testIdPrefix="plugins" {...props}>
      <div className="mt-1 space-y-0.5">
        {pages.map((page) => (
          <SectionSidebarRow
            key={page.id}
            active={activePage === page.id}
            label={page.label}
            to={page.to}
          />
        ))}
      </div>
    </SectionSidebar>
  );
}
