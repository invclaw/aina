import { providerUsageI18n } from "./i18n.js";

export function usageBarColorClass(usedPercent: number): string {
  if (usedPercent >= 95) return "bg-destructive";
  if (usedPercent >= 80) return "bg-warning";
  return "bg-primary";
}

export function formatUsageReset(resetsAt: string | null): string | null {
  if (resetsAt === null) return null;
  const reset = new Date(resetsAt);
  if (Number.isNaN(reset.getTime())) return null;
  const locale = providerUsageI18n.getLocale();
  const diffMs = reset.getTime() - Date.now();
  if (diffMs <= 0) return providerUsageI18n.tFor(locale, "resettingNow");
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 60) {
    return providerUsageI18n.tFor(locale, "resetsInMin", { minutes });
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remainingMinutes = minutes % 60;
    return remainingMinutes === 0
      ? providerUsageI18n.tFor(locale, "resetsInHr", { hours })
      : providerUsageI18n.tFor(locale, "resetsInHrMin", {
          hours,
          minutes: remainingMinutes,
        });
  }
  const withinWeek = diffMs < 7 * 24 * 60 * 60_000;
  const formatted = reset.toLocaleString(locale === "en" ? undefined : locale, {
    weekday: withinWeek ? "short" : undefined,
    month: withinWeek ? undefined : "short",
    day: withinWeek ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return providerUsageI18n.tFor(locale, "resetsAt", { time: formatted });
}

export function formatUsdCents(
  cents: number,
  alwaysShowCents: boolean,
): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: alwaysShowCents || cents % 100 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}
