import { homedir } from "node:os";
import { defineRpcContract } from "@get-bb/plugin-sdk";
import {
  experimental_defineHostEntry,
  experimental_fitNativeSessionTranscript,
  experimental_nativeRootsHostContract,
  experimental_sessionImportHostContract,
} from "@get-bb/plugin-sdk/host";
import { resolvePiNativeRoots } from "./native-roots.js";
import {
  listPiSessions,
  listPiSessionSources,
  readPiSessionTranscript,
} from "./native-session-import.js";

export { experimental_providerBridge } from "./bridge/bridge.js";

const piHostContract = defineRpcContract({
  ...experimental_nativeRootsHostContract,
  ...experimental_sessionImportHostContract,
});

export default experimental_defineHostEntry({
  contract: piHostContract,
  handlers: {
    resolveNativeRoots: () =>
      resolvePiNativeRoots({ homeDir: homedir(), env: process.env }),
    "nativeSessionImport.sources": () =>
      listPiSessionSources({ env: process.env, homeDir: homedir() }),
    "nativeSessionImport.list": (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown Pi session source "${input.sourceId}"`);
      }
      return listPiSessions({
        env: process.env,
        homeDir: homedir(),
        cursor: input.cursor,
      });
    },
    "nativeSessionImport.read": async (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(`Unknown Pi session source "${input.sourceId}"`);
      }
      return experimental_fitNativeSessionTranscript(
        await readPiSessionTranscript({
          env: process.env,
          homeDir: homedir(),
          sessionId: input.sessionId,
          cwd: input.cwd,
        }),
      );
    },
  },
});
