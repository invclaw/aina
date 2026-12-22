import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const UUID_RE =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
const DEFAULT_ANTIGRAVITY_STORE = "antigravity-cli";
const ANTIGRAVITY_STORES = [
  DEFAULT_ANTIGRAVITY_STORE,
  "antigravity",
  "antigravity-ide",
] as const;

function hasExplicitAppDataDirFlag(args: readonly string[]): boolean {
  return args.some(
    (arg) =>
      arg === "--app-data-dir" ||
      arg === "--app_data_dir" ||
      arg.startsWith("--app-data-dir=") ||
      arg.startsWith("--app_data_dir="),
  );
}

function resolveGeminiRoot(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  homeDir: string,
): string {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    let raw: string | undefined;
    if (arg === "--gemini-dir" || arg === "--gemini_dir") {
      raw = args[index + 1];
    } else if (arg.startsWith("--gemini-dir=")) {
      raw = arg.slice("--gemini-dir=".length);
    } else if (arg.startsWith("--gemini_dir=")) {
      raw = arg.slice("--gemini_dir=".length);
    }
    if (raw !== undefined && raw.trim().length > 0) {
      const trimmed = raw.trim();
      return path.isAbsolute(trimmed) ? trimmed : path.join(homeDir, trimmed);
    }
  }
  const envDir = env.GEMINI_DIR?.trim();
  if (envDir && envDir.length > 0) {
    return path.isAbsolute(envDir) ? envDir : path.join(homeDir, envDir);
  }
  return path.join(homeDir, ".gemini");
}

async function conversationFreshnessMs(dbPath: string): Promise<number | null> {
  const dbInfo = await stat(dbPath).catch(() => null);
  if (dbInfo === null || !dbInfo.isFile() || dbInfo.size <= 0) {
    return null;
  }
  const walInfo = await stat(`${dbPath}-wal`).catch(() => null);
  const walMtimeMs =
    walInfo !== null && walInfo.isFile() && walInfo.size > 0
      ? walInfo.mtimeMs
      : 0;
  return Math.max(dbInfo.mtimeMs, walMtimeMs);
}

export async function resolveAntigravitySessionAppDataDirArgs(args: {
  launchArgs: readonly string[];
  env: NodeJS.ProcessEnv;
  sessionId: string | undefined;
  homeDir?: string;
}): Promise<string[]> {
  const conversationId =
    args.sessionId !== undefined && args.sessionId.startsWith("native:")
      ? args.sessionId.slice("native:".length)
      : args.sessionId;
  if (
    conversationId === undefined ||
    !UUID_RE.test(conversationId) ||
    hasExplicitAppDataDirFlag(args.launchArgs)
  ) {
    return [];
  }

  const homeDir =
    args.homeDir ??
    (args.env.HOME?.trim() || args.env.USERPROFILE?.trim() || os.homedir());
  const geminiRoot = resolveGeminiRoot(args.launchArgs, args.env, homeDir);

  let bestStore: string | null = null;
  let bestFreshnessMs = -1;
  for (const store of ANTIGRAVITY_STORES) {
    const dbPath = path.join(
      geminiRoot,
      store,
      "conversations",
      `${conversationId}.db`,
    );
    const freshnessMs = await conversationFreshnessMs(dbPath);
    if (freshnessMs === null) continue;
    if (freshnessMs > bestFreshnessMs) {
      bestFreshnessMs = freshnessMs;
      bestStore = store;
    }
  }

  if (bestStore === null || bestStore === DEFAULT_ANTIGRAVITY_STORE) {
    return [];
  }
  return ["--app-data-dir", bestStore];
}
