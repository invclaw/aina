import { machineActionsI18n } from "@/lib/i18n/machine-actions";
import type { ComponentProps } from "react";
import { EmptyState } from "@bb/shared-ui/empty-state";
import { defineSplit } from "@/lib/define-split";
import type { RemotePathBrowser } from "./RemotePathBrowser";

export const LazyRemotePathBrowser = defineSplit<
  ComponentProps<typeof RemotePathBrowser>
>({
  id: "remote-path-browser",
  load: () =>
    import("./RemotePathBrowser").then((module) => module.RemotePathBrowser),
  loading: () => (
    <EmptyState
      icon="Spinner"
      iconMotion="spin"
      message={machineActionsI18n.t("loading")}
      className="px-2 py-3"
    />
  ),
  tier: "preload",
});
