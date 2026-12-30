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

export interface ProfileBadge {
  text: string;
  hue: number;
}

function profileLabels(group: readonly ProviderProfileTabDescriptor[]) {
  const names = group.map(({ displayName }) => {
    const name = displayName.split(" · ").at(-1)?.trim() || displayName;
    return (
      name.match(/\d{1,2}$/u)?.[0] ??
      (name.toUpperCase().match(/[\p{L}\p{N}]/gu) ?? []).join("")
    );
  });
  const used = new Set<string>();
  let next = 1;
  return names.map((name) => {
    const [first, second] = Array.from(name);
    const duplicate =
      first && names.some((other) => other !== name && other.startsWith(first));
    let text =
      duplicate && second && /^[A-Z]$/u.test(first) ? first + second : first;
    if (/^\d+$/u.test(name)) text = name;
    if (!text || used.has(text)) {
      while (used.has(String(next)) || names.includes(String(next))) next++;
      text = String(next++);
    }
    used.add(text);
    return text;
  });
}

export function computeProviderProfileBadges(
  providers: readonly ProviderProfileTabDescriptor[],
  visibleProviderIds?: ReadonlySet<string>,
  customIconSlots: readonly ProviderProfileIconSlot[] = [],
): Map<string, ProfileBadge> {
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
    } else if (provider.logoUrl) {
      const path = normalizeLogoKey(provider.logoUrl);
      const baseName = provider.displayName.split(" · ")[0];
      key =
        provider.pluginId && path.startsWith("/api/v1/system/providers/")
          ? `${provider.pluginId}:name:${baseName}`
          : `${provider.pluginId ?? ""}:logo:${path}`;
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

  const badges = new Map<string, ProfileBadge>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const visibleCount =
      visibleProviderIds === undefined
        ? group.length
        : group.filter((provider) => visibleProviderIds.has(provider.id))
            .length;
    if (visibleCount < 2) continue;

    const sorted = group
      .filter(
        ({ displayName, pluginId }) =>
          displayName.includes(" · ") ||
          !group.some(
            (other) =>
              other.pluginId === pluginId &&
              other.displayName.startsWith(`${displayName} · `),
          ),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
    const labels = profileLabels(sorted);
    const used: number[] = [];
    for (const [index, provider] of sorted.entries()) {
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
      if (!visibleProviderIds || visibleProviderIds.has(provider.id)) {
        badges.set(provider.id, { hue, text: labels[index]! });
      }
    }
  }
  return badges;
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
