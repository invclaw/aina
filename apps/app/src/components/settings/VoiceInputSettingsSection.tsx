import { useState, type ReactNode } from "react";
import { Button } from "@bb/shared-ui/button";
import { ActivityMotion } from "@bb/shared-ui/activity-motion";
import { Icon } from "@bb/shared-ui/icon";
import { createAppI18n } from "@/lib/i18n/create-namespace";
import { Popover, PopoverTrigger } from "@bb/shared-ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@bb/shared-ui/tooltip";
import {
  SettingsSection,
  SettingsWithControl,
} from "@bb/shared-ui/settings-section";
import {
  useAudioInputDevices,
  type AudioInputDeviceOption,
} from "@/hooks/useAudioInputDevices";
import {
  useAudioInputDevicePreferenceValue,
  type PreferredAudioInputDeviceId,
} from "@/lib/audio-input-device-preference";
import { MicrophonePreferencesSplit } from "@/components/promptbox/MicrophonePreferencesSplit";
import { MicrophonePreferencesPopoverContent } from "@/components/promptbox/MicrophonePreferencesPopoverContent";
import { SETTINGS_DROPDOWN_TRIGGER_CLASS } from "./settings-dropdown";

interface VoiceInputSettingsSectionContentProps {
  devices: readonly AudioInputDeviceOption[];
  errorMessage: string | null;
  isLoading: boolean;
  isSupported: boolean;
  onRefresh: (requestPermission: boolean) => void;
  preferredDeviceId: PreferredAudioInputDeviceId;
}

const MICROPHONE_SETTING_ANCHOR = "Microphone";

const voiceInputI18n = createAppI18n(
  "components-settings-voice-input-settings-section",
  {
    en: {
      sectionTitle: "Voice input",
      microphoneLabel: "Microphone",
      systemDefault: "System default",
      unsupported: "Unsupported",
      notExposed: "This browser does not expose microphone devices.",
      loadingMicsDesc: "Loading microphones.",
      checkAccessLink: "Check microphone access",
      checkAccessSuffix: "to see available devices.",
      disconnectedDesc:
        "Preferred microphone is disconnected. Using another input until it reconnects.",
      readyDesc: "Used for prompt voice input.",
      loadingMicsAria: "Loading microphones",
      loadMicsAria: "Load microphones",
    },
  },
);

export function VoiceInputSettingsSectionContent({
  devices,
  errorMessage,
  isLoading,
  isSupported,
  onRefresh,
  preferredDeviceId,
}: VoiceInputSettingsSectionContentProps) {
  const { t } = voiceInputI18n.useTranslate();
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const systemDefaultLabel = t("systemDefault");
  const triggerLabel = !isSupported
    ? t("unsupported")
    : preferredDeviceId === null
      ? systemDefaultLabel
      : (devices.find((device) => device.deviceId === preferredDeviceId)
          ?.label ?? systemDefaultLabel);
  const microphoneLabel = t("microphoneLabel");

  let description: ReactNode;
  if (!isSupported) {
    description = t("notExposed");
  } else if (isLoading) {
    description = t("loadingMicsDesc");
  } else if (errorMessage !== null) {
    description = errorMessage;
  } else if (devices.length === 0) {
    description = (
      <>
        <button
          type="button"
          className="rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => onRefresh(true)}
        >
          {t("checkAccessLink")}
        </button>{" "}
        {t("checkAccessSuffix")}
      </>
    );
  } else if (
    preferredDeviceId !== null &&
    devices.every((device) => device.deviceId !== preferredDeviceId)
  ) {
    description = t("disconnectedDesc");
  } else {
    description = t("readyDesc");
  }

  return (
    <SettingsSection
      anchor="Voice input"
      title={t("sectionTitle")}
      actionPlacement="inline"
      action={
        <Tooltip delayDuration={300} disableHoverableContent>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground hover:text-foreground"
              disabled={!isSupported || isLoading}
              onClick={() => onRefresh(true)}
              aria-label={isLoading ? t("loadingMicsAria") : t("loadMicsAria")}
            >
              <ActivityMotion
                motion="spin"
                active={isLoading}
                icon="RotateCcw"
                iconClassName="size-3.5"
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t("loadMicsAria")}</TooltipContent>
        </Tooltip>
      }
    >
      <SettingsWithControl
        anchor={MICROPHONE_SETTING_ANCHOR}
        label={microphoneLabel}
        description={description}
      >
        <Popover
          open={preferencesOpen}
          onOpenChange={(open) => {
            setPreferencesOpen(open);
            onRefresh(false);
          }}
        >
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={SETTINGS_DROPDOWN_TRIGGER_CLASS}
              {...MicrophonePreferencesSplit.intentProps}
              aria-label={microphoneLabel}
              disabled={!isSupported}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Icon name="Mic" className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{triggerLabel}</span>
              </span>
              <Icon
                name="ChevronDown"
                className="size-3.5 text-muted-foreground"
              />
            </Button>
          </PopoverTrigger>
          <MicrophonePreferencesPopoverContent
            open={preferencesOpen}
            onClose={() => setPreferencesOpen(false)}
            warning={null}
            align="end"
            side="bottom"
          />
        </Popover>
      </SettingsWithControl>
    </SettingsSection>
  );
}

export function VoiceInputSettingsSection() {
  const preferredDeviceId = useAudioInputDevicePreferenceValue();
  const { devices, errorMessage, isLoading, isSupported, refresh } =
    useAudioInputDevices();

  return (
    <VoiceInputSettingsSectionContent
      devices={devices}
      errorMessage={errorMessage}
      isLoading={isLoading}
      isSupported={isSupported}
      onRefresh={(requestPermission) => {
        void refresh({ requestPermission });
      }}
      preferredDeviceId={preferredDeviceId}
    />
  );
}
