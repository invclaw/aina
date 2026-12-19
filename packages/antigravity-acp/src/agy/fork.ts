import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { client, ndJsonStream, RequestError } from "@agentclientprotocol/sdk";
import { conversationDbPath } from "../conversation/database";
import {
  AGY_CHECKPOINT_KEY,
  AGY_FULL_SUPPORT_BASELINE,
  buildAgyExecutionEnv,
  evaluateAgyForkInitializeResult,
  meetsAgyBaseline,
} from "./cli";

export const checkpointKey = AGY_CHECKPOINT_KEY;

export function supportsTurnFork(version: string) {
  return meetsAgyBaseline(version);
}

export function forkCapability(version: string) {
  if (supportsTurnFork(version)) return { _meta: { [checkpointKey]: true } };
  return meetsAgyBaseline(version, "1.5.23") ? {} : undefined;
}

export function forkLastStep(dir: string, id: string) {
  const db = new Database(conversationDbPath(dir, id), { readonly: true });
  try {
    const row = db
      .query<{ idx: number }, []>(
        "SELECT idx FROM steps ORDER BY idx DESC LIMIT 1",
      )
      .get();
    if (!row) throw new Error("Missing forked AGY history");
    return row.idx;
  } finally {
    db.close();
  }
}

export function assertForkCheckpointBoundary(
  dir: string,
  sourceId: string,
  forkedId: string,
  checkpoint: string,
): void {
  const match = /^step-(\d+)$/.exec(checkpoint);
  if (!match) {
    throw RequestError.invalidParams(undefined, "Invalid AGY checkpoint");
  }
  const stepIdx = Number(match[1]);
  const sourceFile = conversationDbPath(dir, sourceId);
  const forkedFile = conversationDbPath(dir, forkedId);
  if (!existsSync(sourceFile) || !existsSync(forkedFile)) return;
  const sourceDb = new Database(sourceFile, { readonly: true });
  const forkedDb = new Database(forkedFile, { readonly: true });
  try {
    const sourceCounts = sourceDb
      .query<
        { user_count: number | null; agent_count: number | null },
        [number]
      >(
        "SELECT SUM(CASE WHEN step_type = 14 THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = 15 THEN 1 ELSE 0 END) AS agent_count FROM steps WHERE idx <= ?",
      )
      .get(stepIdx);
    const forkedCounts = forkedDb
      .query<{ user_count: number | null; agent_count: number | null }, []>(
        "SELECT SUM(CASE WHEN step_type = 14 THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = 15 THEN 1 ELSE 0 END) AS agent_count FROM steps",
      )
      .get();
    const sourceUsers = sourceCounts?.user_count ?? 0;
    const sourceAgents = sourceCounts?.agent_count ?? 0;
    const forkedUsers = forkedCounts?.user_count ?? 0;
    const forkedAgents = forkedCounts?.agent_count ?? 0;
    if (forkedUsers > sourceUsers || forkedAgents > sourceAgents) {
      throw new Error(
        `AGY forked past requested checkpoint ${checkpoint} instead of preserving the checkpoint boundary; upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
      );
    }
  } finally {
    sourceDb.close();
    forkedDb.close();
  }
}

export function turnCheckpoint(
  dir: string,
  id: string,
  after: number,
  end: number,
) {
  const file = conversationDbPath(dir, id);
  if (!existsSync(file)) return;
  const db = new Database(file, { readonly: true });
  try {
    const row = db
      .query<{ idx: number; step_type: number }, [number, number]>(
        "SELECT idx, step_type FROM steps WHERE idx > ? AND idx <= ? AND step_type IN (14,15) ORDER BY idx DESC LIMIT 1",
      )
      .get(after, end);
    if (row?.step_type === 15) {
      return `step-${row.idx}`;
    }
  } finally {
    db.close();
  }
}

export async function forkConversation(
  binary: string,
  cwd: string,
  sessionId: string,
  messageId: unknown,
  env?: NodeJS.ProcessEnv,
) {
  if (
    messageId !== undefined &&
    (typeof messageId !== "string" || !/^step-\d+$/.test(messageId))
  ) {
    throw RequestError.invalidParams(undefined, "Invalid AGY checkpoint");
  }
  const child = Bun.spawn([binary, "acp"], {
    cwd,
    env: buildAgyExecutionEnv(env ?? process.env, binary),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const timeout = setTimeout(() => child.kill(), 30000);
  try {
    const stream = ndJsonStream(
      new WritableStream<Uint8Array>({
        async write(bytes) {
          await child.stdin.write(bytes);
          await child.stdin.flush();
        },
      }),
      child.stdout,
    );
    return await client({ name: "agy-acp" }).connectWith(
      stream,
      async (ctx) => {
        const info = await ctx.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: {},
        });
        const forkEval = evaluateAgyForkInitializeResult(info, { binary });
        if (!forkEval.supported) {
          throw new Error(
            forkEval.reason ??
              `AGY does not advertise ACP session/fork support. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
          );
        }
        if (messageId !== undefined && !forkEval.checkpointSupported) {
          throw new Error(
            forkEval.reason ??
              `AGY does not support historical checkpoint forks. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
          );
        }
        const result = await ctx.request("session/fork", {
          sessionId,
          cwd,
          mcpServers: [],
          ...(messageId === undefined
            ? {}
            : {
                _meta: { jetbrains: { air: { fork: { messageId } } } },
              }),
        });
        if (!result.sessionId || result.sessionId === sessionId) {
          throw new Error("AGY did not create an independent conversation");
        }
        return result.sessionId;
      },
    );
  } finally {
    clearTimeout(timeout);
    void child.stdin.end();
    child.kill();
  }
}
