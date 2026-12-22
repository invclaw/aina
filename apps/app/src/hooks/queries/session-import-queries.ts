import { useCallback } from "react";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  fetchSessionImportProviders,
  fetchSessionImportSessions,
} from "@/lib/session-import-api";
import {
  invalidateSessionImportCaches,
  SESSION_IMPORT_QUERY_KEY,
} from "../cache-owners/session-import-cache-owner";

export { SESSION_IMPORT_QUERY_KEY };

export function useSessionImportProviders(args: {
  hostId?: string;
  enabled: boolean;
}) {
  return useQuery({
    queryKey: [SESSION_IMPORT_QUERY_KEY, "providers", args.hostId ?? "auto"],
    queryFn: ({ signal }) =>
      fetchSessionImportProviders(
        args.hostId ? { hostId: args.hostId } : {},
        signal,
      ),
    enabled: args.enabled,
    staleTime: 15_000,
    retry: false,
  });
}

export function useSessionImportSessions(args: {
  hostId: string | null;
  providerId: string | null;
  sourceId?: string;
  enabled: boolean;
}) {
  return useInfiniteQuery({
    queryKey: [
      SESSION_IMPORT_QUERY_KEY,
      "sessions",
      args.hostId,
      args.providerId,
      args.sourceId ?? "default",
    ],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      if (args.hostId === null || args.providerId === null) {
        throw new Error("Missing host or provider selection");
      }
      return fetchSessionImportSessions(
        {
          hostId: args.hostId,
          providerId: args.providerId,
          ...(args.sourceId ? { sourceId: args.sourceId } : {}),
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      );
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: args.enabled && args.hostId !== null && args.providerId !== null,
    staleTime: 10_000,
    retry: false,
  });
}

export function useInvalidateSessionImportQueries() {
  const queryClient = useQueryClient();
  return useCallback(
    () => invalidateSessionImportCaches(queryClient),
    [queryClient],
  );
}
