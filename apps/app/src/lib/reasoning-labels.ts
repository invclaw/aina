import {
  DEFAULT_LOCALE,
  isStandardReasoningLevel,
  type ModelReasoningEffort,
  type ProviderInfo,
  type ReasoningLevel,
  type StandardReasoningLevel,
} from "@bb/domain";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

const STANDARD_REASONING_LABELS: Record<StandardReasoningLevel, string> = {
  none: "None",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  ultracode: "Ultracode",
  max: "Max",
  ultra: "Ultra",
};

const reasoningLabelsI18n = createAppI18n("reasoning-labels", {
  en: {
    off: "Off",
    none: "None",
    low: "Low",
    medium: "Medium",
    high: "High",
    xhigh: "Extra High",
    ultracode: "Ultracode",
    max: "Max",
    ultra: "Ultra",
    persistent: "Persistent",
    tierDefault: "Default",
    tierFast: "Fast",
    tierUltrafast: "Ultrafast",
  },
});

export function localizeReasoningDisplayLabel(
  level: ReasoningLevel,
  label: string,
  locale: string = getAppI18nLocale(),
): string {
  if (label === "Off") {
    return reasoningLabelsI18n.translate(locale, "off");
  }
  if (level === "persistent" && label.toLowerCase() === level) {
    return reasoningLabelsI18n.translate(locale, level);
  }
  if (isStandardReasoningLevel(level)) {
    const expectedEn = STANDARD_REASONING_LABELS[level].toLowerCase();
    if (label.toLowerCase() === expectedEn || label.toLowerCase() === level) {
      return reasoningLabelsI18n.translate(locale, level);
    }
  }
  return label;
}

export function localizeServiceTierLabel(
  id: string,
  label: string,
  locale: string = getAppI18nLocale(),
): string {
  const key = id.toLowerCase();
  if (key === "default" || label === "Default") {
    return reasoningLabelsI18n.translate(locale, "tierDefault");
  }
  if (key === "fast" || label === "Fast") {
    return reasoningLabelsI18n.translate(locale, "tierFast");
  }
  if (key === "ultrafast" || label === "Ultrafast") {
    return reasoningLabelsI18n.translate(locale, "tierUltrafast");
  }
  return label;
}

export type ReasoningLabelSource = Pick<ProviderInfo, "reasoningLevels">;

function providerSpecificReasoningLabel(level: ReasoningLevel): string {
  const words = level.split(/[\s_-]+/u).filter((word) => word !== "");
  return words.length === 0
    ? level
    : words
        .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
        .join(" ");
}

export function reasoningLevelLabel(
  level: ReasoningLevel,
  provider: ReasoningLabelSource | undefined,
  effort?: Pick<ModelReasoningEffort, "label">,
  locale: string = getAppI18nLocale(),
): string {
  const raw =
    effort?.label ??
    provider?.reasoningLevels?.find((option) => option.id === level)?.label ??
    (isStandardReasoningLevel(level)
      ? STANDARD_REASONING_LABELS[level]
      : providerSpecificReasoningLabel(level));
  return localizeReasoningDisplayLabel(level, raw, locale);
}

const SHARED_LABEL_PREFIX_SEPARATOR = ": ";

export function reasoningLadderLabels(
  efforts: readonly Pick<ModelReasoningEffort, "reasoningEffort" | "label">[],
  provider: ReasoningLabelSource | undefined,
  locale: string = getAppI18nLocale(),
): string[] {
  const englishLabels = efforts.map((effort) =>
    reasoningLevelLabel(
      effort.reasoningEffort,
      provider,
      effort,
      DEFAULT_LOCALE,
    ),
  );
  const first = englishLabels[0];
  if (first === undefined || englishLabels.length < 2) {
    return englishLabels.map((label, index) => {
      const level = efforts[index]?.reasoningEffort;
      return level
        ? localizeReasoningDisplayLabel(level, label, locale)
        : label;
    });
  }
  const separatorIndex = first.indexOf(SHARED_LABEL_PREFIX_SEPARATOR);
  if (separatorIndex <= 0) {
    return englishLabels.map((label, index) => {
      const level = efforts[index]?.reasoningEffort;
      return level
        ? localizeReasoningDisplayLabel(level, label, locale)
        : label;
    });
  }
  const prefix = first.slice(
    0,
    separatorIndex + SHARED_LABEL_PREFIX_SEPARATOR.length,
  );
  const stripped = englishLabels.map((label, index) => {
    if (!label.startsWith(prefix)) {
      return "";
    }
    const rest = label.slice(prefix.length).trim();
    const level = efforts[index]?.reasoningEffort;
    if (
      level !== undefined &&
      isStandardReasoningLevel(level) &&
      rest.toLowerCase() === level
    ) {
      return localizeReasoningDisplayLabel(
        level,
        STANDARD_REASONING_LABELS[level],
        locale,
      );
    }
    return `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
  });
  return stripped.includes("") || new Set(stripped).size !== stripped.length
    ? englishLabels.map((label, index) => {
        const level = efforts[index]?.reasoningEffort;
        return level
          ? localizeReasoningDisplayLabel(level, label, locale)
          : label;
      })
    : stripped;
}
