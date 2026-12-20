import { localeCatalogs } from "./thread-list-empty-state-locales.js";
import { createSharedTranslator } from "../../lib/document-locale";
import { EmptyState } from "./empty-state";

const messages = createSharedTranslator("shared-ui-thread-list-empty-state", {
  en: { noThreads: "No threads" },
  ...localeCatalogs,
});

export const NO_THREADS_MESSAGE = messages.catalog.en.noThreads;

export function ThreadListEmptyState({
  message,
  showIcon = true,
  className,
}: {
  message?: string;
  showIcon?: boolean;
  className?: string;
}) {
  const { t } = messages.useTranslate();
  const resolvedMessage =
    message === undefined || message === NO_THREADS_MESSAGE
      ? t("noThreads")
      : message;
  return (
    <EmptyState
      message={resolvedMessage}
      icon={showIcon ? "MessageSquare" : undefined}
      className={className}
      iconClassName="size-3.5 text-subtle-foreground/50"
      messageClassName="text-xs leading-4 text-subtle-foreground/60"
    />
  );
}
