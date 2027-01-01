import { createI18nNamespace } from "./create-namespace";
import { ONBOARDING_NAMESPACE } from "./preload-locale";

export const EN_ONBOARDING_MESSAGES = {
  "language.rowTitle": "Language · 界面语言",
  "language.rowDescription": "Switch the interface language at any time.",
  "language.menuAriaLabel": "Display language",
  "language.systemOption": "System ({language})",

  "nav.ariaLabel": "Setup steps",
  "nav.stepSkipped": "{label} (skipped)",
  "step.agent.label": "Agent",
  "step.projects.label": "Projects",
  "step.plugins.label": "Plugins",
  "step.devices.label": "Devices",

  "button.back": "Back",
  "button.continue": "Continue",
  "button.startUsingBb": "Start using aina",

  "step.agent.title": "Connect a coding agent",
  "step.agent.description":
    "Agents run on your machine. aina needs one installed and signed in.",
  "agent.waitingForComputer": "Waiting for this computer to connect…",
  "agent.onMachine": "On {machine}",
  "agent.ready": "Ready",
  "agent.signIn": "Sign in",
  "agent.importChats": "Import chats",
  "agent.importChatsAria": "Import {name} conversations",
  "agent.install": "Install",
  "agent.update": "Update",
  "agent.retry": "Retry",
  "agent.waiting": "Waiting…",
  "agent.installing": "Installing…",
  "agent.updating": "Updating…",
  "agent.cancel": "Cancel",
  "agent.cancelSignInAria": "Cancel signing in to {name}",
  "agent.startingSignIn": "Starting sign in…",
  "agent.signInFailed": "Sign-in didn't finish · try again",
  "agent.connectFailed": "Connecting didn't finish · try again",
  "agent.chooseProviderBelow": "Choose a provider and sign in below.",
  "agent.updateNeeded": "Update needed",
  "agent.needsVersion": "Needs version {version} or newer",
  "agent.unknownStatus": "Couldn't check this agent",
  "agent.checkTimedOut": "Didn't respond in time.",
  "agent.checkFailed": "Couldn't load agent",
  "agent.thisComputer": "this computer",
  "agent.listHostUnavailable":
    "Can't reach {machine}. Make sure aina is running there, then retry.",
  "agent.listFailed": "Couldn't load agents",
  "agent.installFailed": "Couldn't install. Check your connection and retry.",
  "agent.showDetails": "Show details",
  "agent.hideDetails": "Hide details",
  "agent.showTerminal": "Show terminal",
  "agent.hideTerminal": "Hide terminal",
  "agent.finishingSignIn": "Finishing sign-in…",
  "agent.signInCodeLabel": "{name} sign-in code",
  "agent.authCodeLabel": "{name} authorization code",
  "agent.signInTerminalBelow": "Sign in to {name} in the terminal below.",
  "agent.signInTerminal": "Sign in to {name} in the terminal.",
  "agent.yourBrowser": "your browser",
  "agent.enterCodeInPrefix": "Enter this code in ",
  "agent.enterCodeOnPrefix": "Enter this code on ",
  "agent.enterCodeSuffix": ".",
  "agent.pasteCodeInPrefix": "Sign in in ",
  "agent.pasteCodeOnPrefix": "Sign in on ",
  "agent.pasteCodeSuffix": ", then paste the code it shows you.",
  "agent.signInInPrefix": "Sign in in ",
  "agent.signInOnPrefix": "Sign in on ",
  "agent.signInSuffix": ".",
  "agent.sendCodeFailed": "Couldn't send the code. Try again.",
  "agent.acpHint":
    "Don't see your agent? aina picks up other ACP agents once you have them installed.",

  "step.projects.title": "Add your projects",
  "step.projects.description":
    "Choose local Git repos used in the last 30 days.",
  "projects.importOne": "Import 1 project",
  "projects.importMany": "Import {count} projects",
  "projects.scanning": "Looking for git repos you've touched recently…",
  "projects.scanError": "aina couldn't scan this computer for git repos.",
  "projects.empty":
    "aina didn't find a git repo you've worked in over the last 30 days.",
  "projects.tryAgain": "Try again",
  "projects.scanAgain": "Scan again",
  "projects.chooseFolder": "Choose a folder",
  "projects.importConversations": "Import conversations",
  "projects.selectAll": "Select all",
  "projects.selectAllAria": "Select all projects",
  "projects.clearSelectionAria": "Clear project selection",
  "projects.lastActive": "Last active",
  "projects.alreadyAdded": "Already added",
  "projects.truncated":
    "The scan ran out of time, so some repos may be missing.",
  "projects.addUnlistedFolder": "Add a folder that isn't listed",
  "projects.importFromLocalAgents": "Import conversations from local agents",

  "step.plugins.title": "Make aina yours",
  "step.plugins.description":
    "Customize almost everything in aina with plugins. Turn on a few, change them anytime.",
  "plugins.officialAuthor": "aina Official",
  "plugins.notAvailable": "Not available on this server.",
  "plugins.enableAria": "Enable {name}",
  "plugins.turnOn": "Turn on {name}",
  "plugins.turnOff": "Turn off {name}",
  "plugins.updateFailed": "Failed to update {name}.",

  "step.devices.title": "Use aina away from this computer",
  "step.devices.description":
    "Start a task at your desk, then check on it from anywhere. Change these later in Settings.",
  "devices.whereYouUseBb": "Where you use aina",
  "devices.whereAgentsRun": "Where agents run",
  "devices.addAnotherMachine": "Add another machine",
  "devices.addMachineButton": "Add a machine",
  "devices.closeAddMachineAria": "Close adding a machine",
  "devices.closeTooltip": "Close",
  "devices.thisComputerDesc":
    "This computer is your aina server. Add laptops or cloud machines that connect to it and run agents. Manage machines anytime in Settings > Machines.",
  "devices.namedComputerDesc":
    "This computer, {hostName}, is your aina server. Add laptops or cloud machines that connect to it and run agents. Manage machines anytime in Settings > Machines.",
} as const;

export type OnboardingMessages = Record<
  keyof typeof EN_ONBOARDING_MESSAGES,
  string
>;

export const onboardingI18n = createI18nNamespace(
  ONBOARDING_NAMESPACE,
  EN_ONBOARDING_MESSAGES,
);
