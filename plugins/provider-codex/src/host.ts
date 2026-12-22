import os from "node:os";
import {
  codexExecutionEnv,
  resolveCodexExecution,
} from "./execution-context.js";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  experimental_defineHostEntry,
  experimental_fitNativeSessionTranscript,
  experimental_nativeRootsHostContract,
  experimental_sessionImportHostContract,
  type ExperimentalNativeRootsResolveAnswer,
} from "@get-bb/plugin-sdk/host";
import {
  completeCodexInference,
  transcribeCodexVoice,
} from "./ai/chatgpt-client.js";
import { readCodexAuthCredentials } from "./ai/codex-auth.js";
import { AiServiceFailure, toAiServiceFailure } from "./ai/failure.js";
import { disposeCodexAiTransport } from "./ai/fetch.js";
import {
  codexAiHostContract,
  type CodexAiStatus,
  type CodexAiTextResult,
} from "./ai/host-contract.js";
import { resolveCodexNativeRoots } from "./native-roots.js";
import {
  discoverCodexSessionSources,
  listCodexSessions,
  readCodexSessionHistory,
  resolveCodexSourceHome,
  resolveConfiguredCodexHome,
} from "./native-session-import.js";

export { experimental_providerBridge } from "./bridge/bridge.js";

const codexHostContract = defineRpcContract({
  ...codexAiHostContract,
  ...experimental_nativeRootsHostContract,
  ...experimental_sessionImportHostContract,
});

async function textResult(work: Promise<string>): Promise<CodexAiTextResult> {
  try {
    return { ok: true, text: await work };
  } catch (error) {
    return toAiServiceFailure(error);
  }
}

export default experimental_defineHostEntry({
  contract: codexHostContract,
  dispose: disposeCodexAiTransport,
  handlers: {
    resolveNativeRoots: (
      input,
    ): Promise<ExperimentalNativeRootsResolveAnswer> =>
      resolveCodexNativeRoots({
        homeDir: os.homedir(),
        env: codexExecutionEnv(
          resolveCodexExecution(input.experimental_providerOptions),
          process.env,
        ),
      }),
    "codex.ai.complete": (input, context) =>
      textResult(completeCodexInference(input, context.signal)),
    "codex.ai.transcribe": (input, context) =>
      textResult(transcribeCodexVoice(input, context.signal)),
    "codex.ai.status": async (): Promise<CodexAiStatus> => {
      try {
        const credentials = await readCodexAuthCredentials(process.env);
        if (credentials.type === "chatgpt" && credentials.expired) {
          return {
            ready: false,
            message:
              "Your Codex session expired. Run `codex login` on the primary machine to sign in",
          };
        }
        return { ready: true };
      } catch (error) {
        return {
          ready: false,
          message:
            error instanceof AiServiceFailure &&
            error.detailCode !== "codex_auth_missing"
              ? error.message
              : "Run `codex login` on the primary machine to sign in",
        };
      }
    },
    "nativeSessionImport.sources": async (input) => {
      const env = codexExecutionEnv(
        resolveCodexExecution(input.providerOptions),
        process.env,
      );
      return discoverCodexSessionSources(
        resolveConfiguredCodexHome(env, os.homedir()),
        os.homedir(),
      );
    },
    "nativeSessionImport.list": async (input) => {
      const env = codexExecutionEnv(
        resolveCodexExecution(input.providerOptions),
        process.env,
      );
      const home = await resolveCodexSourceHome({
        configuredHome: resolveConfiguredCodexHome(env, os.homedir()),
        sourceId: input.sourceId,
        discoveryRoot: os.homedir(),
      });
      return listCodexSessions({
        home,
        cursor: input.cursor,
      });
    },
    "nativeSessionImport.read": async (input) => {
      const env = codexExecutionEnv(
        resolveCodexExecution(input.providerOptions),
        process.env,
      );
      const home = await resolveCodexSourceHome({
        configuredHome: resolveConfiguredCodexHome(env, os.homedir()),
        sourceId: input.sourceId,
        discoveryRoot: os.homedir(),
      });
      return experimental_fitNativeSessionTranscript(
        await readCodexSessionHistory({
          home,
          sessionId: input.sessionId,
          cwd: input.cwd,
        }),
      );
    },
  },
});
