import {
  Component,
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { ExperimentalProviderIconProps } from "@get-bb/plugin-sdk/app";
import { Icon } from "@bb/shared-ui/icon";
import { cn } from "@bb/shared-ui/lib/utils";
import {
  getPluginSlotSnapshot,
  subscribePluginSlots,
  usePluginSlotKind,
} from "@/lib/plugin-slots";
import { useProviderIconColor } from "@/lib/provider-icon-color-preference";
import { createThemeTintStyle } from "@/lib/theme-tint";
import { ProfileIcon } from "@/components/pickers/ProfileIcon";
import { computeProviderProfileBadges } from "@/components/pickers/provider-profile-tabs";

const ProviderIconAncestors = createContext<readonly string[]>([]);

class ProviderIconErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

type Directory = NonNullable<ExperimentalProviderIconProps["profileProviders"]>;
const badgeCache = new WeakMap<
  Directory,
  {
    slots: ReturnType<typeof getPluginSlotSnapshot>["providerIcons"];
    badges: ReturnType<typeof computeProviderProfileBadges>;
  }
>();

function DirectoryIcon({
  providers,
  id,
  children,
}: {
  providers: Directory;
  id: string;
  children: ReactNode;
}) {
  const slots = usePluginSlotKind("providerIcons");
  let entry = badgeCache.get(providers);
  if (entry?.slots !== slots) {
    entry = {
      slots,
      badges: computeProviderProfileBadges(providers, undefined, slots),
    };
    badgeCache.set(providers, entry);
  }
  return <ProfileIcon badge={entry.badges.get(id)}>{children}</ProfileIcon>;
}

export function ProviderIcon({
  profileProviders,
  providerKind,
  provider,
  fallback = "Code",
  className,
  "aria-hidden": ariaHidden,
  "aria-label": ariaLabel,
}: ExperimentalProviderIconProps) {
  const { id: providerId, logoUrl, icon } = provider;
  const glyph = typeof icon === "string" ? icon : icon?.glyph;
  const iconColorMode = useProviderIconColor();
  const tintStyle =
    iconColorMode === "monochrome"
      ? undefined
      : createThemeTintStyle(provider.strings?.iconTint);
  const providerKey = `${providerKind}:${providerId}`;
  const ancestors = useContext(ProviderIconAncestors);
  const slot = useSyncExternalStore(
    subscribePluginSlots,
    () => {
      const icons = getPluginSlotSnapshot().providerIcons;
      return (
        icons.find(
          (entry) =>
            entry.providerKind === providerKind &&
            entry.providerId === providerId,
        ) ??
        icons.find(
          (entry) =>
            entry.providerKind === "all" && entry.providerId === providerId,
        )
      );
    },
    () => undefined,
  );
  const image =
    logoUrl == null
      ? undefined
      : `url("${logoUrl.replace(/["\\]/gu, "\\$&")}")`;
  const declared =
    image === undefined ? (
      <Icon
        name={glyph ?? fallback}
        fallback={fallback}
        className="size-full"
        aria-hidden="true"
      />
    ) : (
      <span
        data-provider-logo={logoUrl}
        className="inline-block size-full shrink-0 bg-current"
        style={{
          maskImage: image,
          WebkitMaskImage: image,
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
          maskSize: "contain",
          WebkitMaskSize: "contain",
        }}
      />
    );
  const CustomIcon = slot?.icon;
  const artwork = (
    <span
      data-provider-icon-color={iconColorMode}
      className={cn(
        "inline-flex size-6 min-h-0 min-w-0 shrink-0 items-center justify-center",
        tintStyle !== undefined && "bb-provider-tint",
        className,
      )}
      style={tintStyle}
      role={ariaLabel ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaHidden ?? (ariaLabel ? undefined : true)}
    >
      {slot !== undefined &&
      CustomIcon !== undefined &&
      !ancestors.includes(providerKey) ? (
        <ProviderIconAncestors.Provider value={[...ancestors, providerKey]}>
          <ProviderIconErrorBoundary
            key={`${slot.pluginId}:${slot.generation}:${providerKey}`}
            fallback={declared}
          >
            <CustomIcon className="size-full" />
          </ProviderIconErrorBoundary>
        </ProviderIconAncestors.Provider>
      ) : (
        declared
      )}
    </span>
  );
  return providerKind === "agent" && profileProviders ? (
    <DirectoryIcon providers={profileProviders} id={providerId}>
      {artwork}
    </DirectoryIcon>
  ) : (
    artwork
  );
}
