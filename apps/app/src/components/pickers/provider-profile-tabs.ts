import { createThemeTintStyle, type ThemeTintStyle } from "@/lib/theme-tint";

export interface ProviderProfileTabDescriptor {
  readonly id: string;
  readonly displayName: string;
  readonly pluginId?: string | null;
  readonly logoUrl?: string | null;
  readonly icon?: { readonly glyph: string } | null;
}

export interface ProviderProfileIconSlot {
  readonly providerKind: "agent" | "environment" | "machine" | "all";
  readonly providerId: string;
  readonly icon?: unknown;
}

const MIN_HUE_SEPARATION_DEGREES = 45;
const GOLDEN_ANGLE_STEP_DEGREES = 137;
const MAX_HUE_STEP_ATTEMPTS = 24;

function normalizeLogoKey(logoUrl: string): string {
  try {
    return new URL(logoUrl, "http://bb.local").pathname;
  } catch {
    return logoUrl.split("?")[0] ?? logoUrl;
  }
}

function findMatchingIconSlot(
  slots: readonly ProviderProfileIconSlot[],
  providerId: string,
): ProviderProfileIconSlot | undefined {
  return (
    slots.find(
      (entry) =>
        entry.providerKind === "agent" && entry.providerId === providerId,
    ) ??
    slots.find(
      (entry) =>
        entry.providerKind === "all" && entry.providerId === providerId,
    )
  );
}

function hashProviderIdToHue(providerId: string): number {
  let hash = 0;
  for (const char of providerId) {
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  }
  return hash % 360;
}

function circularHueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b);
  return Math.min(diff, 360 - diff);
}

export function computeProviderProfileHues(
  providers: readonly ProviderProfileTabDescriptor[],
  visibleProviderIds?: ReadonlySet<string>,
  customIconSlots: readonly ProviderProfileIconSlot[] = [],
): Map<string, number> {
  const slotComponentIds = new Map<unknown, number>();
  const groups = new Map<string, ProviderProfileTabDescriptor[]>();

  for (const provider of providers) {
    const slot = findMatchingIconSlot(customIconSlots, provider.id);
    let key: string;
    if (slot?.icon !== undefined) {
      let componentId = slotComponentIds.get(slot.icon);
      if (componentId === undefined) {
        componentId = slotComponentIds.size;
        slotComponentIds.set(slot.icon, componentId);
      }
      key = `slot:${componentId}`;
    } else if (provider.logoUrl != null && provider.logoUrl.length > 0) {
      key = `${provider.pluginId ?? ""}:logo:${normalizeLogoKey(provider.logoUrl)}`;
    } else if (provider.icon?.glyph) {
      key = `${provider.pluginId ?? ""}:glyph:${provider.icon.glyph}`;
    } else {
      const baseName =
        provider.displayName.split(" · ")[0] ?? provider.displayName;
      key = `${provider.pluginId ?? ""}:name:${baseName}`;
    }
    const group = groups.get(key) ?? [];
    group.push(provider);
    groups.set(key, group);
  }

  const hues = new Map<string, number>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const visibleCount =
      visibleProviderIds === undefined
        ? group.length
        : group.filter((provider) => visibleProviderIds.has(provider.id))
            .length;
    if (visibleCount < 2) continue;

    const assigned = new Map<string, number>();
    const used: number[] = [];
    for (const provider of [...group].sort((a, b) =>
      a.id.localeCompare(b.id),
    )) {
      let hue = hashProviderIdToHue(provider.id);
      for (
        let attempt = 0;
        attempt < MAX_HUE_STEP_ATTEMPTS &&
        used.some(
          (other) =>
            circularHueDistance(hue, other) < MIN_HUE_SEPARATION_DEGREES,
        );
        attempt += 1
      ) {
        hue = (hue + GOLDEN_ANGLE_STEP_DEGREES) % 360;
      }
      used.push(hue);
      assigned.set(provider.id, hue);
    }

    for (const [providerId, hue] of assigned) {
      if (
        visibleProviderIds === undefined ||
        visibleProviderIds.has(providerId)
      ) {
        hues.set(providerId, hue);
      }
    }
  }
  return hues;
}

export function createProviderProfileTintStyle(
  hue: number | undefined,
): ThemeTintStyle | undefined {
  if (hue === undefined) return undefined;
  return createThemeTintStyle({
    light: `oklch(0.48 0.17 ${hue})`,
    dark: `oklch(0.78 0.14 ${hue})`,
  });
}
