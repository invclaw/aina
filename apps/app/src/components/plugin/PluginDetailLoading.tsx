import { panelActionsI18n } from "@/lib/i18n/panel-actions";
import { ResourceListState } from "@bb/shared-ui/resource-list";

export function PluginDetailLoading() {
  const { t: translatePanelActions } = panelActionsI18n.useTranslate();

  return (
    <ResourceListState
      state="loading"
      message={translatePanelActions("loading")}
      layout="detail"
      maxWidthClassName="max-w-5xl"
    />
  );
}
