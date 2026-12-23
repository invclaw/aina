import { formatTimelineDuration } from "@bb/thread-view";
import { useSecondTick } from "@/hooks/useSecondTick";
import { useThreadTimelineTextTranslate } from "./thread-timeline-text-i18n";

export function LiveDurationText({ startedAt }: { startedAt: number }) {
  const elapsedMs = useSecondTick() - startedAt;
  const translate = useThreadTimelineTextTranslate();

  if (elapsedMs <= 1_000) return null;
  return <>{formatTimelineDuration(elapsedMs, translate)}</>;
}
