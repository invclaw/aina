import { threadActionsI18n } from "@/lib/i18n/thread-actions";
import { useMemo } from "react";
import type {
  ExperimentalThreadStorageFilesOptions,
  ExperimentalThreadStorageFilesState,
} from "@get-bb/plugin-sdk";
import { useThreadStorageFiles } from "@/hooks/queries/thread-panel-queries";
import { useMutationErrorMessage } from "@/lib/mutation-errors";
import { DEFAULT_THREAD_STORAGE_FILE_LIST_OPTIONS } from "@/lib/thread-storage-files";

const LOADING: ExperimentalThreadStorageFilesState = {
  status: "loading",
  files: null,
};

export function useThreadStorageFilesState(
  threadId: string,
  options?: ExperimentalThreadStorageFilesOptions,
): ExperimentalThreadStorageFilesState {
  const query = useThreadStorageFiles(
    threadId,
    DEFAULT_THREAD_STORAGE_FILE_LIST_OPTIONS,
    { enabled: options?.enabled ?? true },
  );
  const data = query.data;
  const error = query.error;
  const { t } = threadActionsI18n.useTranslate();
  const errorMessage = useMutationErrorMessage();
  return useMemo(() => {
    if (data !== undefined) return { status: "ready", files: data.files };
    if (error !== null) {
      return {
        status: "error",
        files: null,
        errorMessage: errorMessage({
          error,
          fallbackMessage: t("storage"),
          lifecycleOperation: "load_thread_storage",
        }),
      };
    }
    return LOADING;
  }, [data, error, t, errorMessage]);
}
