import type {
  ExperimentalNativeSessionSource as NativeSessionSource,
  ExperimentalNativeSessionSummary as NativeSessionSummary,
  ExperimentalNativeSessionTranscript as NativeSessionTranscript,
} from "@get-bb/plugin-sdk/host";
import {
  listCodeBuddySessions,
  listCodeBuddySessionSources,
  readCodeBuddySessionTranscript,
} from "./native-session-import-codebuddy.js";
import {
  listCursorSessions,
  listCursorSessionSources,
  readCursorSessionTranscript,
} from "./native-session-import-cursor.js";

const CURSOR_PROVIDER_IDS = new Set(["acp-cursor", "acp-cursor-sdk"]);
const CODEBUDDY_PROVIDER_IDS = new Set(["acp-codebuddy-code", "acp-codebuddy"]);

export async function listAcpSessionSources(args: {
  providerId: string;
  env: NodeJS.ProcessEnv;
  homeDir?: string;
}): Promise<{ supported: boolean; sources: NativeSessionSource[] }> {
  if (CURSOR_PROVIDER_IDS.has(args.providerId)) {
    return listCursorSessionSources(args);
  }
  if (CODEBUDDY_PROVIDER_IDS.has(args.providerId)) {
    return listCodeBuddySessionSources(args);
  }
  return { supported: false, sources: [] };
}

export async function listAcpSessions(args: {
  providerId: string;
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  cursor?: string;
}): Promise<{
  available: boolean;
  sessions: NativeSessionSummary[];
  nextCursor: string | null;
}> {
  if (CURSOR_PROVIDER_IDS.has(args.providerId)) {
    return listCursorSessions(args);
  }
  if (CODEBUDDY_PROVIDER_IDS.has(args.providerId)) {
    return listCodeBuddySessions(args);
  }
  return {
    available: false,
    sessions: [],
    nextCursor: null,
  };
}

export async function readAcpSessionTranscript(args: {
  providerId: string;
  env: NodeJS.ProcessEnv;
  homeDir?: string;
  sessionId: string;
  cwd?: string;
}): Promise<NativeSessionTranscript> {
  if (CURSOR_PROVIDER_IDS.has(args.providerId)) {
    return readCursorSessionTranscript(args);
  }
  if (CODEBUDDY_PROVIDER_IDS.has(args.providerId)) {
    return readCodeBuddySessionTranscript(args);
  }
  throw new Error(
    `Native session import is not supported for provider "${args.providerId}".`,
  );
}
