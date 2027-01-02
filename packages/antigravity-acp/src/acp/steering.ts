import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { text as readStreamText } from "node:stream/consumers";
import type { StepRow } from "../types";
import type { AcpClient } from "./client";

export class SubmittedSteerError extends Error {}

export function steerIpcPath(
  platform: NodeJS.Platform = process.platform,
  pid: number = process.pid,
  id: string = randomUUID().slice(0, 8),
  tmpDir: string = os.tmpdir(),
): string {
  const name = `agy-acp-steer-${pid}-${id}`;
  if (platform === "win32") {
    return `\\\\.\\pipe\\${name}`;
  }
  return path.join(tmpDir, `${name}.sock`);
}

type SteerDelivery = "confirmed" | "queueRequired" | "queued";

export interface SteerEntry {
  id: string;
  text: string;
  client: Pick<AcpClient, "update">;
  initialNumSteps: number | null;
  resolve: (delivery: SteerDelivery) => void;
  reject: (error: Error) => void;
}

export interface SteerMatch {
  entry: SteerEntry;
  text: string;
}

function rawUserPromptText(row: StepRow): string | null {
  const prompt = row.stepPayload.userPrompt;
  if (!prompt) return null;
  const text = prompt.text || prompt.content?.text;
  return typeof text === "string" ? text : null;
}

export class SteerQueue {
  private lastConfirmedIndex = -1;
  private pending: SteerEntry[] = [];
  private claimed: SteerEntry[] = [];
  private chunkBuffer = "";
  private closed = false;

  enqueue(
    text: string,
    client: Pick<AcpClient, "update">,
  ): Promise<SteerDelivery> {
    if (this.closed) {
      return Promise.reject(new Error("agy steer queue is closed"));
    }
    return new Promise<SteerDelivery>((resolve, reject) => {
      this.pending.push({
        id: randomUUID(),
        text,
        client,
        initialNumSteps: null,
        resolve,
        reject,
      });
    });
  }

  hasClaimed(): boolean {
    return this.claimed.length > 0;
  }

  claim(initialNumSteps: number, nextStepIndex?: () => number): SteerEntry[] {
    if (this.closed || this.claimed.length > 0 || !this.pending.length)
      return [];
    const floor = nextStepIndex
      ? Math.max(initialNumSteps, nextStepIndex())
      : initialNumSteps;
    const batch = this.pending.splice(0);
    for (const entry of batch) {
      entry.initialNumSteps = floor;
      this.claimed.push(entry);
    }
    return batch;
  }

  takeUnclaimed(): SteerEntry | undefined {
    if (this.closed || this.claimed.length > 0) return undefined;
    return this.pending.shift();
  }

  confirmChunk(chunk: string): SteerMatch | null {
    const entry = this.claimed[0];
    if (!entry) return null;
    if (chunk === entry.text || chunk.trim() === entry.text.trim()) {
      this.chunkBuffer = "";
      this.claimed.shift();
      return { entry, text: entry.text };
    }
    const combined = this.chunkBuffer + chunk;
    if (combined === entry.text || combined.trim() === entry.text.trim()) {
      this.chunkBuffer = "";
      this.claimed.shift();
      return { entry, text: entry.text };
    }
    if (entry.text.startsWith(combined)) {
      this.chunkBuffer = combined;
      return null;
    }
    if (entry.text.startsWith(chunk)) {
      this.chunkBuffer = chunk;
      return null;
    }
    this.chunkBuffer = "";
    return null;
  }

  take(row: StepRow): SteerMatch | null {
    const text = rawUserPromptText(row);
    if (text === null) return null;
    const entry = this.claimed[0];
    if (!entry) return null;
    const floor = Math.max(entry.initialNumSteps ?? 0, 1);
    if (row.idx <= this.lastConfirmedIndex || row.idx < floor) return null;
    if (text !== entry.text) return null;
    this.lastConfirmedIndex = row.idx;
    this.claimed.shift();
    return { entry, text };
  }

  failAll(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.chunkBuffer = "";
    for (const entry of this.claimed)
      entry.reject(new SubmittedSteerError(error.message));
    const entries = this.pending;
    this.pending = [];
    this.claimed = [];
    for (const entry of entries) entry.reject(error);
  }
}

export type SteerClaimHandler = (
  conversationId: string,
  initialNumSteps: number,
) =>
  | { ok: true; entries: SteerEntry[] }
  | { ok: false; status: number; message: string };

export class SteerIpc {
  readonly socketPath: string;
  private readonly server: http.Server;
  private readonly unlinkOnClose: boolean;
  private closed = false;

  private constructor(
    socketPath: string,
    server: http.Server,
    unlinkOnClose: boolean,
  ) {
    this.socketPath = socketPath;
    this.server = server;
    this.unlinkOnClose = unlinkOnClose;
  }

  static async create(
    owner: string,
    queue: SteerQueue,
    onConversation: (id: string) => boolean,
    nextStepIndex: () => number,
  ): Promise<SteerIpc> {
    return SteerIpc.createRouter(owner, (conversationId, initialNumSteps) => {
      let bound = false;
      try {
        bound = onConversation(conversationId);
      } catch {
        bound = false;
      }
      if (!bound) {
        return { ok: false, status: 409, message: "conversation mismatch" };
      }
      try {
        return {
          ok: true,
          entries: queue.claim(initialNumSteps, nextStepIndex),
        };
      } catch {
        return {
          ok: false,
          status: 503,
          message: "conversation history unavailable",
        };
      }
    });
  }

  static async createRouter(
    owner: string,
    onClaim: SteerClaimHandler,
  ): Promise<SteerIpc> {
    const unlinkOnClose = process.platform !== "win32";
    const socketPath = steerIpcPath();
    if (unlinkOnClose) {
      fs.rmSync(socketPath, { force: true });
    }

    let ipc: SteerIpc | null = null;
    const server = http.createServer((req, res) => {
      const send = (
        status: number,
        body: string,
        contentType = "text/plain",
      ) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(status, {
          "content-type": contentType,
          "content-length": Buffer.byteLength(body),
        });
        res.end(body);
      };

      void (async () => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (req.method !== "POST" || url.pathname !== "/claim") {
          send(404, "not found");
          return;
        }
        const ownerHeader = req.headers["x-agy-acp-owner"];
        if (ownerHeader !== owner) {
          send(409, "stale owner");
          return;
        }
        let parsed: unknown;
        try {
          const rawBody = await readStreamText(req);
          parsed = JSON.parse(rawBody);
        } catch {
          send(400, "invalid payload");
          return;
        }
        if (
          parsed === null ||
          typeof parsed !== "object" ||
          Array.isArray(parsed)
        ) {
          send(400, "invalid payload");
          return;
        }
        const payload = parsed as {
          conversationId?: unknown;
          initialNumSteps?: unknown;
        };
        if (
          typeof payload.conversationId !== "string" ||
          payload.conversationId.trim().length === 0
        ) {
          send(400, "invalid conversation id");
          return;
        }
        if (
          typeof payload.initialNumSteps !== "number" ||
          !Number.isInteger(payload.initialNumSteps) ||
          payload.initialNumSteps < 0
        ) {
          send(400, "invalid initial step");
          return;
        }
        if (ipc?.closed) {
          send(409, "stale owner");
          return;
        }
        const result = onClaim(payload.conversationId, payload.initialNumSteps);
        if (!result.ok) {
          send(result.status, result.message);
          return;
        }
        const messages = result.entries.map(({ id, text }) => ({ id, text }));
        send(200, JSON.stringify({ owner, messages }), "application/json");
      })().catch(() => {
        if (!res.writableEnded && !res.destroyed) {
          try {
            send(500, "internal error");
          } catch {}
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener("listening", onListening);
        if (unlinkOnClose) {
          try {
            fs.rmSync(socketPath, { force: true });
          } catch {}
        }
        reject(err);
      };
      const onListening = () => {
        server.removeListener("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(socketPath);
    });

    ipc = new SteerIpc(socketPath, server, unlinkOnClose);
    return ipc;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.server.close();
    this.server.closeAllConnections();
    if (this.unlinkOnClose) {
      fs.rmSync(this.socketPath, { force: true });
    }
  }
}
