import { formatTimelineDuration } from "@bb/thread-view";
import { useSecondTick } from "@/hooks/useSecondTick";
import { threadTimelineTextI18n } from "./thread-timeline-text-i18n";

export function LiveDurationText({ startedAt }: { startedAt: number }) {
  const elapsedMs = useSecondTick() - startedAt;
  const { t } = threadTimelineTextI18n.useTranslate();

  if (elapsedMs <= 1_000) return null;
  return <>{formatTimelineDuration(elapsedMs, t)}</>;
}
