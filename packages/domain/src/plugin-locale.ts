import { z } from "zod";

export const PLUGIN_LOCALE_TAG_PATTERN =
  /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u;

export const MAX_PLUGIN_LOCALE_BYTES = 128 * 1024;

const nonEmptyTrimmedString = z.string().trim().min(1);

export const pluginLocaleManifestSchema = z
  .object({
    name: nonEmptyTrimmedString.optional(),
    description: nonEmptyTrimmedString.optional(),
  })
  .strict();

export const pluginLocaleThemeSchema = z
  .object({
    name: nonEmptyTrimmedString.optional(),
    description: nonEmptyTrimmedString.optional(),
  })
  .strict();

export const pluginLocaleCommandSchema = z
  .object({
    title: nonEmptyTrimmedString,
  })
  .strict();

export const pluginLocaleSettingSchema = z
  .object({
    label: nonEmptyTrimmedString.optional(),
    description: nonEmptyTrimmedString.optional(),
    optionLabels: z.record(z.string(), nonEmptyTrimmedString).optional(),
  })
  .strict();

export const pluginLocaleSlotSchema = z
  .object({
    label: nonEmptyTrimmedString.optional(),
    title: nonEmptyTrimmedString.optional(),
  })
  .strict();

export const pluginLocaleCatalogSchema = z
  .object({
    manifest: pluginLocaleManifestSchema.optional(),
    themes: z.record(z.string().min(1), pluginLocaleThemeSchema).optional(),
    commands: z.record(z.string().min(1), pluginLocaleCommandSchema).optional(),
    settings: z.record(z.string().min(1), pluginLocaleSettingSchema).optional(),
    navPanels: z.record(z.string().min(1), pluginLocaleSlotSchema).optional(),
    sidebarFooter: z
      .record(z.string().min(1), pluginLocaleSlotSchema)
      .optional(),
  })
  .strict();

export type PluginLocaleManifest = z.infer<typeof pluginLocaleManifestSchema>;
export type PluginLocaleTheme = z.infer<typeof pluginLocaleThemeSchema>;
export type PluginLocaleCommand = z.infer<typeof pluginLocaleCommandSchema>;
export type PluginLocaleSetting = z.infer<typeof pluginLocaleSettingSchema>;
export type PluginLocaleSlot = z.infer<typeof pluginLocaleSlotSchema>;
export type PluginLocaleCatalog = z.infer<typeof pluginLocaleCatalogSchema>;

export function isValidPluginLocaleTag(value: string): boolean {
  return PLUGIN_LOCALE_TAG_PATTERN.test(value);
}

export function normalizePluginLocaleTag(raw: string): string | null {
  const cleaned = raw.trim().replaceAll("_", "-");
  if (!isValidPluginLocaleTag(cleaned)) return null;
  const parts = cleaned.split("-");
  const normalized = parts.map((part, index) => {
    if (index === 0) return part.toLowerCase();
    if (part.length === 4 && /^[A-Za-z]{4}$/u.test(part)) {
      return `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`;
    }
    if (part.length === 2 && /^[A-Za-z]{2}$/u.test(part)) {
      return part.toUpperCase();
    }
    return part.toLowerCase();
  });
  return normalized.join("-");
}

const TRADITIONAL_CHINESE_REGIONS = new Set(["TW", "HK", "MO"]);
const SIMPLIFIED_CHINESE_REGIONS = new Set(["CN", "SG", "MY"]);

export function resolvePluginLocaleCandidates(
  rawLocale: string,
): readonly string[] {
  const normalized = normalizePluginLocaleTag(rawLocale);
  if (normalized === null) return [];
  const parts = normalized.split("-");
  const candidates: string[] = [];
  const add = (tag: string) => {
    if (!candidates.includes(tag)) candidates.push(tag);
  };
  const primary = parts[0]!;
  add(primary);
  if (primary === "zh") {
    const hasScript = parts.some((part) => part === "Hans" || part === "Hant");
    if (!hasScript && parts.length >= 2) {
      const region = parts[1]!;
      if (TRADITIONAL_CHINESE_REGIONS.has(region)) {
        add("zh-Hant");
      } else if (SIMPLIFIED_CHINESE_REGIONS.has(region)) {
        add("zh-Hans");
      }
    }
  }
  for (let i = 2; i <= parts.length; i += 1) {
    add(parts.slice(0, i).join("-"));
  }
  return candidates;
}

export function mergePluginLocaleCatalogs(
  base: PluginLocaleCatalog | undefined,
  override: PluginLocaleCatalog,
): PluginLocaleCatalog {
  if (base === undefined) return override;
  const manifest =
    base.manifest !== undefined || override.manifest !== undefined
      ? { ...base.manifest, ...override.manifest }
      : undefined;
  const themes =
    base.themes !== undefined || override.themes !== undefined
      ? {
          ...base.themes,
          ...Object.fromEntries(
            Object.entries(override.themes ?? {}).map(([key, value]) => [
              key,
              { ...base.themes?.[key], ...value },
            ]),
          ),
        }
      : undefined;
  const commands =
    base.commands !== undefined || override.commands !== undefined
      ? { ...base.commands, ...override.commands }
      : undefined;
  const settings =
    base.settings !== undefined || override.settings !== undefined
      ? {
          ...base.settings,
          ...Object.fromEntries(
            Object.entries(override.settings ?? {}).map(([key, value]) => {
              const prev = base.settings?.[key];
              const optionLabels =
                prev?.optionLabels !== undefined ||
                value.optionLabels !== undefined
                  ? { ...prev?.optionLabels, ...value.optionLabels }
                  : undefined;
              return [
                key,
                {
                  ...prev,
                  ...value,
                  ...(optionLabels === undefined ? {} : { optionLabels }),
                },
              ];
            }),
          ),
        }
      : undefined;

  const navPanels =
    base.navPanels !== undefined || override.navPanels !== undefined
      ? {
          ...base.navPanels,
          ...Object.fromEntries(
            Object.entries(override.navPanels ?? {}).map(([key, value]) => [
              key,
              { ...base.navPanels?.[key], ...value },
            ]),
          ),
        }
      : undefined;
  const sidebarFooter =
    base.sidebarFooter !== undefined || override.sidebarFooter !== undefined
      ? {
          ...base.sidebarFooter,
          ...Object.fromEntries(
            Object.entries(override.sidebarFooter ?? {}).map(([key, value]) => [
              key,
              { ...base.sidebarFooter?.[key], ...value },
            ]),
          ),
        }
      : undefined;

  return {
    ...(manifest === undefined ? {} : { manifest }),
    ...(themes === undefined ? {} : { themes }),
    ...(commands === undefined ? {} : { commands }),
    ...(settings === undefined ? {} : { settings }),
    ...(navPanels === undefined ? {} : { navPanels }),
    ...(sidebarFooter === undefined ? {} : { sidebarFooter }),
  };
}
