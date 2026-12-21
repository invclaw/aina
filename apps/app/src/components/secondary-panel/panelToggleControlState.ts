import { CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS } from "@bb/shared-ui/chrome-style-tokens";
import { COARSE_POINTER_HEADER_ICON_BUTTON_CLASS } from "@bb/shared-ui/coarse-pointer-sizing";
import { createAppI18n, getAppI18nLocale } from "@/lib/i18n/create-namespace";

type PanelToggleAction = "enter-full-screen" | "exit-full-screen";

type PanelToggleIconName = "Maximize2" | "Minimize2";

interface PanelToggleActionPresentation {
  labelKey: "enterFullScreen" | "exitFullScreen";
  iconName: PanelToggleIconName;
  isFullScreen: boolean;
}

const panelToggleI18n = createAppI18n(
  "components-secondary-panel-panel-toggle-control-state",
  {
    en: {
      enterFullScreen: "Full Screen",
      exitFullScreen: "Exit Full Screen",
    },
  },
);

const PANEL_TOGGLE_ACTION_PRESENTATION = {
  "enter-full-screen": {
    labelKey: "enterFullScreen",
    iconName: "Maximize2",
    isFullScreen: false,
  },
  "exit-full-screen": {
    labelKey: "exitFullScreen",
    iconName: "Minimize2",
    isFullScreen: true,
  },
} as const satisfies Record<PanelToggleAction, PanelToggleActionPresentation>;

interface PanelToggleControlState {
  label: string;
  isFullScreen: boolean;
  iconName: PanelToggleIconName;
  onClick: () => void;
}

interface ResolveConversationCollapseControlArgs {
  isConversationCollapsed: boolean;
  onToggleConversationCollapse: () => void;
}

export function resolveConversationCollapseControl({
  isConversationCollapsed,
  onToggleConversationCollapse,
}: ResolveConversationCollapseControlArgs): PanelToggleControlState {
  const action: PanelToggleAction = isConversationCollapsed
    ? "exit-full-screen"
    : "enter-full-screen";
  const presentation = PANEL_TOGGLE_ACTION_PRESENTATION[action];
  return {
    label: panelToggleI18n.translate(getAppI18nLocale(), presentation.labelKey),
    iconName: presentation.iconName,
    isFullScreen: presentation.isFullScreen,
    onClick: onToggleConversationCollapse,
  };
}

export const RIGHT_PANEL_TOGGLE_ICON_NAME = "PanelRight";

export const RIGHT_PANEL_TOGGLE_BUTTON_CLASS = `${COARSE_POINTER_HEADER_ICON_BUTTON_CLASS} ${CHROME_SUBTLE_ICON_BUTTON_FOREGROUND_CLASS}`;

export const RIGHT_PANEL_TOGGLE_SHORTCUT_HINT_CLASS =
  "absolute right-0 top-full z-10 mt-1";
