import {
  createSharedTranslator,
  getDocumentLocale,
} from "../../lib/document-locale.js";
import { localeCatalogs } from "./message-time-locales.js";

const messageTimeI18n = createSharedTranslator("shared-ui-message-time", {
  en: { todayAt: "Today, {time}" },
  ...localeCatalogs,
});

function formatMessageTime(
  date: Date,
  now: Date,
  locale: string,
  format: "short" | "day",
): string {
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  if (date.toDateString() === now.toDateString()) {
    const time = date.toLocaleTimeString(locale, clock);
    return format === "short"
      ? time
      : messageTimeI18n.translate(locale, "todayAt", { time });
  }
  return date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    ...clock,
  });
}

export function formatShortMessageTime(timestamp: number, now: Date): string {
  return formatMessageTime(
    new Date(timestamp),
    now,
    getDocumentLocale(),
    "short",
  );
}

export function formatDayMessageTime(timestamp: number, now: Date): string {
  return formatMessageTime(
    new Date(timestamp),
    now,
    getDocumentLocale(),
    "day",
  );
}

type MessageTimeProps = {
  timestamp: number;
  className?: string;
} & ({ label: string } | { format: "short" | "day"; now: Date });

export function MessageTime(props: MessageTimeProps) {
  const { locale } = messageTimeI18n.useTranslate();
  const date = new Date(props.timestamp);
  return (
    <time
      className={props.className}
      dateTime={date.toISOString()}
      title={date.toLocaleString(locale, {
        dateStyle: "full",
        timeStyle: "long",
      })}
    >
      {"label" in props
        ? props.label
        : formatMessageTime(date, props.now, locale, props.format)}
    </time>
  );
}
