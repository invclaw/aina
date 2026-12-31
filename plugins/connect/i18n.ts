import { localeCatalogs } from "./i18n-locales.js";
import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";

export const connectI18n = experimental_createPluginI18n({
  en: {
    newCode: "Get a new code",
    dashboardLink: "Open the dashboard",
    automaticRetry: "retrying automatically",
    retryIn: "retrying in {seconds}s",
    retryingNow: "retrying…",
    accountOff:
      "The bb account plugin is off. Turn it on under Plugins, then try again.",
    tooMany:
      "Too many sign-in attempts from this network. Wait a minute, then try again.",
    startFailure:
      "getbb.app couldn't start sign-in right now. Try again in a minute.",
    connection:
      "Couldn't reach getbb.app to start sign-in. Check your connection, then try again.",
    port: "Port must be an integer between 1 and 65535",
    signedIn: "Turning off keeps this aina signed in to your bb account.",
    showDetails: "Show details",
    remote:
      "Remote devices can't reach this aina right now. Local access is unaffected.",
    payload: "Unexpected status payload.",
    limit:
      "Your {host} account has reached its device limit. Revoke a device you no longer use in the dashboard to pair this phone.",
    signedOut:
      "This aina is signed out of your bb account, so it can't pair a phone.",
    pairingFailure:
      "Couldn't reach getbb.app for a pairing code. aina keeps trying.",
    pairingCode: "Pairing code",
    pair: "Pair",
    setupGuideDescription:
      "A private web address for your aina server, like me.getbb.app, to use aina from any browser or your phone. Your projects and files stay on your machines.",
    haveTheApp: "I have the app",
    installQrAlt: "QR code to install aina on {label}",
    scanWithPhoneCamera: "Scan with your phone's camera.",
    installLinkCopied: "Install link copied",
    copyInstallLink: "Copy install link",
    gettingPairingCode: "Getting a pairing code…",
    pairQrAlt: "QR code to pair the bb mobile app",
    mobilePairingCode: "Mobile pairing code",
    copyPairingCode: "Copy pairing code",
    installAppOnPhone: "Install the bb app on your phone:",
    openAppAndScan: "Open the bb app and scan this code:",
    dontHaveAppYet: "Don't have the app yet?",
    connectIsOn: "bb connect is on",
    copyUrl: "Copy URL",
    phonePaired: "Phone paired",
    finishSignInPrefix: "Finish signing in on ",
    finishSignInSuffix: ".",
    signedInTurningOn: "Signed in. Turning on bb connect…",
    signInDidntFinish: "Sign-in didn't finish.",
    showPairingCode: "Show pairing code",
    havePairingCode: "Have a pairing code?",
    signInCodeLabel: "bb connect sign-in code",
    copyCode: "Copy code",
    setUp: "Set up",
    reconnecting: "bb connect is reconnecting…",
    starting: "bb connect is starting…",
    loadFailed: "Couldn't load bb connect: {error}",
  },
  ...localeCatalogs,
});
