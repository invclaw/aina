import { appToast } from "@/components/ui/app-toast";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

const pinnedNoticeI18n = createAppI18n("lib-split-layout-pinned-notice", {
  en: {
    title: "All split panes are pinned",
    description: "Unpin or close a pane to open another view.",
  },
});

export function notifyAllPanesPinned(): void {
  const locale = getAppI18nLocale();
  appToast.message(pinnedNoticeI18n.translate(locale, "title"), {
    description: pinnedNoticeI18n.translate(locale, "description"),
  });
}
