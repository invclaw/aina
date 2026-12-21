import { useMemo } from "react";
import { TooltipProvider } from "@bb/shared-ui/tooltip";
import { ShowcaseExampleCard } from "@/components/showcase-hero/ShowcaseArchetypeCards";
import { briefPrompt } from "@bb/client-core";
import {
  getLocalizedBrowseArchetypes,
  getLocalizedUtilityExamples,
  pluginsI18n,
} from "@/components/plugin/plugins-i18n";

export function BrowseArchetypeCards({
  onCreate,
}: {
  onCreate: (prompt: string) => void;
}) {
  const { locale, t } = pluginsI18n.useTranslate();
  const archetypes = useMemo(
    () => getLocalizedBrowseArchetypes(locale),
    [locale],
  );
  const utilities = useMemo(
    () => getLocalizedUtilityExamples(locale),
    [locale],
  );
  return (
    <TooltipProvider delayDuration={250}>
      <section>
        <h3 className="text-xs font-medium text-subtle-foreground">
          {t("startFromExample")}
        </h3>
        <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-2">
          {archetypes.map((archetype) => (
            <ShowcaseExampleCard
              key={archetype.id}
              icon={archetype.icon}
              title={archetype.title}
              description={archetype.hook}
              accentToken={archetype.accentToken}
              onClick={() => onCreate(briefPrompt(archetype))}
            />
          ))}
        </div>
        <h4 className="mt-5 text-2xs font-medium text-subtle-foreground">
          {t("exploreCapabilities")}
        </h4>
        <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-2">
          {utilities.map((example) => (
            <ShowcaseExampleCard
              key={example.id}
              icon={example.icon}
              title={example.label}
              description={
                "displayBrief" in example ? example.displayBrief : example.brief
              }
              tooltip={briefPrompt(example)}
              onClick={() => onCreate(briefPrompt(example))}
            />
          ))}
        </div>
      </section>
    </TooltipProvider>
  );
}
