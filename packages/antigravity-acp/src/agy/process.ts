import { type ChildProcess, spawn } from "node:child_process";
import * as os from "node:os";
import { Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { parseAgyModelsOutput, toStringEnv } from "./cli";

export const STEER_PLUGIN_NAME = "agy-acp-steer";

export function normalizeExitCode(
  code: number | null,
  signal: NodeJS.Signals | null,
): number {
  if (code !== null) return code;
  if (signal) {
    const sigNum = os.constants.signals[signal];
    return typeof sigNum === "number" ? 128 + sigNum : 1;
  }
  return 1;
}

function execStdout(
  binary: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv },
): Promise<{ exitCode: number; stdout: string } | null> {
  return new Promise((resolve) => {
    let settled = false;
    let child: ChildProcess;
    try {
      child = spawn(binary, args, {
        cwd: options.cwd,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        ...(options.env ? { env: toStringEnv(options.env) } : {}),
      });
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    child.stdout?.on("error", () => {});
    child.once("error", () => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    });
    child.once("close", (code, signal) => {
      if (!settled) {
        settled = true;
        resolve({
          exitCode: normalizeExitCode(code, signal),
          stdout: Buffer.concat(chunks).toString("utf8"),
        });
      }
    });
  });
}

export interface DiscoveredModel {
  value: string;
  name: string;
}

export async function discoverModels(
  binary: string,
  env?: NodeJS.ProcessEnv,
): Promise<DiscoveredModel[]> {
  const result = await execStdout(binary, ["models"], { env });
  if (!result || result.exitCode !== 0) return [];
  return parseAgyModelsOutput(result.stdout);
}

export interface AgyAcpSubprocess {
  readonly child: ChildProcess;
  readonly stream: ReturnType<typeof ndJsonStream>;
  readonly stderr: Readable | null;
  readonly exited: Promise<number>;
  readonly spawnFailed: Promise<never>;
  getSpawnError(): Error | null;
  cleanup(): void;
}

export function spawnAgyAcp(
  binary: string,
  cwd: string,
  env: Record<string, string>,
  extraArgs: readonly string[] = [],
): AgyAcpSubprocess {
  const child = spawn(binary, ["acp", ...extraArgs], {
    cwd,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let spawnError: Error | null = null;
  let rejectSpawn!: (err: Error) => void;
  const spawnFailed = new Promise<never>((_, reject) => {
    rejectSpawn = reject;
  });
  spawnFailed.catch(() => {});
  const exited = new Promise<number>((resolve) => {
    let settled = false;
    child.once("error", () => {
      if (!settled) {
        settled = true;
        resolve(1);
      }
    });
    child.once("close", (code, signal) => {
      if (!settled) {
        settled = true;
        resolve(normalizeExitCode(code, signal));
      }
    });
  });
  child.stdin.on("error", () => {});
  child.stdout.on("error", () => {});
  child.stderr?.on("error", () => {});
  child.once("error", (err) => {
    spawnError = err;
    child.stdin.destroy();
    child.stdout.destroy();
    rejectSpawn(err);
  });
  const stream = ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>,
  );
  return {
    child,
    stream,
    stderr: child.stderr,
    exited,
    spawnFailed,
    getSpawnError: () => spawnError,
    cleanup: () => {
      try {
        if (!child.stdin.destroyed) child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
    },
  };
}

export function extraArgsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const raw = env.AGY_EXTRA_ARGS;
  return raw ? raw.split(/\s+/).filter((s) => s.length > 0) : [];
}

export async function runNonInteractivePrompt(
  binary: string,
  prompt: string,
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): Promise<string> {
  const result = await execStdout(binary, ["-p", prompt], { cwd, env });
  if (!result || result.exitCode !== 0) return "";
  return result.stdout.trim();
}
