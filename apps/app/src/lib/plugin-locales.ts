import { useEffect, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { DEFAULT_LOCALE, type PluginLocaleCatalog } from "@bb/domain";
import { pluginLocalesResponseSchema } from "@bb/server-contract";
import { pluginLocalesQueryKey } from "@/hooks/queries/query-keys";
import { useResolvedLocale } from "@/hooks/useAppLocale";
import { fetchWithAppSurface } from "@/lib/app-surface";

type PluginLocaleMap = Readonly<Record<string, PluginLocaleCatalog>>;
type Listener = () => void;

const EMPTY_PLUGIN_LOCALES: PluginLocaleMap = {};
const PLUGIN_LOCALES_STALE_TIME_MS = 60_000;

let pluginLocalesSnapshot: PluginLocaleMap = EMPTY_PLUGIN_LOCALES;
const listeners = new Set<Listener>();

function emitPluginLocales(next: PluginLocaleMap): void {
  if (next === pluginLocalesSnapshot) return;
  pluginLocalesSnapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribePluginLocales(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPluginLocalesSnapshot(): PluginLocaleMap {
  return pluginLocalesSnapshot;
}

export function getPluginLocaleCatalog(
  pluginId: string,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): PluginLocaleCatalog | undefined {
  return catalogs[pluginId];
}

export function usePluginLocalesMap(): PluginLocaleMap {
  return useSyncExternalStore(
    subscribePluginLocales,
    getPluginLocalesSnapshot,
    () => EMPTY_PLUGIN_LOCALES,
  );
}

export function usePluginLocaleCatalog(
  pluginId: string,
): PluginLocaleCatalog | undefined {
  const catalogs = usePluginLocalesMap();
  return catalogs[pluginId];
}

export function localizePluginDisplayName(
  pluginId: string,
  fallbackName: string,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): string {
  return catalogs[pluginId]?.manifest?.name ?? fallbackName;
}

export function localizePluginDescription(
  pluginId: string,
  fallbackDescription: string | null | undefined,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): string | null | undefined {
  if (!fallbackDescription) return fallbackDescription;
  return catalogs[pluginId]?.manifest?.description ?? fallbackDescription;
}

export function localizePluginCommandTitle(
  pluginId: string,
  commandId: string,
  fallbackTitle: string,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): string {
  return catalogs[pluginId]?.commands?.[commandId]?.title ?? fallbackTitle;
}

export function localizePluginSidebarFooterLabel(
  pluginId: string,
  itemId: string,
  fallbackLabel: string,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): string {
  const entry = catalogs[pluginId]?.sidebarFooter?.[itemId];
  return entry?.label ?? entry?.title ?? fallbackLabel;
}

export function localizePluginNavPanelTitle(
  pluginId: string,
  panelId: string,
  fallbackTitle: string,
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): string {
  const entry = catalogs[pluginId]?.navPanels?.[panelId];
  return entry?.title ?? entry?.label ?? fallbackTitle;
}

export function localizePluginSettingStrings(
  pluginId: string,
  settingKey: string,
  fallback: {
    label: string;
    description?: string;
    optionLabels?: Record<string, string>;
  },
  catalogs: PluginLocaleMap = pluginLocalesSnapshot,
): {
  label: string;
  description?: string;
  optionLabels?: Record<string, string>;
} {
  const entry = catalogs[pluginId]?.settings?.[settingKey];
  if (entry === undefined) return fallback;
  const optionLabels =
    fallback.optionLabels !== undefined || entry.optionLabels !== undefined
      ? { ...fallback.optionLabels, ...entry.optionLabels }
      : undefined;
  return {
    label: entry.label ?? fallback.label,
    ...(entry.description !== undefined || fallback.description !== undefined
      ? { description: entry.description ?? fallback.description }
      : {}),
    ...(optionLabels === undefined ? {} : { optionLabels }),
  };
}

async function fetchPluginLocales(
  locale: string,
  signal?: AbortSignal,
): Promise<PluginLocaleMap> {
  const response = await fetchWithAppSurface(
    `/api/v1/plugins/locales?locale=${encodeURIComponent(locale)}`,
    { signal },
  );
  if (!response.ok) return EMPTY_PLUGIN_LOCALES;
  const json: unknown = await response.json();
  const parsed = pluginLocalesResponseSchema.safeParse(json);
  return parsed.success ? parsed.data.plugins : EMPTY_PLUGIN_LOCALES;
}

export function usePluginLocalesSync(): void {
  const locale = useResolvedLocale();
  const enabled = locale !== DEFAULT_LOCALE;
  const query = useQuery({
    queryKey: pluginLocalesQueryKey(locale),
    queryFn: ({ signal }) => fetchPluginLocales(locale, signal),
    enabled,
    staleTime: PLUGIN_LOCALES_STALE_TIME_MS,
  });

  const catalogs = enabled ? query.data : undefined;
  useEffect(() => {
    emitPluginLocales(catalogs ?? EMPTY_PLUGIN_LOCALES);
  }, [catalogs]);
}

export function setPluginLocalesForTest(next: PluginLocaleMap): void {
  emitPluginLocales(next);
}

export function resetPluginLocalesForTest(): void {
  emitPluginLocales(EMPTY_PLUGIN_LOCALES);
}
