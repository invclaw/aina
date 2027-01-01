import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { client, RequestError } from "@agentclientprotocol/sdk";
import {
  conversationDbPath,
  READ_ONLY_DB_OPTIONS,
} from "../conversation/database";
import {
  AGY_CHECKPOINT_KEY,
  AGY_FULL_SUPPORT_BASELINE,
  buildAgyExecutionEnv,
  evaluateAgyForkInitializeResult,
  meetsAgyBaseline,
} from "./cli";
import { spawnAgyAcp } from "./process";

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
  const db = new DatabaseSync(
    conversationDbPath(dir, id),
    READ_ONLY_DB_OPTIONS,
  );
  try {
    const row = db
      .prepare("SELECT idx FROM steps ORDER BY idx DESC LIMIT 1")
      .get();
    if (!row || typeof row.idx !== "number")
      throw new Error("Missing forked AGY history");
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
  let sourceDb: DatabaseSync | undefined;
  let forkedDb: DatabaseSync | undefined;
  try {
    sourceDb = new DatabaseSync(sourceFile, READ_ONLY_DB_OPTIONS);
    forkedDb = new DatabaseSync(forkedFile, READ_ONLY_DB_OPTIONS);
    const sourceCounts = sourceDb
      .prepare(
        "SELECT SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS agent_count FROM steps WHERE idx <= ?",
      )
      .get(STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT, checkpoint.stepIdx);
    const forkedCounts = forkedDb
      .prepare(
        "SELECT SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS user_count, SUM(CASE WHEN step_type = ? THEN 1 ELSE 0 END) AS agent_count FROM steps",
      )
      .get(STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT);
    const sourceUsers =
      typeof sourceCounts?.user_count === "number"
        ? sourceCounts.user_count
        : 0;
    const sourceAgents =
      typeof sourceCounts?.agent_count === "number"
        ? sourceCounts.agent_count
        : 0;
    const forkedUsers =
      typeof forkedCounts?.user_count === "number"
        ? forkedCounts.user_count
        : 0;
    const forkedAgents =
      typeof forkedCounts?.agent_count === "number"
        ? forkedCounts.agent_count
        : 0;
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
    try {
      sourceDb?.close();
    } catch {}
    try {
      forkedDb?.close();
    } catch {}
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
  const db = new DatabaseSync(file, READ_ONLY_DB_OPTIONS);
  try {
    const row = db
      .prepare(
        "SELECT idx, step_type FROM steps WHERE idx > ? AND idx <= ? AND step_type IN (?, ?) ORDER BY idx DESC LIMIT 1",
      )
      .get(after, end, STEP_TYPE_USER_PROMPT, STEP_TYPE_AGENT_TEXT);
    if (
      row?.step_type === STEP_TYPE_AGENT_TEXT &&
      typeof row.idx === "number"
    ) {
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
  appDataDir?: string,
) {
  const checkpoint = parseAgyCheckpoint(messageId);
  const proc = spawnAgyAcp(
    binary,
    cwd,
    buildAgyExecutionEnv(env ?? process.env, binary),
    appDataDir,
  );
  const timeout = setTimeout(() => {
    try {
      proc.child.kill();
    } catch {}
  }, 30000);
  try {
    return await Promise.race([
      proc.spawnFailed,
      client({ name: "agy-acp" }).connectWith(proc.stream, async (ctx) => {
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
      }),
    ]);
  } catch (err) {
    const spawnError = proc.getSpawnError();
    if (spawnError) throw spawnError;
    throw err;
  } finally {
    clearTimeout(timeout);
    proc.cleanup();
  }
}
