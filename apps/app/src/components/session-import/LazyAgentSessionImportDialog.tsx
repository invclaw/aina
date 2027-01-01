import { defineSplit } from "@/lib/define-split";
import { useSessionImportDialogState } from "@/lib/session-import-dialog-store";
import type { AgentSessionImportDialogProps } from "./AgentSessionImportDialog";

export const LazyAgentSessionImportDialog =
  defineSplit<AgentSessionImportDialogProps>({
    id: "agent-session-import-dialog",
    tier: "preload",
    load: () =>
      import("./AgentSessionImportDialog").then(
        (module) => module.AgentSessionImportDialog,
      ),
    loading: () => null,
    mountWhen: (props) => props.open,
    keepMounted: true,
  });

const LazyGlobalAgentSessionImportDialogInner = defineSplit<{ open: boolean }>({
  id: "global-agent-session-import-dialog",
  tier: "preload",
  load: () =>
    import("./AgentSessionImportDialog").then(
      (module) => module.GlobalAgentSessionImportDialog,
    ),
  loading: () => null,
  mountWhen: (props) => props.open,
  keepMounted: true,
});

export function LazyGlobalAgentSessionImportDialog() {
  const { open } = useSessionImportDialogState();
  return <LazyGlobalAgentSessionImportDialogInner open={open} />;
}
