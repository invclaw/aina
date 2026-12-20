import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { getResolvedLocale } from "./hooks/useAppLocale";
import { appI18next, syncI18nextLocale } from "./lib/i18n/i18next";
import { preloadInitialRouteLocale } from "./lib/i18n/preload-locale";
import { PluginActionContextProvider } from "./lib/plugin-action-context-provider";
import { App } from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { ApplicationUrlDialog } from "./components/ApplicationUrlDialog";
import { AppToaster } from "./components/AppToaster";
import { RouteNavigationProvider } from "./components/ui/app-route-anchor";
import { initializePreferredTheme } from "./hooks/useTheme";
import { initializeFavicon } from "./lib/favicon-color-preference";
import { installForeignDomMutationGuard } from "./lib/foreign-dom-mutation-guard";
import { installAppQueryClientBrowserEvents } from "./lib/query-client";
import { appQueryClient } from "./lib/app-query-client";
import { seedPluginShellSummaryFromAppShell } from "./lib/app-shell-plugin-list";
import { evictPluginShellOnAccessLoss } from "./lib/plugin-shell-access";
import {
  getAccessState,
  PAIR_ROUTE_PATH,
  readAccessStateFromAppShell,
  showPairingScreen,
  watchSessionOnSocketLoss,
} from "./lib/access-state";
import { reportPageStart } from "./lib/page-start";
import { sdk } from "./lib/sdk";
import { startInitialThreadReads } from "./lib/initial-thread-reads";
import { wsManager } from "./lib/ws";
import { pairingCodeFromHash } from "./components/access/pairing-code";
import { AccessGate } from "./components/access/AccessGate";
import { applyAppFrameGeometry, getBbDesktopInfo } from "./lib/bb-desktop";
import { applyCachedAppThemeCss } from "./lib/themes";
import { installStaleChunkRecovery } from "./lib/stale-chunk-recovery";
import { moveStylesheetPropertiesToRegistry } from "./lib/stylesheet-property-registry";
import { installTouchSelectionPassthrough } from "./lib/touch-selection-passthrough";
import { installWebKit16UnsharedAdoptedStyleSheets } from "./lib/webkit16-adopted-stylesheets";
import "./app.css";

installStaleChunkRecovery();
installForeignDomMutationGuard();
installTouchSelectionPassthrough(document);
installWebKit16UnsharedAdoptedStyleSheets();

Error.stackTraceLimit = 50;

installAppQueryClientBrowserEvents(appQueryClient);
evictPluginShellOnAccessLoss(appQueryClient);
const shellAccess = readAccessStateFromAppShell(document);
if (window.location.pathname === PAIR_ROUTE_PATH) {
  if (
    shellAccess === "unknown" &&
    pairingCodeFromHash(window.location.hash) !== null
  ) {
    showPairingScreen();
  } else if (shellAccess !== "signed-out") {
    window.history.replaceState(window.history.state, "", "/");
  }
}
const initialLocale = getResolvedLocale();
syncI18nextLocale(initialLocale);
preloadInitialRouteLocale(initialLocale);

startInitialThreadReads(appQueryClient, {
  pathname: window.location.pathname,
  signedIn: getAccessState().signedIn,
});
void reportPageStart(
  getAccessState().signedIn,
  sdk.system.experimental_recordPageStart,
);
watchSessionOnSocketLoss({
  onSocketLost: (listener) => wsManager.onSocketLost(listener),
  readSession: () => sdk.experimental_access.session(),
});
seedPluginShellSummaryFromAppShell(
  appQueryClient,
  document,
  performance.timeOrigin,
);

initializePreferredTheme();
applyCachedAppThemeCss();
initializeFavicon();
applyAppFrameGeometry(document.documentElement, getBbDesktopInfo());
if (typeof CSS.registerProperty === "function") {
  moveStylesheetPropertiesToRegistry(document.styleSheets, CSS);
}

createRoot(document.getElementById("root")!, {
  onUncaughtError: (error, errorInfo) => {
    console.error(
      "[bb] uncaught render error — the app root was torn down",
      error,
      errorInfo.componentStack,
    );
  },
}).render(
  <StrictMode>
    <I18nextProvider i18n={appI18next}>
      <AppErrorBoundary>
        <QueryClientProvider client={appQueryClient}>
          <AccessGate>
            <BrowserRouter>
              <RouteNavigationProvider>
                <PluginActionContextProvider>
                  <App />
                </PluginActionContextProvider>
              </RouteNavigationProvider>
              <AppToaster />
              <ApplicationUrlDialog />
            </BrowserRouter>
          </AccessGate>
        </QueryClientProvider>
      </AppErrorBoundary>
    </I18nextProvider>
  </StrictMode>,
);
