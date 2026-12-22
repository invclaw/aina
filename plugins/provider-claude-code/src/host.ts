import os from "node:os";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  claudeExecutionEnv,
  resolveClaudeExecution,
} from "./execution-context.js";
import {
  experimental_defineHostEntry,
  experimental_fitNativeSessionTranscript,
  experimental_nativeRootsHostContract,
  experimental_sessionImportHostContract,
} from "@get-bb/plugin-sdk/host";
import { resolveClaudeNativeRoots } from "./native-roots.js";
import {
  listClaudeSessions,
  listClaudeSessionSources,
  readClaudeSessionTranscript,
} from "./native-session-import.js";

export { experimental_providerBridge } from "./bridge/bridge.js";

const claudeHostContract = defineRpcContract({
  ...experimental_nativeRootsHostContract,
  ...experimental_sessionImportHostContract,
});

export default experimental_defineHostEntry({
  contract: claudeHostContract,
  handlers: {
    resolveNativeRoots: (input) =>
      resolveClaudeNativeRoots({
        cwd: input.cwd,
        homeDir: os.homedir(),
        env: claudeExecutionEnv(
          resolveClaudeExecution(input.experimental_providerOptions),
          process.env,
        ),
      }),
    "nativeSessionImport.sources": (input) =>
      listClaudeSessionSources({
        env: claudeExecutionEnv(
          resolveClaudeExecution(input.providerOptions),
          process.env,
        ),
        homeDir: os.homedir(),
      }),
    "nativeSessionImport.list": (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown Claude session source "${input.sourceId}"`);
      }
      return listClaudeSessions({
        env: claudeExecutionEnv(
          resolveClaudeExecution(input.providerOptions),
          process.env,
        ),
        homeDir: os.homedir(),
        cursor: input.cursor,
      });
    },
    "nativeSessionImport.read": async (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown Claude session source "${input.sourceId}"`);
      }
      return experimental_fitNativeSessionTranscript(
        await readClaudeSessionTranscript({
          env: claudeExecutionEnv(
            resolveClaudeExecution(input.providerOptions),
            process.env,
          ),
          homeDir: os.homedir(),
          sessionId: input.sessionId,
          cwd: input.cwd,
        }),
      );
    },
  },
});
