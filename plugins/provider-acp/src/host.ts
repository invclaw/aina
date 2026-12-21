import os from "node:os";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import {
  experimental_cancelAcpAgentAuth,
  experimental_inspectAcpAgentAuth,
  experimental_pollAcpAgentAuth,
  experimental_probeAcpAgent,
  experimental_startAcpAgentAuth,
  experimental_steeringAcpProviderBridge,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import { acpHostContract } from "./contract.js";
import { resolveAcpNativeRoots } from "./native-roots/index.js";
import { enhancedBin } from "./enhanced.js";
import { withEnhancedMaintenance } from "./enhanced-maintenance.js";

export const experimental_providerBridge = withEnhancedMaintenance(
  experimental_steeringAcpProviderBridge,
  enhancedBin(),
);

export default experimental_defineHostEntry({
  contract: acpHostContract,
  handlers: {
    probeAgent: async (input, context) =>
      experimental_probeAcpAgent({
        command: input.command,
        args: input.args,
        env: input.env,
        cwd: input.cwd ?? context.experimental_paths.tempDir,
      }),
    inspectAgentAuth: async (input, context) =>
      experimental_inspectAcpAgentAuth({
        command: input.command,
        args: input.args,
        env: input.env,
        cwd: input.cwd ?? context.experimental_paths.tempDir,
        ...(input.dialectId === undefined
          ? {}
          : { dialectId: input.dialectId }),
      }),
    startAgentAuth: async (input, context) =>
      experimental_startAcpAgentAuth({
        command: input.command,
        args: input.args,
        env: input.env,
        cwd: input.cwd ?? context.experimental_paths.tempDir,
        methodId: input.methodId,
        ...(input.dialectId === undefined
          ? {}
          : { dialectId: input.dialectId }),
        ...(input.suppressBrowserOpen === undefined
          ? {}
          : { suppressBrowserOpen: input.suppressBrowserOpen }),
      }),
    pollAgentAuth: async (input) =>
      experimental_pollAcpAgentAuth(input.authSessionId),
    cancelAgentAuth: async (input) => {
      await experimental_cancelAcpAgentAuth(input.authSessionId);
      return { ok: true as const };
    },
    resolveNativeRoots: (input) =>
      resolveAcpNativeRoots({
        agentId: input.providerId,
        cwd: input.cwd,
        homeDir: os.homedir(),
        env: process.env,
      }),
  },
});
