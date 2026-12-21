import { z } from "zod";
import { buildProviderCliEnv } from "@bb/provider-bridge-protocol/bridge-kit";
import {
  AcpAgentExitedError,
  createAcpAgentConnection,
  requestAcpInitialize,
} from "./bridge/agent-connection.js";
import { resolveAcpDialect } from "./dialect.js";
import type { AcpForkAgent } from "./fork.js";

const PROBE_TIMEOUT_MS = 10_000;

export interface AcpAgentProbeRequest {
  command: string;
  args: readonly string[];
  env?: Record<string, string>;
  cwd: string;
  dialectId?: string;
  timeoutMs?: number;
}

export type AcpAgentProbe =
  | {
      reachable: true;
      fork: boolean;
      checkpointFork?: boolean;
    }
  | { reachable: false; reason: string };

function describe(error: unknown): string {
  if (error instanceof AcpAgentExitedError) {
    return `the agent exited before it answered initialize: ${error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

export async function probeAcpAgent(
  request: AcpAgentProbeRequest,
): Promise<AcpAgentProbe> {
  const timeoutMs = request.timeoutMs ?? PROBE_TIMEOUT_MS;
  let connection: ReturnType<typeof createAcpAgentConnection> | undefined;
  try {
    connection = createAcpAgentConnection({
      command: request.command,
      args: [...request.args],
      cwd: request.cwd,
      env: buildProviderCliEnv(request.env),
      recordThreadId: null,
      onNotification: () => {},
      onRequest: (_method, _params, responder) => {
        responder.error(-32601, "bb is probing this agent's capabilities");
      },
      onExit: () => {},
    });
  } catch (error) {
    return { reachable: false, reason: describe(error) };
  }

  const connected = connection;
  const dialect = resolveAcpDialect({
    ...(request.dialectId === undefined
      ? {}
      : { dialectId: request.dialectId }),
    command: request.command,
  });
  const deadline = Date.now() + timeoutMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `the agent did not answer initialize within ${timeoutMs}ms`,
          ),
        ),
      timeoutMs,
    );
    timer.unref?.();
  });

  try {
    const result = await Promise.race([
      requestAcpInitialize(connected, {
        fsAccess: true,
      }),
      timeout,
    ]);
    if (result.session.fork) {
      return {
        reachable: true,
        fork: true,
        checkpointFork: result.session.checkpointFork,
      };
    }
    const dialectFork = dialect.fork?.(result);
    if (dialectFork === undefined) {
      return {
        reachable: true,
        fork: false,
        checkpointFork: false,
      };
    }
    if (dialectFork.probe === undefined) {
      return {
        reachable: true,
        fork: true,
        checkpointFork: dialectFork.supportsCheckpoint,
      };
    }
    const forkAgent: AcpForkAgent = {
      request: (method, params, resultSchema, requestTimeoutMs) =>
        connected.request({
          method,
          params,
          resultSchema,
          timeoutMs: requestTimeoutMs ?? Math.max(1, deadline - Date.now()),
        }),
    };
    const probed = await Promise.race([
      dialectFork.probe(forkAgent, result),
      timeout,
    ]);
    return {
      reachable: true,
      fork: probed.fork,
      checkpointFork: probed.checkpointFork,
    };
  } catch (error) {
    return { reachable: false, reason: describe(error) };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    void connected.kill().catch((error: unknown) => {
      process.stderr.write(
        `acp probe: stopping "${request.command}" failed: ${describe(error)}\n`,
      );
    });
  }
}

export const acpAgentProbeSchema: z.ZodType<AcpAgentProbe> = z.union([
  z.object({
    reachable: z.literal(true),
    fork: z.boolean(),
    checkpointFork: z.boolean().optional(),
  }),
  z.object({ reachable: z.literal(false), reason: z.string() }),
]);
