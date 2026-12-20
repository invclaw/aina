import {
  bridgeRequestEnvelopeSchema,
  createBridgeIo,
  experimental_defineProviderBridge,
  providerMaintenanceParamsSchema,
  type ProviderBridgeEntry,
} from "@get-bb/plugin-sdk/provider-bridge";
import type { z } from "zod";

export interface ProviderMaintenanceRequest {
  id: string | number;
  method: "provider/health" | "provider/usage";
  params: z.infer<typeof providerMaintenanceParamsSchema>;
}

export type ProviderMaintenanceRoute = (
  io: ReturnType<typeof createBridgeIo>,
  signal: AbortSignal,
) => Promise<void>;

export type ProviderMaintenanceRouter = (
  request: ProviderMaintenanceRequest,
) => ProviderMaintenanceRoute | null;

export function withProviderMaintenance(
  delegate: ProviderBridgeEntry,
  route: ProviderMaintenanceRouter,
  write?: (line: string) => void,
): ProviderBridgeEntry {
  const io = createBridgeIo({ write });
  const controller = new AbortController();
  const pending = new Set<Promise<void>>();
  let closing = false;
  const close = (handler = delegate.onClose) => {
    if (closing) return;
    closing = true;
    controller.abort();
    void Promise.allSettled(pending).then(() => handler?.());
  };
  return experimental_defineProviderBridge({
    ...delegate,
    handleLine(line) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        return delegate.handleLine(line);
      }
      const request = bridgeRequestEnvelopeSchema.safeParse(raw);
      if (
        !request.success ||
        (request.data.method !== "provider/health" &&
          request.data.method !== "provider/usage")
      )
        return delegate.handleLine(line);
      const params = providerMaintenanceParamsSchema.safeParse(
        request.data.params,
      );
      if (!params.success) return delegate.handleLine(line);
      const task = route({
        id: request.data.id,
        method: request.data.method,
        params: params.data,
      });
      if (task === null) return delegate.handleLine(line);
      if (closing) return true;
      const running = task(io, controller.signal);
      pending.add(running);
      void running.finally(() => pending.delete(running));
      return true;
    },
    onClose() {
      close();
    },
    onSigterm() {
      close(delegate.onSigterm ?? delegate.onClose);
    },
    onSigint() {
      close(delegate.onSigint ?? delegate.onClose);
    },
  });
}
