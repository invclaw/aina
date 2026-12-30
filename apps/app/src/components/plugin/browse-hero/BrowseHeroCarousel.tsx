import { useMemo } from "react";
import type { IconName } from "@bb/shared-ui/icon";
import { CREATE_PLUGIN_PROMPT } from "@bb/client-core";
import {
  ShowcaseHeroCarousel,
  type ShowcaseHeroComposerConfig,
  type ShowcaseHeroCopy,
} from "@/components/showcase-hero/ShowcaseHeroCarousel";
import {
  getLocalizedBrowseArchetypes,
  pluginsI18n,
} from "@/components/plugin/plugins-i18n";
import { MINI_APP_SCENES } from "./MiniAppScenes";

const PLUGIN_RAIL: readonly IconName[] = [
  "MessageSquare",
  "Folder",
  "ListTodo",
];

interface BrowseHeroCarouselProps {
  initialIndex?: number;
  autoplay?: boolean;
  composerDisabled?: boolean;
  openRequest?: React.ComponentProps<
    typeof ShowcaseHeroCarousel
  >["openRequest"];
  onComposingChange?: (composing: boolean) => void;
}

export function BrowseHeroCarousel({
  initialIndex = 0,
  autoplay = true,
  composerDisabled = false,
  openRequest = null,
  onComposingChange,
}: BrowseHeroCarouselProps) {
  const { locale, t } = pluginsI18n.useTranslate();
  const archetypes = useMemo(
    () => getLocalizedBrowseArchetypes(locale),
    [locale],
  );
  const copy = useMemo<ShowcaseHeroCopy>(
    () => ({
      ariaLabel: t("heroAriaLabel"),
      headlineLead: t("heroHeadlineLead"),
      composingNoun: t("heroComposingNoun"),
      description: t("browseDescription"),
      tablistLabel: t("heroTablistLabel"),
      frameTitlePrefix: "aina — ",
      frameBadge: t("heroFrameBadge"),
    }),
    [t],
  );
  const composer = useMemo<ShowcaseHeroComposerConfig>(
    () => ({
      promptPrefix: CREATE_PLUGIN_PROMPT,
      placeholder: t("heroComposerPlaceholder"),
      draftKey: "plugins-browse-hero",
    }),
    [t],
  );
  return (
    <ShowcaseHeroCarousel
      archetypes={archetypes}
      scenes={MINI_APP_SCENES}
      copy={copy}
      composer={composer}
      rail={PLUGIN_RAIL}
      initialIndex={initialIndex}
      autoplay={autoplay}
      composerDisabled={composerDisabled}
      openRequest={openRequest}
      onComposingChange={onComposingChange}
    />
  );
}
