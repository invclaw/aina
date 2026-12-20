import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const capabilityStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
});

const resolutionSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    path: z.string(),
    source: z.enum(["explicit", "path"]),
    configuredPath: z.string().nullable(),
  }),
  z.object({
    ok: z.literal(false),
    kind: z.enum(["invalid_explicit", "not_installed", "adapter_missing"]),
    reason: z.enum([
      "not_found",
      "not_file",
      "not_executable",
      "not_on_path",
      "adapter_missing",
    ]),
    configuredPath: z.string().nullable(),
    message: z.string(),
  }),
]);

const forkProbeSchema = z.object({
  supported: z.boolean(),
  checkpointSupported: z.boolean(),
  acpVersion: z.string().nullable(),
  reason: z.string().nullable(),
  acpReachable: z.boolean(),
});

const hookEntrySchema = z.object({
  name: z.string(),
  enabled: z.boolean(),
  path: z.string(),
  hooks: z.array(z.string()),
});

const hookProbeSchema = z.object({
  repair: z.enum(["installed", "adopted", "repaired", "failed"]).optional(),
  available: z.boolean(),
  status: z.enum(["ready", "missing", "disabled", "invalid", "error"]),
  entry: hookEntrySchema.nullable(),
  reason: z.string().nullable(),
});

const modelsProbeSchema = z.object({
  ok: z.boolean(),
  authenticated: z.boolean(),
  models: z.array(
    z.object({
      value: z.string(),
      name: z.string(),
    }),
  ),
  reason: z.string().nullable(),
});

const adapterSqliteSchema = z.object({
  available: z.boolean(),
  version: z.string().nullable(),
  reason: z.string().nullable(),
});

const adapterRuntimeSchema = z.object({
  kind: z.enum(["node", "electron"]),
  nodeVersion: z.string(),
  electronVersion: z.string().nullable(),
  platform: z.string(),
  arch: z.string(),
  execPath: z.string(),
  sqlite: adapterSqliteSchema,
});

export const agyAdapterSchema = z.object({
  available: z.boolean(),
  version: z.string().nullable(),
  entry: z.string().nullable(),
  hookBundleDir: z.string().nullable(),
  reason: z.string().nullable(),
  fix: z.string().nullable(),
  runtime: adapterRuntimeSchema.nullable(),
});

export const agyDiagnosticSchema = z.object({
  status: z.enum([
    "ready",
    "not_installed",
    "unauthenticated",
    "expired",
    "unsupported_version",
    "unknown",
  ]),
  statusMessage: z.string().nullable(),
  resolution: resolutionSchema,
  executablePath: z.string().nullable(),
  executableSource: z.enum(["explicit", "path"]).nullable(),
  configuredPath: z.string().nullable(),
  installedVersion: z.string().nullable(),
  baselineVersion: z.string().nullable(),
  meetsBaseline: z.boolean(),
  outdated: z.boolean(),
  loginCommand: z.string().nullable(),
  capabilities: z.object({
    chat: capabilityStatusSchema,
    tipFork: capabilityStatusSchema,
    checkpointFork: capabilityStatusSchema,
    steering: capabilityStatusSchema,
    scheduling: capabilityStatusSchema,
  }),
  forkProbe: forkProbeSchema.nullable(),
  hookProbe: hookProbeSchema.nullable(),
  modelsProbe: modelsProbeSchema.nullable(),
  adapter: agyAdapterSchema,
});

export type AgyDiagnostic = z.infer<typeof agyDiagnosticSchema>;

export const agyActionSchema = z.enum(["status", "redetect", "repair"]);

export const antigravityRpcContract = defineRpcContract({
  status: {
    input: z.object({ hostId: z.string().min(1).optional() }).strict(),
    output: agyDiagnosticSchema,
  },
  setPath: {
    input: z
      .object({
        hostId: z.string().min(1).optional(),
        path: z.string().trim().min(1).nullable(),
      })
      .strict(),
    output: agyDiagnosticSchema,
  },
  redetect: {
    input: z.object({ hostId: z.string().min(1).optional() }).strict(),
    output: agyDiagnosticSchema,
  },
  repair: {
    input: z.object({ hostId: z.string().min(1).optional() }).strict(),
    output: agyDiagnosticSchema,
  },
});
