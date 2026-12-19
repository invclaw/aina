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

const STEP_TYPE_USER_PROMPT = 14;
const STEP_TYPE_AGENT_TEXT = 15;

export interface AgyCheckpoint {
  readonly id: string;
  readonly stepIdx: number;
}

function isAgyCheckpoint(value: unknown): value is AgyCheckpoint {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "stepIdx" in value &&
    typeof value.id === "string" &&
    typeof value.stepIdx === "number" &&
    /^step-\d+$/.test(value.id) &&
    Number.isInteger(value.stepIdx) &&
    value.stepIdx >= 0
  );
}

export function parseAgyCheckpoint(value: unknown): AgyCheckpoint | undefined {
  if (value === undefined) return undefined;
  if (isAgyCheckpoint(value)) return value;
  if (typeof value !== "string") {
    throw RequestError.invalidParams(undefined, "Invalid AGY checkpoint");
  }
  const match = /^step-(\d+)$/.exec(value);
  if (!match) {
    throw RequestError.invalidParams(undefined, "Invalid AGY checkpoint");
  }
  return { id: value, stepIdx: Number(match[1]) };
}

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
  checkpoint: AgyCheckpoint,
): void {
  const sourceFile = conversationDbPath(dir, sourceId);
  const forkedFile = conversationDbPath(dir, forkedId);
  if (!existsSync(sourceFile) || !existsSync(forkedFile)) return;
  const sourceDb = new Database(sourceFile, { readonly: true });
  const forkedDb = new Database(forkedFile, { readonly: true });
  try {
    const sourceCounts = sourceDb
      .query<
        { user_count: number | null; agent_count: number | null },
        [number, number, number]
      >(
        "SELECT SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS agent_count FROM steps WHERE idx <= ?",
      )
      .get(STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT, checkpoint.stepIdx);
    const forkedCounts = forkedDb
      .query<
        { user_count: number | null; agent_count: number | null },
        [number, number]
      >(
        "SELECT SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS agent_count FROM steps",
      )
      .get(STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT);
    const sourceUsers = sourceCounts?.user_count ?? 0;
    const sourceAgents = sourceCounts?.agent_count ?? 0;
    const forkedUsers = forkedCounts?.user_count ?? 0;
    const forkedAgents = forkedCounts?.agent_count ?? 0;
    if (forkedUsers > sourceUsers || forkedAgents > sourceAgents) {
      throw new Error(
        `AGY forked past requested checkpoint ${checkpoint.id} instead of preserving the checkpoint boundary; upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
      );
    }
    if (forkedUsers < sourceUsers || forkedAgents < sourceAgents) {
      throw new Error(
        `AGY omitted history before requested checkpoint ${checkpoint.id} instead of preserving the checkpoint boundary.`,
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
      .query<
        { idx: number; step_type: number },
        [number, number, number, number]
      >(
        "SELECT idx, step_type FROM steps WHERE idx > ? AND idx <= ? AND step_type IN (?, ?) ORDER BY idx DESC LIMIT 1",
      )
      .get(after, end, STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT);
    if (row?.step_type === STEP_TYPE_AGENT_TEXT) {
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
  messageId: AgyCheckpoint | unknown,
  env?: NodeJS.ProcessEnv,
) {
  const checkpoint = parseAgyCheckpoint(messageId);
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
        if (checkpoint !== undefined && !forkEval.checkpointSupported) {
          throw new Error(
            forkEval.reason ??
              `AGY does not support historical checkpoint forks. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer.`,
          );
        }
        const result = await ctx.request("session/fork", {
          sessionId,
          cwd,
          mcpServers: [],
          ...(checkpoint === undefined
            ? {}
            : {
                _meta: {
                  jetbrains: { air: { fork: { messageId: checkpoint.id } } },
                },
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
