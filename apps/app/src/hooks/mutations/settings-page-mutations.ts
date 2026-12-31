import {
  mutationOptions,
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  AppKeybindingOverrides,
  AppThemeSelection,
  ExperimentUpdates,
} from "@bb/domain";
import type { SystemInstallCliSkillsRequest } from "@bb/server-contract";
import { sdk } from "@/lib/sdk";
import { invalidateSystemConfig } from "../cache-owners/system-cache-effects";
import {
  beginExperimentsCacheTransaction,
  beginKeyboardSettingsCacheTransaction,
  rollbackExperimentsCacheTransaction,
  rollbackKeyboardSettingsCacheTransaction,
} from "../cache-owners/system-config-cache-owner";
import {
  isLastPendingSettingsWrite,
  optimisticSettingsMutationKey,
} from "./settings-mutations";

const experimentsMutationKey = [
  ...optimisticSettingsMutationKey,
  "experiments",
] as const;

export function useUpdateExperiments() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: experimentsMutationKey,
    meta: {
      errorKey: "experiments",
    },
    mutationFn: (updates: ExperimentUpdates) =>
      sdk.system.updateExperiments(updates),
    onMutate: (updates) =>
      beginExperimentsCacheTransaction({ queryClient, updates }),
    onError: (_error, updates, transaction) => {
      rollbackExperimentsCacheTransaction({
        queryClient,
        transaction,
        updates,
      });
      if (isLastPendingSettingsWrite(queryClient)) {
        invalidateSystemConfig({ queryClient });
      }
    },
    onSuccess: () => {
      if (isLastPendingSettingsWrite(queryClient)) {
        invalidateSystemConfig({ queryClient });
      }
    },
  });
}

export function keyboardSettingsMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    meta: {
      errorKey: "shortcuts",
    },
    mutationFn: (overrides: AppKeybindingOverrides) =>
      sdk.system.updateKeyboardSettings(overrides),
    onMutate: (overrides) =>
      beginKeyboardSettingsCacheTransaction({ overrides, queryClient }),
    onError: (_error, _overrides, context) => {
      rollbackKeyboardSettingsCacheTransaction({
        queryClient,
        transaction: context,
      });
    },
    onSuccess: () => {
      invalidateSystemConfig({ queryClient });
    },
  });
}

export function useUpdateKeyboardSettings() {
  const queryClient = useQueryClient();
  return useMutation(keyboardSettingsMutationOptions(queryClient));
}

export function useInstallCliSkills() {
  return useMutation({
    meta: {
      errorKey: "skills",
    },
    mutationFn: (args: SystemInstallCliSkillsRequest) =>
      sdk.system.installCliSkills(args),
  });
}

export function useChangeCliCommand() {
  return useMutation({
    meta: {
      errorKey: "cli",
    },
    mutationFn: (change: "install" | "remove") =>
      change === "install"
        ? sdk.system.experimental_installCliCommand()
        : sdk.system.experimental_removeCliCommand(),
  });
}

export function useUpdateAppearance() {
  const queryClient = useQueryClient();

  return useMutation({
    meta: {
      errorKey: "appearance",
    },
    mutationFn: (selection: AppThemeSelection) => sdk.theme.set(selection),
    onSuccess: () => {
      invalidateSystemConfig({ queryClient });
    },
  });
}
