import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable, Writable } from "node:stream";
import { ndJsonStream } from "@agentclientprotocol/sdk";
import { parseAgyModelsOutput, toStringEnv } from "./cli";

export const MAX_PROMPT_ARG_LENGTH = 64 * 1024;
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

export interface AgyChildProcess {
  readonly stderr: Readable | null;
  readonly exited: Promise<number>;
  kill(signal?: NodeJS.Signals | number): boolean;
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

export function preparePromptArg(
  prompt: string,
  sessionId?: string,
): { promptArg: string; tempFilePath?: string } {
  if (prompt.length <= MAX_PROMPT_ARG_LENGTH) {
    return { promptArg: prompt };
  }
  const tempDir = os.tmpdir();
  const filename = `agy-prompt-${sessionId ?? "turn"}-${Date.now()}.md`;
  const tempFilePath = path.join(tempDir, filename);
  fs.writeFileSync(tempFilePath, prompt, "utf-8");
  const promptArg = `Please read the prompt and context in ${tempFilePath} using view_file and follow the instructions in it.`;
  return { promptArg, tempFilePath };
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

export interface AgyArgsOptions {
  appDataDir?: string;
  workingDir: string;
  additionalDirs?: string[];
  conversationId: string | null;
  modelId: string | null;
  permissionMode: string | null;
  sandbox?: boolean;
  prompt: string;
  extraArgs?: string[];
}

export function buildAgyArgs(opts: AgyArgsOptions): string[] {
  const args: string[] = [];
  const hasExplicitAppDataDir = (opts.extraArgs ?? []).some(
    (arg) =>
      arg === "--app_data_dir" ||
      arg === "--app-data-dir" ||
      arg.startsWith("--app_data_dir=") ||
      arg.startsWith("--app-data-dir="),
  );
  if (
    opts.appDataDir &&
    opts.appDataDir !== "antigravity-cli" &&
    !hasExplicitAppDataDir
  ) {
    args.push("--app_data_dir", opts.appDataDir);
  }
  args.push("--add-dir", opts.workingDir);
  for (const dir of opts.additionalDirs ?? []) {
    args.push("--add-dir", dir);
  }
  if (opts.conversationId) args.push("--conversation", opts.conversationId);
  if (opts.modelId) args.push("--model", opts.modelId);
  if (opts.permissionMode === "plan") {
    args.push("--mode", "plan");
  } else {
    args.push("--mode", "accept-edits");
  }
  args.push("--dangerously-skip-permissions");
  if (opts.sandbox) {
    args.push("--sandbox");
  }
  args.push("--print-timeout", "0");
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  args.push("-p", opts.prompt);
  return args;
}

export function spawnAgy(
  binary: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
): AgyChildProcess {
  const child = spawn(binary, args, {
    cwd,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
    ...(env ? { env } : {}),
  });
  const exited = new Promise<number>((resolve, reject) => {
    let settled = false;
    child.once("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.once("close", (code, signal) => {
      if (!settled) {
        settled = true;
        resolve(normalizeExitCode(code, signal));
      }
    });
  });
  exited.catch(() => {});
  return {
    stderr: child.stderr,
    exited,
    kill: (signal) => child.kill(signal),
  };
}

export interface AgyAcpSubprocess {
  readonly child: ChildProcess;
  readonly stream: ReturnType<typeof ndJsonStream>;
  readonly spawnFailed: Promise<never>;
  getSpawnError(): Error | null;
  cleanup(): void;
}

export function spawnAgyAcp(
  binary: string,
  cwd: string,
  env: Record<string, string>,
  appDataDir?: string,
): AgyAcpSubprocess {
  const acpArgs =
    appDataDir && appDataDir !== "antigravity-cli"
      ? ["acp", "--app-data-dir", appDataDir]
      : ["acp"];
  const child = spawn(binary, acpArgs, {
    cwd,
    env,
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  let spawnError: Error | null = null;
  let rejectSpawn!: (err: Error) => void;
  const spawnFailed = new Promise<never>((_, reject) => {
    rejectSpawn = reject;
  });
  spawnFailed.catch(() => {});
  child.stdin.on("error", () => {});
  child.stdout.on("error", () => {});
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
