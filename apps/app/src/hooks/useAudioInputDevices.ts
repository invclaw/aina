import { composerActionsI18n } from "@/lib/i18n/composer-actions";
import { useCallback, useEffect, useState } from "react";

export interface AudioInputDeviceOption {
  deviceId: string;
  label: string;
}

interface RefreshAudioInputDevicesOptions {
  requestPermission?: boolean;
}

const DEFAULT_AUDIO_INPUT_DEVICE_ID = "default";

function getMediaDevices(): MediaDevices | null {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.enumerateDevices
  ) {
    return null;
  }
  return navigator.mediaDevices;
}

function resolveAudioInputDeviceErrorMessage(
  error: unknown,
  translateComposerActions: typeof composerActionsI18n.t,
): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case "NotAllowedError":
      case "SecurityError":
        return translateComposerActions("denied");
      case "NotFoundError":
      case "DevicesNotFoundError":
        return translateComposerActions("missing");
      default:
        return translateComposerActions("devices");
    }
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return translateComposerActions("devices");
}

function audioInputDeviceLabel(
  device: Pick<MediaDeviceInfo, "label">,
  index: number,
  translateComposerActions: typeof composerActionsI18n.t,
): string {
  const label = device.label.trim();
  return label.length > 0
    ? label
    : translateComposerActions("microphone", { index: index + 1 });
}

export function audioInputDeviceOptions(
  devices: readonly Pick<MediaDeviceInfo, "deviceId" | "kind" | "label">[],
  translateComposerActions = composerActionsI18n.t,
): AudioInputDeviceOption[] {
  const seenDeviceIds = new Set<string>();
  const options: AudioInputDeviceOption[] = [];

  for (const device of devices) {
    if (
      device.kind !== "audioinput" ||
      device.deviceId.length === 0 ||
      device.deviceId === DEFAULT_AUDIO_INPUT_DEVICE_ID ||
      seenDeviceIds.has(device.deviceId)
    ) {
      continue;
    }

    seenDeviceIds.add(device.deviceId);
    options.push({
      deviceId: device.deviceId,
      label: audioInputDeviceLabel(
        device,
        options.length,
        translateComposerActions,
      ),
    });
  }

  return options;
}

function stopMediaStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}

interface AudioInputDeviceStateSetters {
  setDevices: (devices: MediaDeviceInfo[]) => void;
  setErrorMessage: (errorMessage: { error: unknown } | null) => void;
  setHasDeviceAccess: (hasDeviceAccess: boolean) => void;
  setIsLoading: (isLoading: boolean) => void;
  setIsSupported: (isSupported: boolean) => void;
}

async function refreshAudioInputDevices(
  options: RefreshAudioInputDevicesOptions,
  {
    setDevices,
    setErrorMessage,
    setHasDeviceAccess,
    setIsLoading,
    setIsSupported,
  }: AudioInputDeviceStateSetters,
): Promise<void> {
  const mediaDevices = getMediaDevices();
  setIsSupported(mediaDevices !== null);
  if (mediaDevices === null) {
    setDevices([]);
    setErrorMessage(null);
    return;
  }

  setIsLoading(true);
  let permissionStream: MediaStream | null = null;
  try {
    if (options.requestPermission) {
      permissionStream = await mediaDevices.getUserMedia({ audio: true });
    }
    const availableDevices = await mediaDevices.enumerateDevices();
    if (
      permissionStream ||
      availableDevices.some(
        (device) => device.kind === "audioinput" && device.label.length > 0,
      )
    ) {
      setHasDeviceAccess(true);
    }
    setDevices(availableDevices);
    setErrorMessage(null);
  } catch (error) {
    setErrorMessage({ error });
  } finally {
    stopMediaStream(permissionStream);
    setIsLoading(false);
  }
}

export function useAudioInputDevices() {
  const { t: translateComposerActions } = composerActionsI18n.useTranslate();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [errorMessage, setErrorMessage] = useState<{ error: unknown } | null>(
    null,
  );
  const [hasDeviceAccess, setHasDeviceAccess] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSupported, setIsSupported] = useState(
    () => getMediaDevices() !== null,
  );

  const refresh = useCallback(
    (options: RefreshAudioInputDevicesOptions = {}) =>
      refreshAudioInputDevices(options, {
        setDevices,
        setErrorMessage,
        setHasDeviceAccess,
        setIsLoading,
        setIsSupported,
      }),
    [],
  );

  useEffect(() => {
    const mediaDevices = getMediaDevices();
    if (mediaDevices === null) {
      return;
    }

    void refresh();

    const handleDeviceChange = () => {
      void refresh();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", handleDeviceChange);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    mediaDevices.addEventListener("devicechange", handleDeviceChange);
    return () => {
      mediaDevices.removeEventListener("devicechange", handleDeviceChange);
      window.removeEventListener("focus", handleDeviceChange);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refresh]);

  return {
    devices: audioInputDeviceOptions(devices, translateComposerActions),
    hasDeviceAccess,
    errorMessage:
      errorMessage === null
        ? null
        : resolveAudioInputDeviceErrorMessage(
            errorMessage.error,
            translateComposerActions,
          ),
    isLoading,
    isSupported,
    refresh,
  };
}
