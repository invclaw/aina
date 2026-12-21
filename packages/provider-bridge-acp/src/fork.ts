import type { z } from "zod";
import type { AcpAgentCapabilities } from "./client/capabilities.js";
import type {
  AcpConfigOption,
  AcpSessionModels,
  AcpSessionUpdate,
} from "./wire.js";

export interface AcpForkAgent {
  request<TResult>(
    method: string,
    params: Record<string, unknown>,
    resultSchema: z.ZodType<TResult>,
    timeoutMs?: number,
  ): Promise<TResult>;
}

export interface AcpForkRequest {
  readonly sourceSessionId: string;
  readonly cwd: string;
  readonly checkpointId?: string;
  readonly timeoutMs: number;
}

export interface AcpForkResult {
  readonly sessionId: string;
  readonly configOptions?: readonly AcpConfigOption[];
  readonly models?: AcpSessionModels;
}

export interface AcpForkDiscardRequest {
  readonly sourceSessionId: string;
  readonly discardSessionId: string;
  readonly timeoutMs: number;
}

export interface AcpForkProbeResult {
  readonly fork: boolean;
  readonly checkpointFork: boolean;
}

export interface AcpSessionFork {
  readonly supportsCheckpoint: boolean;
  readonly requiresSourceOwnership: boolean;
  readonly sourceLoadMeta?: Readonly<Record<string, unknown>>;
  probe?(
    agent: AcpForkAgent,
    capabilities: AcpAgentCapabilities,
  ): Promise<AcpForkProbeResult>;
  fork(agent: AcpForkAgent, request: AcpForkRequest): Promise<AcpForkResult>;
  discard?(agent: AcpForkAgent, request: AcpForkDiscardRequest): Promise<void>;
  checkpointFromPromptResult?(result: unknown): string | undefined;
  checkpointFromSessionUpdate?(update: AcpSessionUpdate): string | undefined;
}
