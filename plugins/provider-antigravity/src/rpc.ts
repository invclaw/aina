import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const capabilityStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
});

export const agyDiagnosticSchema = z.object({
  status: z.enum(["ready", "not_installed", "unauthenticated", "unknown"]),
  statusMessage: z.string().nullable(),
  resolution: z.unknown(),
  executablePath: z.string().nullable(),
  executableSource: z.enum(["explicit", "path"]).nullable(),
  configuredPath: z.string().nullable(),
  installedVersion: z.string().nullable(),
  baselineVersion: z.string(),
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
  forkProbe: z.unknown().nullable(),
  hookProbe: z.unknown().nullable(),
  modelsProbe: z.unknown().nullable(),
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
