import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";

export const PI_BRIDGE_SESSION_DIR_ENV = "BB_PI_BRIDGE_SESSION_DIR";
const NATIVE_PI_SESSION_ID_RE = /^[a-f0-9-]{32,64}$/u;

interface ResolvePiBridgeSessionDirArgs {
  env: NodeJS.ProcessEnv;
  bridgeDataDir: string | undefined;
}

interface ResolvePiSessionFilePathArgs extends ResolvePiBridgeSessionDirArgs {
  threadId: string;
}

export function resolvePiBridgeSessionDir(
  args: ResolvePiBridgeSessionDirArgs,
): string {
  const configuredSessionDir = args.env[PI_BRIDGE_SESSION_DIR_ENV]?.trim();
  if (configuredSessionDir) {
    return resolve(configuredSessionDir);
  }

  if (args.bridgeDataDir === undefined) {
    throw new Error(
      `The Pi bridge has no session directory: it was not started with a data directory and ${PI_BRIDGE_SESSION_DIR_ENV} is not set.`,
    );
  }
  return join(args.bridgeDataDir, "sessions");
}

export function resolvePiSessionFilePath(
  args: ResolvePiSessionFilePathArgs,
): string {
  const fileName = `${sanitizeSessionKey(args.threadId)}.jsonl`;
  const sessionDir = resolvePiBridgeSessionDir(args);
  const sessionFile = join(sessionDir, fileName);
  if (!args.env[PI_BRIDGE_SESSION_DIR_ENV]?.trim()) {
    adoptLegacySessionFile(sessionDir, sessionFile, fileName);
  }
  if (!existsSync(sessionFile)) {
    adoptNativePiSessionFile(sessionDir, sessionFile, args.threadId, args.env);
  }
  return sessionFile;
}

function adoptLegacySessionFile(
  sessionDir: string,
  sessionFile: string,
  fileName: string,
): void {
  const legacyFile = join(homedir(), ".bb", "pi-bridge-sessions", fileName);
  if (existsSync(sessionFile) || !existsSync(legacyFile)) {
    return;
  }
  mkdirSync(sessionDir, { recursive: true });
  copyFileSync(legacyFile, sessionFile);
}

function resolveNativePiSessionsRoot(env: NodeJS.ProcessEnv): string {
  const home = homedir();
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  const agentDir = configured
    ? configured === "~"
      ? home
      : configured.startsWith("~/")
        ? join(home, configured.slice(2))
        : resolve(configured)
    : join(home, ".pi", "agent");
  return join(agentDir, "sessions");
}

function verifyNativePiHeader(filePath: string, threadId: string): boolean {
  let fd: number | null = null;
  try {
    const info = statSync(filePath);
    if (!info.isFile() || info.size === 0) return false;
    fd = openSync(filePath, "r");
    const length = Math.min(info.size, 8192);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, 0);
    const newline = buffer.indexOf(10);
    const firstLine = (
      newline >= 0 ? buffer.subarray(0, newline) : buffer
    ).toString("utf8");
    const parsed = JSON.parse(firstLine) as {
      type?: unknown;
      id?: unknown;
      version?: unknown;
    };
    return (
      parsed.type === "session" &&
      parsed.id === threadId &&
      (parsed.version === 2 || parsed.version === 3)
    );
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      closeSync(fd);
    }
  }
}

function adoptNativePiSessionFile(
  sessionDir: string,
  sessionFile: string,
  threadId: string,
  env: NodeJS.ProcessEnv,
): void {
  if (!NATIVE_PI_SESSION_ID_RE.test(threadId)) return;
  const nativeRoot = resolveNativePiSessionsRoot(env);
  if (!existsSync(nativeRoot)) return;
  let resolvedRoot: string;
  try {
    resolvedRoot = realpathSync(nativeRoot);
  } catch {
    return;
  }

  const candidates: string[] = [];
  const checkFile = (filePath: string) => {
    const stem = basename(filePath, ".jsonl");
    if (stem.split("_").at(-1) !== threadId) return;
    try {
      const real = realpathSync(filePath);
      const rel = relative(resolvedRoot, real);
      if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return;
      if (verifyNativePiHeader(real, threadId)) {
        candidates.push(real);
      }
    } catch {
      return;
    }
  };

  try {
    for (const entry of readdirSync(resolvedRoot, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        checkFile(join(resolvedRoot, entry.name));
      } else if (entry.isDirectory()) {
        const subDir = join(resolvedRoot, entry.name);
        for (const child of readdirSync(subDir, { withFileTypes: true })) {
          if (child.isFile() && child.name.endsWith(".jsonl")) {
            checkFile(join(subDir, child.name));
          }
        }
      }
    }
  } catch {
    return;
  }

  if (candidates.length !== 1) return;
  mkdirSync(sessionDir, { recursive: true });
  copyFileSync(candidates[0]!, sessionFile);
}

function sanitizeSessionKey(threadId: string): string {
  return threadId.replace(/[^A-Za-z0-9._-]/g, "_");
}
