import type { ReactNode } from "react";
import {
  createProviderProfileTintStyle,
  type ProfileBadge,
} from "./provider-profile-tabs";

export function ProfileIcon({
  badge,
  children,
}: {
  badge: ProfileBadge | undefined;
  children: ReactNode;
}) {
  if (!badge) return children;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center">
      {children}
      <span
        aria-hidden="true"
        className="bb-tint pointer-events-none absolute -right-1 -bottom-1 flex h-3 min-w-3 items-center justify-center rounded-[4px] px-px text-2xs leading-none font-semibold tracking-tight"
        style={{
          ...createProviderProfileTintStyle(badge.hue),
          backgroundColor:
            "color-mix(in oklab, currentColor 16%, var(--background))",
        }}
      >
        {badge.text}
      </span>
    </span>
  );
}
