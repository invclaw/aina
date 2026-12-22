import { workBuddyDialect } from "./dialects/workbuddy/index.js";
import os from "node:os";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { acpHostContract } from "./contract.js";
import { resolveWorkBuddyNativeRoots } from "./native-roots/workbuddy.js";

import {
  experimental_steeringAcpProviderBridge,
  experimental_probeAcpAgent,
  experimental_registerAcpDialect,
} from "@get-bb/plugin-sdk/provider-bridge/acp";

experimental_registerAcpDialect(workBuddyDialect);
export const experimental_providerBridge =
  experimental_steeringAcpProviderBridge;

export default experimental_defineHostEntry({
  contract: acpHostContract,
  handlers: {
    probeAgent: async (input, context) =>
      experimental_probeAcpAgent({
        command: input.command,
        args: input.args,
        env: input.env,
        cwd: input.cwd ?? context.experimental_paths.tempDir,
        ...(input.dialectId === undefined
          ? {}
          : { dialectId: input.dialectId }),
      }),
    resolveNativeRoots: (input) =>
      resolveWorkBuddyNativeRoots({
        cwd: input.cwd,
        homeDir: os.homedir(),
        env: process.env,
      }),
  },
});
