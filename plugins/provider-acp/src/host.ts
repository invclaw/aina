import { workBuddyDialect } from "./dialects/workbuddy/index.js";
import os from "node:os";
import {
  experimental_defineHostEntry,
  experimental_fitNativeSessionTranscript,
} from "@get-bb/plugin-sdk/host";
import { acpHostContract } from "./contract.js";
import { resolveAcpNativeRoots } from "./native-roots/index.js";
import {
  listAcpSessions,
  listAcpSessionSources,
  readAcpSessionTranscript,
} from "./native-session-import.js";

import {
  experimental_steeringAcpProviderBridge,
  experimental_probeAcpAgent,
  experimental_registerAcpDialect,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import { enhancedBin } from "./enhanced.js";
import { withEnhancedMaintenance } from "./enhanced-maintenance.js";

experimental_registerAcpDialect(workBuddyDialect);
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
        ...(input.dialectId === undefined
          ? {}
          : { dialectId: input.dialectId }),
      }),
    resolveNativeRoots: (input) =>
      resolveAcpNativeRoots({
        agentId: input.providerId,
        cwd: input.cwd,
        homeDir: os.homedir(),
        env: process.env,
      }),
    "nativeSessionImport.sources": (input) =>
      listAcpSessionSources({
        providerId: input.providerId,
        env: process.env,
        homeDir: os.homedir(),
      }),
    "nativeSessionImport.list": (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown ACP history source "${input.sourceId}"`);
      }
      return listAcpSessions({
        providerId: input.providerId,
        env: process.env,
        homeDir: os.homedir(),
        cursor: input.cursor,
      });
    },
    "nativeSessionImport.read": async (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown ACP history source "${input.sourceId}"`);
      }
      return experimental_fitNativeSessionTranscript(
        await readAcpSessionTranscript({
          providerId: input.providerId,
          env: process.env,
          homeDir: os.homedir(),
          sessionId: input.sessionId,
          cwd: input.cwd,
        }),
      );
    },
  },
});
