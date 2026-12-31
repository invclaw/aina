import { composerActionsI18n } from "@/lib/i18n/composer-actions";
export type VoiceUnsupportedReason = "insecure-origin" | "unsupported-browser";

export interface VoiceSupportEnvironment {
  hasMediaDevices: boolean;
  hasMediaRecorder: boolean;
  isSecureContext: boolean;
}

export interface VoiceSupport {
  isSupported: boolean;
  reason: VoiceUnsupportedReason | null;
}

export function resolveVoiceSupport(
  environment: VoiceSupportEnvironment,
): VoiceSupport {
  if (environment.hasMediaDevices && environment.hasMediaRecorder) {
    return { isSupported: true, reason: null };
  }
  return {
    isSupported: false,
    reason: environment.isSecureContext
      ? "unsupported-browser"
      : "insecure-origin",
  };
}

export function voiceUnsupportedMessage(
  reason: VoiceUnsupportedReason | null,
  translateComposerActions = composerActionsI18n.t,
): string {
  return reason === "insecure-origin"
    ? translateComposerActions("https")
    : translateComposerActions("unsupported");
}

export function readVoiceSupportEnvironment(): VoiceSupportEnvironment {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      hasMediaDevices: false,
      hasMediaRecorder: false,
      isSecureContext: true,
    };
  }
  return {
    hasMediaDevices: Boolean(navigator.mediaDevices?.getUserMedia),
    hasMediaRecorder: typeof window.MediaRecorder !== "undefined",
    isSecureContext: window.isSecureContext !== false,
  };
}
