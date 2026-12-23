import { createContext, useContext } from "react";
import { EN_TIMELINE_TEXT, type TimelineTextTranslate } from "@bb/thread-view";
import { createAppI18n } from "@/lib/i18n/create-namespace";

export const threadTimelineTextI18n = createAppI18n("thread-timeline", {
  en: EN_TIMELINE_TEXT,
});

export const TimelineTextContext = createContext<TimelineTextTranslate>(
  threadTimelineTextI18n.t,
);

export function useThreadTimelineTextTranslate(): TimelineTextTranslate {
  return useContext(TimelineTextContext);
}
