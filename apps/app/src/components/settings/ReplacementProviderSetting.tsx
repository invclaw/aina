import {
  AUTOMATIC_REPLACEMENT_PROVIDER,
  BUILT_IN_REPLACEMENT_PROVIDER,
  effectiveReplacementPreference,
  findAutomaticReplacement,
  replacementProviderKey,
  type ExclusiveRule,
} from "@/lib/plugin-replacement-preference";
import { useBbPluginIds } from "@/lib/plugin-slots";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import {
  ChoiceDropdownSetting,
  type ChoiceDropdownOption,
} from "@bb/shared-ui/settings-choice-dropdown";

interface ReplacementProviderSlot {
  pluginId: string;
  id: string;
  title: string;
  description?: string;
}

export interface BuiltInChoice {
  title: string;
  description: string;
}

const replacementProviderI18n = createAppI18n(
  "components-settings-replacement-provider-setting",
  {
    en: {
      notChosenTitle: "Not chosen",
      notChosenDesc:
        "Shows a plugin picker in the message, with the directive text, until you pick a plugin.",
      automaticTitle: "Automatic",
      choosesBuiltin: "Chooses {name}.",
      choosesProvider: "Chooses {title} ({source}).",
      fromBb: "from aina",
      bundledTitle: "{title} (from aina)",
      fromPlugin: "From the {pluginId} plugin.",
      pluginWithDesc: "{pluginId} plugin. {description}",
    },
  },
);

export function ReplacementProviderSetting({
  anchor,
  label,
  description,
  triggerAriaLabel,
  builtIn,
  rule,
  slots,
  value,
  onSelect,
}: {
  anchor?: string;
  label: string;
  description: string | null;
  triggerAriaLabel: string;
  builtIn: BuiltInChoice | null;
  rule: ExclusiveRule;
  slots: readonly ReplacementProviderSlot[];
  value: string;
  onSelect: (value: string) => void;
}) {
  const { t } = replacementProviderI18n.useTranslate();
  const bbPluginIds = useBbPluginIds();
  const isBundled = (slot: ReplacementProviderSlot) =>
    bbPluginIds.has(slot.pluginId);
  const automaticProvider =
    rule.automatic === "ranked"
      ? findAutomaticReplacement(slots, bbPluginIds)
      : undefined;
  if (slots.length === 0) return null;
  const automaticOption: ChoiceDropdownOption =
    rule.automatic === "none"
      ? {
          key: AUTOMATIC_REPLACEMENT_PROVIDER,
          title: t("notChosenTitle"),
          description: t("notChosenDesc"),
        }
      : {
          key: AUTOMATIC_REPLACEMENT_PROVIDER,
          title: t("automaticTitle"),
          description:
            automaticProvider === undefined
              ? t("choosesBuiltin", { name: builtIn?.title ?? "aina" })
              : t("choosesProvider", {
                  title: automaticProvider.title,
                  source: isBundled(automaticProvider)
                    ? t("fromBb")
                    : automaticProvider.pluginId,
                }),
        };
  const sharedTitles = new Set(
    slots
      .filter((slot, index) =>
        slots.some(
          (other, otherIndex) =>
            otherIndex !== index && other.title === slot.title,
        ),
      )
      .map((slot) => slot.title),
  );
  const titleOf = (slot: ReplacementProviderSlot) =>
    sharedTitles.has(slot.title)
      ? `${slot.title} (${slot.pluginId})`
      : slot.title;
  const optionFor = (slot: ReplacementProviderSlot): ChoiceDropdownOption =>
    isBundled(slot)
      ? {
          key: replacementProviderKey(slot),
          title: t("bundledTitle", { title: titleOf(slot) }),
          description:
            slot.description ?? t("fromPlugin", { pluginId: slot.pluginId }),
        }
      : {
          key: replacementProviderKey(slot),
          title: titleOf(slot),
          description:
            slot.description === undefined
              ? t("fromPlugin", { pluginId: slot.pluginId })
              : t("pluginWithDesc", {
                  pluginId: slot.pluginId,
                  description: slot.description,
                }),
        };
  const options = [
    automaticOption,
    ...slots.filter((slot) => !isBundled(slot)).map(optionFor),
    ...slots.filter(isBundled).map(optionFor),
    ...(rule.builtin && builtIn !== null
      ? [{ key: BUILT_IN_REPLACEMENT_PROVIDER, ...builtIn }]
      : []),
  ];
  const effective = effectiveReplacementPreference(slots, value, rule);
  const selected =
    options.find((option) => option.key === effective) ?? automaticOption;

  return (
    <ChoiceDropdownSetting
      anchor={anchor}
      label={label}
      description={description}
      triggerAriaLabel={triggerAriaLabel}
      options={options}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
