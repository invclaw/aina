import { extractThinkingStatusLine } from "@bb/thread-view";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import {
  createAppI18n,
  getAppI18nLocale,
  useAppI18nLocale,
} from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { ExpandableTimelineRow } from "./ExpandableTimelineRow.js";
import { TimelineReasoningDetail } from "./TimelineReasoningDetail.js";
import { TimelineStatusIndicator } from "./TimelineStatusIndicator.js";

const INDICATOR_HEADER_CLASS_NAME = "min-h-7 items-center";

interface TimelineWorkingIndicatorProps {
  label?: string;
  isThinking?: boolean;
  details?: string;
  reasoningId?: string;
}

const workingIndicatorI18n = createAppI18n(
  "components-thread-timeline-timeline-working-indicator",
  {
    en: {
      thinking: "Thinking…",
      thinkingPrefix: "Thinking",
      working: "Working...",
    },
  },
);

export function formatWorkingThinkingStatusLabel(
  statusLine: string | null | undefined,
  locale = getAppI18nLocale(),
): string {
  const trimmed = statusLine?.trim() ?? "";
  return trimmed.length > 0
    ? `${workingIndicatorI18n.translate(locale, "thinkingPrefix")} · ${trimmed}`
    : workingIndicatorI18n.translate(locale, "thinking");
}

export function workingIndicatorLabel({
  label,
  isThinking = false,
  details,
  locale = getAppI18nLocale(),
}: Pick<TimelineWorkingIndicatorProps, "label" | "isThinking" | "details"> & {
  locale?: ReturnType<typeof getAppI18nLocale>;
}): string {
  if (label !== undefined) {
    return label;
  }
  if (isThinking) {
    return formatWorkingThinkingStatusLabel(
      extractThinkingStatusLine(details),
      locale,
    );
  }
  return workingIndicatorI18n.translate(locale, "working");
}

export function TimelineWorkingIndicator({
  label,
  isThinking = false,
  details,
  reasoningId,
}: TimelineWorkingIndicatorProps) {
  const locale = useAppI18nLocale();
  const statusLine =
    label === undefined && isThinking
      ? extractThinkingStatusLine(details)
      : null;
  const resolvedLabel = workingIndicatorLabel({
    label,
    isThinking,
    details,
    locale,
  });
  const hasDetails = (details?.trim().length ?? 0) > 0;

  if (isThinking || hasDetails) {
    const segments =
      statusLine !== null
        ? [
            {
              text: workingIndicatorI18n.translate(locale, "thinkingPrefix"),
              em: false,
              shimmer: true,
              truncate: false,
            },
            {
              text: "·",
              em: false,
              shimmer: false,
              truncate: false,
              accent: "subtle" as const,
            },
            { text: statusLine, em: false, shimmer: false, truncate: true },
          ]
        : [{ text: resolvedLabel, em: false, shimmer: true, truncate: true }];
    return (
      <div className="mt-4">
        <ExpandableTimelineRow
          reasoningExpansionKey={reasoningId}
          expandable={hasDetails}
          headerClassName={INDICATOR_HEADER_CLASS_NAME}
          title={{
            segments,
            decorations: [],
            tone: "default",
            action: null,
            plain: resolvedLabel,
          }}
          renderBody={() => (
            <TimelineReasoningDetail
              text={details ?? ""}
              streaming={isThinking}
            />
          )}
        />
      </div>
    );
  }

  return (
    <TimelineStatusIndicator
      label={<ActivityMotion motion="shine">{resolvedLabel}</ActivityMotion>}
      className={cn("mt-4 flex", INDICATOR_HEADER_CLASS_NAME)}
    />
  );
}
