import { Switch } from "@bb/shared-ui/switch";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { useAtom } from "jotai";
import { SettingsWithControl } from "@bb/shared-ui/settings-section";
import { dimInactiveSplitsAtom } from "@/lib/split-layout/atoms";

const SPLIT_DIMMING_SETTING_ANCHOR = "Fade inactive splits";

const splitDimmingI18n = createAppI18n(
  "components-settings-split-dimming-setting",
  {
    en: {
      label: "Fade inactive splits",
      description: "Fade out splits that do not have focus.",
    },
  },
);

export function SplitDimmingSetting() {
  const { t } = splitDimmingI18n.useTranslate();
  const [dimsInactiveSplits, setDimsInactiveSplits] = useAtom(
    dimInactiveSplitsAtom,
  );
  const label = t("label");

  return (
    <SettingsWithControl
      anchor={SPLIT_DIMMING_SETTING_ANCHOR}
      label={label}
      description={t("description")}
    >
      <Switch
        checked={dimsInactiveSplits}
        onCheckedChange={setDimsInactiveSplits}
        aria-label={label}
      />
    </SettingsWithControl>
  );
}
