import type {
  SessionImportCommitRequest,
  SessionImportCommitResponse,
  SessionImportProvidersRequest,
  SessionImportProvidersResponse,
  SessionImportSessionsRequest,
  SessionImportSessionsResponse,
  SessionImportSyncRequest,
  SessionImportSyncResponse,
  SessionImportSyncStatusRequest,
  SessionImportSyncStatusResponse,
} from "@bb/server-contract";
import { signalRequestArgs, type CreateSdkAreaArgs } from "./common.js";

export type ExperimentalSessionImportProvidersArgs =
  SessionImportProvidersRequest & {
    signal?: AbortSignal;
  };

export type ExperimentalSessionImportProvidersResult =
  SessionImportProvidersResponse;

export type ExperimentalSessionImportSessionsArgs =
  SessionImportSessionsRequest & {
    signal?: AbortSignal;
  };

export type ExperimentalSessionImportSessionsResult =
  SessionImportSessionsResponse;

export type ExperimentalSessionImportCommitArgs = SessionImportCommitRequest & {
  signal?: AbortSignal;
};

export type ExperimentalSessionImportCommitResult = SessionImportCommitResponse;

export type ExperimentalSessionImportSyncStatusArgs =
  SessionImportSyncStatusRequest & {
    signal?: AbortSignal;
  };

export type ExperimentalSessionImportSyncStatusResult =
  SessionImportSyncStatusResponse;

export type ExperimentalSessionImportSyncArgs = SessionImportSyncRequest & {
  signal?: AbortSignal;
};

export type ExperimentalSessionImportSyncResult = SessionImportSyncResponse;

export interface ExperimentalSessionImportArea {
  providers(
    args?: ExperimentalSessionImportProvidersArgs,
  ): Promise<ExperimentalSessionImportProvidersResult>;
  sessions(
    args: ExperimentalSessionImportSessionsArgs,
  ): Promise<ExperimentalSessionImportSessionsResult>;
  commit(
    args: ExperimentalSessionImportCommitArgs,
  ): Promise<ExperimentalSessionImportCommitResult>;
  syncStatus(
    args?: ExperimentalSessionImportSyncStatusArgs,
  ): Promise<ExperimentalSessionImportSyncStatusResult>;
  sync(
    args: ExperimentalSessionImportSyncArgs,
  ): Promise<ExperimentalSessionImportSyncResult>;
}

export function createSessionImportArea({
  transport,
}: CreateSdkAreaArgs): ExperimentalSessionImportArea {
  return {
    async providers(input = {}) {
      const { signal, ...body } = input;
      return transport.readJson(
        transport.api.v1["session-import"].providers.$post(
          { json: body },
          ...signalRequestArgs(signal),
        ),
      );
    },
    async sessions(input) {
      const { signal, ...body } = input;
      return transport.readJson(
        transport.api.v1["session-import"].sessions.$post(
          { json: body },
          ...signalRequestArgs(signal),
        ),
      );
    },
    async commit(input) {
      const { signal, ...body } = input;
      return transport.readJson(
        transport.api.v1["session-import"].import.$post(
          { json: body },
          ...signalRequestArgs(signal),
        ),
      );
    },
    async syncStatus(input = {}) {
      const { signal, ...body } = input;
      return transport.readJson(
        transport.api.v1["session-import"]["sync-status"].$post(
          { json: body },
          ...signalRequestArgs(signal),
        ),
      );
    },
    async sync(input) {
      const { signal, ...body } = input;
      return transport.readJson(
        transport.api.v1["session-import"].sync.$post(
          { json: body },
          ...signalRequestArgs(signal),
        ),
      );
    },
  };
}
