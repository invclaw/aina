import type { QueryClient } from "@tanstack/react-query";
import {
  SIDEBAR_NAVIGATION_QUERY_KEY,
  THREADS_QUERY_KEY,
  threadQueryKey,
  threadTimelineQueryKeyPrefix,
} from "../queries/query-keys";

export const SESSION_IMPORT_QUERY_KEY = "sessionImport";

export async function invalidateSessionImportCaches(
  queryClient: QueryClient,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: [SESSION_IMPORT_QUERY_KEY],
    }),
    queryClient.invalidateQueries({
      queryKey: [SIDEBAR_NAVIGATION_QUERY_KEY],
    }),
    queryClient.invalidateQueries({
      queryKey: [THREADS_QUERY_KEY],
    }),
    queryClient.invalidateQueries({
      queryKey: ["projects"],
    }),
    queryClient.invalidateQueries({
      queryKey: ["hostDiscoveredRepos"],
    }),
  ]);
}

export async function invalidateThreadSyncedCaches(
  queryClient: QueryClient,
  threadId: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: threadQueryKey(threadId),
    }),
    queryClient.invalidateQueries({
      queryKey: threadTimelineQueryKeyPrefix(threadId),
    }),
    queryClient.invalidateQueries({
      queryKey: [SIDEBAR_NAVIGATION_QUERY_KEY],
    }),
    queryClient.invalidateQueries({
      queryKey: [THREADS_QUERY_KEY],
    }),
  ]);
}
