import {
  sessionImportCommitResponseSchema,
  sessionImportProvidersResponseSchema,
  sessionImportSessionsResponseSchema,
  sessionImportSyncResponseSchema,
  sessionImportSyncStatusResponseSchema,
  type SessionImportCommitRequest,
  type SessionImportCommitResponse,
  type SessionImportProvidersRequest,
  type SessionImportProvidersResponse,
  type SessionImportSessionsRequest,
  type SessionImportSessionsResponse,
  type SessionImportSyncRequest,
  type SessionImportSyncResponse,
  type SessionImportSyncStatusRequest,
  type SessionImportSyncStatusResponse,
} from "@bb/server-contract";
import { sdk } from "./sdk";

export async function fetchSessionImportProviders(
  input: SessionImportProvidersRequest = {},
  signal?: AbortSignal,
): Promise<SessionImportProvidersResponse> {
  const result = await sdk.experimental_sessionImport.providers({
    ...input,
    ...(signal !== undefined ? { signal } : {}),
  });
  return sessionImportProvidersResponseSchema.parse(result);
}

export async function fetchSessionImportSessions(
  input: SessionImportSessionsRequest,
  signal?: AbortSignal,
): Promise<SessionImportSessionsResponse> {
  const result = await sdk.experimental_sessionImport.sessions({
    ...input,
    ...(signal !== undefined ? { signal } : {}),
  });
  return sessionImportSessionsResponseSchema.parse(result);
}

export async function commitSessionImport(
  input: SessionImportCommitRequest,
  signal?: AbortSignal,
): Promise<SessionImportCommitResponse> {
  const result = await sdk.experimental_sessionImport.commit({
    ...input,
    ...(signal !== undefined ? { signal } : {}),
  });
  return sessionImportCommitResponseSchema.parse(result);
}

export async function fetchSessionImportSyncStatus(
  input: SessionImportSyncStatusRequest = {},
  signal?: AbortSignal,
): Promise<SessionImportSyncStatusResponse> {
  const result = await sdk.experimental_sessionImport.syncStatus({
    ...input,
    ...(signal !== undefined ? { signal } : {}),
  });
  return sessionImportSyncStatusResponseSchema.parse(result);
}

export async function syncSessionImportThread(
  input: SessionImportSyncRequest,
  signal?: AbortSignal,
): Promise<SessionImportSyncResponse> {
  const result = await sdk.experimental_sessionImport.sync({
    ...input,
    ...(signal !== undefined ? { signal } : {}),
  });
  return sessionImportSyncResponseSchema.parse(result);
}
