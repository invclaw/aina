import { experimental_execHostFile } from "@get-bb/plugin-sdk/process";
import { join } from "node:path";
import {
  providerHealthResultSchema,
  providerUsageResultSchema,
  withoutBridgeRuntimeEnv,
  type ProviderBridgeEntry,
} from "@get-bb/plugin-sdk/provider-bridge";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { z } from "zod";
import { withProviderMaintenance } from "./maintenance-bridge";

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
  return withProviderMaintenance(
    delegate,
    ({ id, method, params }) => {
      const cursor = params.providerId === "acp-cursor-sdk";
      const usage = method === "provider/usage";
      if (params.providerId !== "acp-agy" && (!cursor || usage)) return null;
      const command = join(bin, cursor ? "bb-cursor" : "bb-agy");
      const launch = experimental_acpLaunchSpecSchema.safeParse(
        params.providerOptions?.acpLaunchSpec,
      );
      if (!launch.success || launch.data.command !== command) return null;
      return async (io, signal) => {
        try {
          const { stdout } = await experimental_execHostFile(
            command,
            [usage ? "usage" : "status"],
            {
              timeout: 25000,
              signal,
              env: withoutBridgeRuntimeEnv({
                ...process.env,
                ...params.envVars,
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
          if (signal.aborted) return;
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
      };
    },
    write,
  );
}
