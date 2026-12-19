import { defineRpcContract } from "@get-bb/plugin-sdk";
import { experimental_nativeRootsHostContract } from "@get-bb/plugin-sdk/host";
import { z } from "zod";

const capabilityStatusSchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
});

const agyDiagnosticSchema = z.looseObject({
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
  capabilities: z.looseObject({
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

export const antigravityHostContract = defineRpcContract({
  diagnoseAgy: {
    input: z
      .object({
        action: z.enum(["status", "redetect", "repair"]),
        env: z.record(z.string(), z.string()),
      })
      .strict(),
    output: agyDiagnosticSchema,
  },
  ...experimental_nativeRootsHostContract,
});
