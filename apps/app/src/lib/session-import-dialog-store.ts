import { useSyncExternalStore } from "react";

export interface SessionImportDialogState {
  open: boolean;
  initialHostId: string | null;
  initialProviderId: string | null;
}

const CLOSED_STATE: SessionImportDialogState = {
  open: false,
  initialHostId: null,
  initialProviderId: null,
};

let currentState: SessionImportDialogState = CLOSED_STATE;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function openSessionImportDialog(options?: {
  hostId?: string | null;
  providerId?: string | null;
}): void {
  currentState = {
    open: true,
    initialHostId: options?.hostId ?? null,
    initialProviderId: options?.providerId ?? null,
  };
  emit();
}

export function closeSessionImportDialog(): void {
  if (!currentState.open) return;
  currentState = CLOSED_STATE;
  emit();
}

export function useSessionImportDialogState(): SessionImportDialogState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => currentState,
    () => CLOSED_STATE,
  );
}
