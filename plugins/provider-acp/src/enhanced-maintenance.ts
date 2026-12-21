import { experimental_execHostFile } from "@get-bb/plugin-sdk/process";
import { join } from "node:path";
import {
  bridgeRequestEnvelopeSchema,
  createBridgeIo,
  experimental_defineProviderBridge,
  providerHealthResultSchema,
  providerMaintenanceParamsSchema,
  providerUsageResultSchema,
  withoutBridgeRuntimeEnv,
  type ProviderBridgeEntry,
} from "@get-bb/plugin-sdk/provider-bridge";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { z } from "zod";

const capabilityStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
});

const statusSchema = z.object({
  status: z.enum([
    "ready",
    "unauthenticated",
    "expired",
    "unsupported_version",
    "unknown",
    "not_installed",
  ]),
  statusMessage: z.string().nullable().default(null),
  installedVersion: z.string().nullable().default(null),
  baselineVersion: z.string().nullable().optional(),
  minimumSupportedVersion: z.string().nullable().optional(),
  meetsBaseline: z.boolean().optional(),
  outdated: z.boolean().optional(),
  executablePath: z.string().nullable().optional(),
  executableSource: z.enum(["explicit", "path"]).nullable().optional(),
  configuredPath: z.string().nullable().optional(),
  loginCommand: z.string().nullable().optional(),
  resolution: z
    .discriminatedUnion("ok", [
      z.object({
        ok: z.literal(true),
        path: z.string(),
        source: z.enum(["explicit", "path"]),
        configuredPath: z.string().nullable(),
      }),
      z.object({
        ok: z.literal(false),
        kind: z.enum(["invalid_explicit", "not_installed"]),
        reason: z.enum([
          "not_found",
          "not_file",
          "not_executable",
          "not_on_path",
        ]),
        configuredPath: z.string().nullable(),
        message: z.string(),
      }),
    ])
    .optional(),
  capabilities: z
    .object({
      chat: capabilityStatusSchema,
      tipFork: capabilityStatusSchema,
      checkpointFork: capabilityStatusSchema,
      steering: capabilityStatusSchema,
      scheduling: capabilityStatusSchema,
    })
    .optional(),
});

export function withEnhancedMaintenance(
  delegate: ProviderBridgeEntry,
  bin: string | null,
  write?: (line: string) => void,
): ProviderBridgeEntry {
  if (!bin) return delegate;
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
        !["provider/health", "provider/usage"].includes(request.data.method)
      )
        return delegate.handleLine(line);
      const { id, method } = request.data;
      const params = providerMaintenanceParamsSchema.safeParse(
        request.data.params,
      );
      if (!params.success) return delegate.handleLine(line);
      const cursor = params.data.providerId === "acp-cursor-sdk";
      const usage = method === "provider/usage";
      if (params.data.providerId !== "acp-agy" && (!cursor || usage))
        return delegate.handleLine(line);
      const command = join(bin, cursor ? "bb-cursor" : "bb-agy");
      const launch = experimental_acpLaunchSpecSchema.safeParse(
        params.data.providerOptions?.acpLaunchSpec,
      );
      if (!launch.success || launch.data.command !== command)
        return delegate.handleLine(line);
      const task = (async () => {
        try {
          const { stdout } = await experimental_execHostFile(
            command,
            [usage ? "usage" : "status"],
            {
              timeout: 25000,
              signal: controller.signal,
              env: withoutBridgeRuntimeEnv({
                ...process.env,
                ...params.data.envVars,
                ...launch.data.env,
              }),
            },
          );
          const value: unknown = JSON.parse(stdout);
          if (usage) {
            io.sendResult(id, providerUsageResultSchema.parse(value));
            return;
          }
          const health = statusSchema.parse(value);
          const loginCommand = cursor
            ? "'" + command.replaceAll("'", "'\\''") + "' login"
            : health.loginCommand !== undefined
              ? health.loginCommand
              : "agy login";
          io.sendResult(
            id,
            providerHealthResultSchema.parse({
              supported: true,
              health: {
                ...health,
                accountEmail: null,
                planLabel: null,
                minimumSupportedVersion:
                  health.minimumSupportedVersion ??
                  health.baselineVersion ??
                  null,
                canInstall: false,
                canUpdate: false,
                loginCommand,
              },
            }),
          );
        } catch {
          if (closing) return;
          io.sendError(
            id,
            -32000,
            usage
              ? "Could not read enhanced provider usage. Run " +
                  command +
                  " usage."
              : "Could not read enhanced provider status. Run " +
                  command +
                  " status.",
          );
        }
      })();
      pending.add(task);
      void task.finally(() => pending.delete(task));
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
