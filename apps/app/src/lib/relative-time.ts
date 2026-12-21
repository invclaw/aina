import { DEFAULT_LOCALE } from "@bb/domain";
import { createAppI18n } from "@/lib/i18n/create-namespace";

interface FormatRelativeTimeArgs {
  timestamp: number;
  now: number;
  locale?: string;
}

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const relativeTimeI18n = createAppI18n("relative-time", {
  en: {
    justNow: "just now",
  },
});

function formatLocalizedRelative(
  locale: string,
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
): string {
  return new Intl.RelativeTimeFormat(locale, {
    numeric: unit === "day" ? "auto" : "always",
    style: "short",
  }).format(value, unit);
}

export function formatRelativeTime({
  timestamp,
  now,
  locale = DEFAULT_LOCALE,
}: FormatRelativeTimeArgs): string {
  const diffMs = now - timestamp;
  if (diffMs < MINUTE_MS) {
    return relativeTimeI18n.translate(locale, "justNow");
  }
  if (locale === "en") {
    if (diffMs < HOUR_MS) {
      return `${Math.floor(diffMs / MINUTE_MS)}m ago`;
    }
    if (diffMs < DAY_MS) {
      return `${Math.floor(diffMs / HOUR_MS)}h ago`;
    }
    const days = Math.floor(diffMs / DAY_MS);
    if (days === 1) {
      return "Yesterday";
    }
    if (diffMs < WEEK_MS) {
      return `${days}d ago`;
    }
    if (diffMs < 5 * WEEK_MS) {
      return `${Math.floor(diffMs / WEEK_MS)}w ago`;
    }
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  }

  if (diffMs < HOUR_MS) {
    return formatLocalizedRelative(
      locale,
      -Math.floor(diffMs / MINUTE_MS),
      "minute",
    );
  }
  if (diffMs < DAY_MS) {
    return formatLocalizedRelative(
      locale,
      -Math.floor(diffMs / HOUR_MS),
      "hour",
    );
  }
  const days = Math.floor(diffMs / DAY_MS);
  if (days === 1) {
    return formatLocalizedRelative(locale, -1, "day");
  }
  if (diffMs < WEEK_MS) {
    return formatLocalizedRelative(locale, -days, "day");
  }
  if (diffMs < 5 * WEEK_MS) {
    return formatLocalizedRelative(
      locale,
      -Math.floor(diffMs / WEEK_MS),
      "week",
    );
  }
  return new Date(timestamp).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
  });
}

interface FormatScheduledTimeArgs {
  timestamp: number;
  now: number;
  locale?: string;
}

export function formatScheduledTime({
  timestamp,
  now,
  locale = DEFAULT_LOCALE,
}: FormatScheduledTimeArgs): string {
  const target = new Date(timestamp);
  const dateLocale = locale === "en" ? undefined : locale;
  const clock = target.toLocaleTimeString(dateLocale, {
    hour: "numeric",
    minute: "2-digit",
  });
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const startOfTarget = new Date(timestamp);
  startOfTarget.setHours(0, 0, 0, 0);
  const daysAhead = Math.round(
    (startOfTarget.getTime() - startOfToday.getTime()) / DAY_MS,
  );
  if (daysAhead === 0) {
    return clock;
  }
  if (daysAhead === 1) {
    if (locale === "en") {
      return `Tomorrow ${clock}`;
    }
    const tomorrow = formatLocalizedRelative(locale, 1, "day");
    return `${tomorrow} ${clock}`;
  }
  const date = target.toLocaleDateString(dateLocale, {
    month: "short",
    day: "numeric",
  });
  return `${date} ${clock}`;
}
