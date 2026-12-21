import { useId, type ReactNode } from "react";
import { useIsCompactViewport } from "@bb/shared-ui/hooks/use-compact-viewport";
import { ListLoadingPlaceholder } from "@bb/shared-ui/list-loading-placeholder";
import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { cn } from "@bb/shared-ui/lib/utils";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { commandPaletteI18n } from "@/lib/command-palette/palette-i18n";
import { PaletteModeChip } from "./PaletteModeChip";
import { PALETTE_INPUT_CLASS, PaletteInputBand } from "./PaletteInputBand";
import { isImeComposing, isNonImeKey } from "@bb/shared-ui/lib/ime-keyboard";

export const THREAD_SEARCH_INPUT = {
  label: "Search threads",
  placeholder: "Search title, project, or message…",
};

export function getThreadSearchInput(locale: string = getAppI18nLocale()) {
  return {
    label: commandPaletteI18n.translate(locale, "searchThreadsLabel"),
    placeholder: commandPaletteI18n.translate(
      locale,
      "searchThreadsPlaceholder",
    ),
  };
}

export function threadSearchModeChip(
  onExit: () => void,
  isCompact: boolean,
  locale: string = getAppI18nLocale(),
) {
  return {
    icon: "Search" as const,
    label: commandPaletteI18n.translate(locale, "threadsModeLabel"),
    clearLabel: commandPaletteI18n.translate(locale, "returnToCommands"),
    onClear: onExit,
    hideShortcut: isCompact,
  };
}

export function PaletteStatusMessage({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 py-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

export function ThreadSearchPalettePlaceholder({
  query,
  onQueryChange,
  onExit,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  onExit: () => void;
}) {
  const { locale, t } = commandPaletteI18n.useTranslate();
  const inputCopy = getThreadSearchInput(locale);
  const listId = useId();
  const isCompact = useIsCompactViewport();
  return (
    <TooltipProvider>
      <PaletteInputBand>
        <PaletteModeChip {...threadSearchModeChip(onExit, isCompact, locale)} />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-label={inputCopy.label}
          autoComplete="off"
          spellCheck={false}
          className={cn(PALETTE_INPUT_CLASS, isCompact && "text-base")}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (
              isNonImeKey(event, "Escape") ||
              (event.key === "Backspace" && query.length === 0)
            ) {
              event.preventDefault();
              event.stopPropagation();
              onExit();
            }
          }}
          placeholder={inputCopy.placeholder}
          value={query}
        />
        <span aria-hidden className="w-8 shrink-0" />
      </PaletteInputBand>
      <div
        className="min-h-0 overflow-hidden rounded-b-[inherit] bg-background p-1"
        id={listId}
        role="listbox"
        aria-label={t("threadsModeLabel")}
      >
        <ListLoadingPlaceholder label={t("loadingThreads")} />
      </div>
    </TooltipProvider>
  );
}
