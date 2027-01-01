import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  experimental_nativeRootsHostContract,
  experimental_sessionImportHostContract,
} from "@get-bb/plugin-sdk/host";
import { agyActionSchema, agyDiagnosticSchema } from "./rpc.js";
import { z } from "zod";

export const antigravityHostContract = defineRpcContract({
  diagnoseAgy: {
    input: z
      .object({
        action: agyActionSchema,
        env: z.record(z.string(), z.string()),
      })
      .strict(),
    output: agyDiagnosticSchema,
  },
  ...experimental_nativeRootsHostContract,
  ...experimental_sessionImportHostContract,
});
