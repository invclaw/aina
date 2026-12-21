import { getAppI18nLocale } from "@/lib/i18n/create-namespace";
import { atomWithStorage } from "jotai/utils";
import { createJsonLocalStorage } from "@/lib/browser-storage";
import { commandPaletteI18n } from "./palette-i18n";
import { createThreadArchiveFilterAtom } from "@/lib/thread-lifecycle-filter";

export const paletteThreadLifecyclesAtom = createThreadArchiveFilterAtom(
  "bb.palette.threadArchiveFilter",
);

export const PALETTE_THREAD_SORT_OPTIONS = [
  { value: "relevance", label: "Relevance" },
  { value: "updated", label: "Updated at" },
  { value: "created", label: "Created at" },
] as const;

export function getLocalizedPaletteThreadSortOptions(
  locale: string = getAppI18nLocale(),
) {
  return [
    {
      value: "relevance" as const,
      label: commandPaletteI18n.translate(locale, "relevance"),
    },
    {
      value: "updated" as const,
      label: commandPaletteI18n.translate(locale, "updatedAt"),
    },
    {
      value: "created" as const,
      label: commandPaletteI18n.translate(locale, "createdAt"),
    },
  ];
}

export type PaletteThreadSort =
  (typeof PALETTE_THREAD_SORT_OPTIONS)[number]["value"];

function isPaletteThreadSort(value: unknown): value is PaletteThreadSort {
  return PALETTE_THREAD_SORT_OPTIONS.some((option) => option.value === value);
}

export const paletteThreadSortAtom = atomWithStorage<PaletteThreadSort>(
  "bb.palette.threadSort",
  "relevance",
  createJsonLocalStorage(isPaletteThreadSort),
  { getOnInit: true },
);

export type PaletteThreadSortDirection = "ascending" | "descending";

function isPaletteThreadSortDirection(
  value: unknown,
): value is PaletteThreadSortDirection {
  return value === "ascending" || value === "descending";
}

export const paletteThreadSortDirectionAtom =
  atomWithStorage<PaletteThreadSortDirection>(
    "bb.palette.threadSortDirection",
    "descending",
    createJsonLocalStorage(isPaletteThreadSortDirection),
    { getOnInit: true },
  );
