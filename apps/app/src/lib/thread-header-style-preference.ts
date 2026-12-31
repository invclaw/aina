import { useAtomValue } from "jotai";
import {
  threadHeaderStylePreferenceSchema,
  type ThreadHeaderStylePreference,
} from "@bb/domain";
import { createSyncedPreferenceAtom } from "./ui-preferences/synced-preference-atom";

export const THREAD_HEADER_STYLE_STORAGE_KEY = "bb.threadHeaderStyle";

function readCachedThreadHeaderStyle(): ThreadHeaderStylePreference | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(THREAD_HEADER_STYLE_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = threadHeaderStylePreferenceSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function writeCachedThreadHeaderStyle(
  value: ThreadHeaderStylePreference,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THREAD_HEADER_STYLE_STORAGE_KEY, value);
  } catch {
    return;
  }
}

export const threadHeaderStyleAtom = createSyncedPreferenceAtom(
  "threadHeader.style",
  {
    read: readCachedThreadHeaderStyle,
    write: writeCachedThreadHeaderStyle,
  },
);

export function useThreadHeaderStyle(): ThreadHeaderStylePreference {
  return useAtomValue(threadHeaderStyleAtom);
}
