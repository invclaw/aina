import { execFile, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import {
  adaptHookManifestForWindows,
  type HookRuntimeTarget,
  hookBundleFiles,
  hookVersion,
  pluginFiles,
  requiredHookRepair,
  verifiedBundleVersion,
} from "./hooks.ts";
import {
  adapterRuntimeFix,
  probeAdapterRuntime,
  type AdapterRuntime,
} from "./runtime.ts";

export const AGY_FULL_SUPPORT_BASELINE = "1.5.28";
export const AGY_STEER_PLUGIN_NAME = "agy-acp-steer";
export const AGY_CHECKPOINT_KEY = "cursor-acp/checkpoint";

const DEFAULT_PROBE_TIMEOUT_MS = 8000;
const SEMVER_RE =
  /\bv?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?\b/;

interface ParsedAgyVersion {
  raw: string;
  normalized: string;
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

interface AgyProbeOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  timeoutMs?: number;
  repairHooks?: boolean;
  platform?: NodeJS.Platform;
  hookRuntime?: HookRuntimeTarget;
}

export function parseAgyVersion(raw: string): ParsedAgyVersion | null {
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ?? null;
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null;
  }
  const normalized = prerelease
    ? `${major}.${minor}.${patch}-${prerelease}`
    : `${major}.${minor}.${patch}`;
  return { raw: raw.trim(), normalized, major, minor, patch, prerelease };
}

function comparePrerelease(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const aParts = a.split(".");
  const bParts = b.split(".");
  const len = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    const aPart = aParts[i];
    const bPart = bParts[i];
    if (aPart === undefined) return -1;
    if (bPart === undefined) return 1;
    if (aPart === bPart) continue;
    const aNum = /^\d+$/.test(aPart);
    const bNum = /^\d+$/.test(bPart);
    if (aNum && bNum) return Number(aPart) - Number(bPart);
    if (aNum) return -1;
    if (bNum) return 1;
    return aPart < bPart ? -1 : 1;
  }
  return 0;
}

function compareAgyVersions(a: ParsedAgyVersion, b: ParsedAgyVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  return comparePrerelease(a.prerelease, b.prerelease);
}

export function meetsAgyBaseline(
  version: string,
  baseline = AGY_FULL_SUPPORT_BASELINE,
): boolean {
  const parsed = parseAgyVersion(version);
  const target = parseAgyVersion(baseline);
  if (!parsed || !target) return false;
  return compareAgyVersions(parsed, target) >= 0;
}

export interface ResolveAgyCliOptions {
  explicitPath?: string | null;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  platform?: NodeJS.Platform;
}

export type AgyCliResolution =
  | {
      ok: true;
      path: string;
      source: "explicit" | "path";
      configuredPath: string | null;
    }
  | {
      ok: false;
      kind: "invalid_explicit" | "not_installed" | "adapter_missing";
      reason:
        | "not_found"
        | "not_file"
        | "not_executable"
        | "not_on_path"
        | "adapter_missing";
      configuredPath: string | null;
      message: string;
    };

function isPathLike(value: string, platform: NodeJS.Platform): boolean {
  if (value.includes("/")) return true;
  if (
    platform === "win32" &&
    (value.includes("\\") || /^[A-Za-z]:/.test(value))
  )
    return true;
  if (value === "." || value === ".." || value === "~") return true;
  if (
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.startsWith("~/")
  )
    return true;
  if (
    platform === "win32" &&
    (value.startsWith(".\\") ||
      value.startsWith("..\\") ||
      value.startsWith("~\\"))
  ) {
    return true;
  }
  return false;
}

function expandHome(
  value: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (value === "~") return home;
  if (
    value.startsWith("~/") ||
    (platform === "win32" && value.startsWith("~\\"))
  ) {
    return path.join(home, value.slice(2));
  }
  return value;
}

function checkExecutableFile(
  candidate: string,
  platform: NodeJS.Platform,
): "ok" | "not_found" | "not_file" | "not_executable" {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(candidate);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EACCES") return "not_executable";
    return "not_found";
  }
  if (!stat.isFile()) return "not_file";
  if (platform !== "win32") {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
    } catch {
      return "not_executable";
    }
  }
  return "ok";
}

function searchPath(
  command: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string | null {
  const pathEnv = env.PATH ?? env.Path ?? "";
  const delimiter = platform === "win32" ? ";" : ":";
  const dirs = pathEnv.split(delimiter).filter((dir) => dir.length > 0);
  const candidates =
    platform === "win32"
      ? (() => {
          const ext = path.extname(command);
          if (ext) return [command];
          const pathext = (env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
            .split(";")
            .filter(Boolean);
          return [
            command,
            ...pathext.map((suffix) => `${command}${suffix.toLowerCase()}`),
            ...pathext.map((suffix) => `${command}${suffix}`),
          ];
        })()
      : [command];

  for (const dir of dirs) {
    for (const name of candidates) {
      const fullPath = path.join(dir, name);
      if (checkExecutableFile(fullPath, platform) === "ok") {
        return path.resolve(fullPath);
      }
    }
  }
  return null;
}

export function resolveAgyCli(
  options: ResolveAgyCliOptions = {},
): AgyCliResolution {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const platform = options.platform ?? process.platform;
  const rawExplicit =
    options.explicitPath !== undefined ? options.explicitPath : env.AGY_BIN;
  const configured =
    typeof rawExplicit === "string" && rawExplicit.trim().length > 0
      ? rawExplicit.trim()
      : null;

  if (configured !== null) {
    if (isPathLike(configured, platform)) {
      const expanded = expandHome(configured, env, platform);
      const candidate = path.resolve(cwd, expanded);
      const check = checkExecutableFile(candidate, platform);
      if (check === "ok") {
        return {
          ok: true,
          path: candidate,
          source: "explicit",
          configuredPath: configured,
        };
      }
      if (check === "not_file") {
        return {
          ok: false,
          kind: "invalid_explicit",
          reason: "not_file",
          configuredPath: configured,
          message: `Configured AGY executable is not a file: ${configured}. Fix the configured path or clear it to use agy from PATH.`,
        };
      }
      if (check === "not_executable") {
        return {
          ok: false,
          kind: "invalid_explicit",
          reason: "not_executable",
          configuredPath: configured,
          message: `Configured AGY executable is not executable: ${configured}. Fix file permissions or update the configured path.`,
        };
      }
      return {
        ok: false,
        kind: "invalid_explicit",
        reason: "not_found",
        configuredPath: configured,
        message: `Configured AGY executable does not exist: ${configured}. Fix the configured path or clear it to use agy from PATH.`,
      };
    }

    const found = searchPath(configured, env, platform);
    if (found) {
      return {
        ok: true,
        path: found,
        source: "explicit",
        configuredPath: configured,
      };
    }
    return {
      ok: false,
      kind: "invalid_explicit",
      reason: "not_found",
      configuredPath: configured,
      message: `Configured AGY executable "${configured}" was not found on PATH. Fix the configured path or clear it to use agy from PATH.`,
    };
  }

  const found = searchPath("agy", env, platform);
  if (found) {
    return {
      ok: true,
      path: found,
      source: "path",
      configuredPath: null,
    };
  }
  return {
    ok: false,
    kind: "not_installed",
    reason: "not_on_path",
    configuredPath: null,
    message:
      "Official agy CLI was not found on PATH. Install the official agy CLI and run agy login.",
  };
}

export function formatAgyLoginCommand(
  resolvedPath: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    const quoted = /\s|"/.test(resolvedPath)
      ? `"${resolvedPath.replaceAll('"', '\\"')}"`
      : resolvedPath;
    return `${quoted} login`;
  }
  const quoted = /^[A-Za-z0-9_./:@+-]+$/.test(resolvedPath)
    ? resolvedPath
    : `'${resolvedPath.replaceAll("'", "'\\''")}'`;
  return `${quoted} login`;
}

export function toStringEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string") result[key] = value;
  }
  return result;
}

export function buildAgyExecutionEnv(
  baseEnv: NodeJS.ProcessEnv,
  resolvedPath: string,
  extra?: Record<string, string | undefined>,
  options: { platform?: NodeJS.Platform } = {},
): Record<string, string> {
  const result = toStringEnv(baseEnv);
  if ((options.platform ?? process.platform) !== "win32")
    delete result.ELECTRON_RUN_AS_NODE;
  result.AGY_BIN = resolvedPath;
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined) {
        delete result[key];
      } else {
        result[key] = value;
      }
    }
  }
  return result;
}

export function parseAgyAppDataDirArg(
  argv: readonly string[],
): string | undefined {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    let raw: string | undefined;
    if (arg === "--app-data-dir" || arg === "--app_data_dir") {
      raw = argv[index + 1];
    } else if (arg.startsWith("--app-data-dir=")) {
      raw = arg.slice("--app-data-dir=".length);
    } else if (arg.startsWith("--app_data_dir=")) {
      raw = arg.slice("--app_data_dir=".length);
    }
    if (raw === undefined) continue;
    const trimmed = raw.trim();
    if (
      trimmed.length === 0 ||
      trimmed === "." ||
      trimmed === ".." ||
      trimmed.includes("/") ||
      trimmed.includes("\\")
    ) {
      return undefined;
    }
    return trimmed;
  }
  return undefined;
}

export function resolveAgyAccountPaths(
  env: NodeJS.ProcessEnv,
  options?: { appDataDir?: string },
): {
  accountHome: string;
  stateDir: string;
  conversationsDir: string;
} {
  const accountHome = env.HOME || env.USERPROFILE || os.homedir();
  const stateDir = env.AGY_ACP_STATE_DIR || path.join(accountHome, ".agy-acp");
  const geminiRoot = env.GEMINI_DIR?.trim()
    ? path.isAbsolute(env.GEMINI_DIR.trim())
      ? env.GEMINI_DIR.trim()
      : path.join(accountHome, env.GEMINI_DIR.trim())
    : path.join(accountHome, ".gemini");
  const appDataDir = options?.appDataDir || "antigravity-cli";
  const conversationsDir =
    env.AGY_CONVERSATIONS_DIR ||
    path.join(geminiRoot, appDataDir, "conversations");
  return { accountHome, stateDir, conversationsDir };
}

interface AgyModelEntry {
  value: string;
  name: string;
}

export function parseAgyModelsOutput(stdout: string): AgyModelEntry[] {
  return stripVTControlCharacters(stdout)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const parts = line.split(/\s+/);
      const value = parts[0] ?? "";
      const name = parts.length > 1 ? parts.slice(1).join(" ") : value;
      return { value, name };
    })
    .filter(
      (model) =>
        model.value.length > 0 && /^[a-z0-9][a-z0-9._-]+$/i.test(model.value),
    );
}

interface ExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | string | null;
  errorMessage: string | null;
}

function runCommand(
  command: string,
  args: string[],
  options: { env: Record<string, string>; cwd?: string; timeoutMs: number },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeoutMs,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({
            ok: true,
            stdout: stdout ?? "",
            stderr: stderr ?? "",
            code: 0,
            errorMessage: null,
          });
          return;
        }
        const execError = error as NodeJS.ErrnoException & {
          code?: number | string;
        };
        resolve({
          ok: false,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          code: execError.code ?? null,
          errorMessage: error.message,
        });
      },
    );
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface AgyVersionProbeResult {
  ok: boolean;
  installedVersion: string | null;
  parsedVersion: ParsedAgyVersion | null;
  meetsBaseline: boolean;
  outdated: boolean;
  reason: string | null;
}

export async function probeAgyVersion(
  binary: string,
  options: AgyProbeOptions = {},
): Promise<AgyVersionProbeResult> {
  const env = buildAgyExecutionEnv(options.env ?? process.env, binary);
  const result = await runCommand(binary, ["--version"], {
    env,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
  });
  if (!result.ok) {
    const detail = result.stderr.trim() || result.errorMessage || "exit error";
    return {
      ok: false,
      installedVersion: null,
      parsedVersion: null,
      meetsBaseline: false,
      outdated: false,
      reason: `Failed to query AGY version from ${binary}: ${detail}`,
    };
  }
  const raw = result.stdout.trim();
  const parsed = parseAgyVersion(raw);
  if (!parsed) {
    return {
      ok: true,
      installedVersion: raw || null,
      parsedVersion: null,
      meetsBaseline: false,
      outdated: false,
      reason: raw
        ? `Could not parse semantic version from "${raw}".`
        : "AGY returned an empty version string.",
    };
  }
  const meets = meetsAgyBaseline(parsed.normalized);
  return {
    ok: true,
    installedVersion: parsed.normalized,
    parsedVersion: parsed,
    meetsBaseline: meets,
    outdated: !meets,
    reason: meets
      ? null
      : `AGY ${parsed.normalized} is older than the ${AGY_FULL_SUPPORT_BASELINE} full-support baseline. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer for historical checkpoint forks.`,
  };
}

export interface AgyForkCapabilityEvaluation {
  supported: boolean;
  checkpointSupported: boolean;
  acpVersion: string | null;
  reason: string | null;
}

export function evaluateAgyForkInitializeResult(
  result: unknown,
  options: { cliVersion?: string | null; binary: string },
): AgyForkCapabilityEvaluation {
  const obj = isRecord(result) ? result : null;
  const agentInfo = isRecord(obj?.agentInfo) ? obj.agentInfo : null;
  const acpVersion =
    typeof agentInfo?.version === "string" && agentInfo.version.trim()
      ? (parseAgyVersion(agentInfo.version)?.normalized ??
        agentInfo.version.trim())
      : null;
  const agentCaps = isRecord(obj?.agentCapabilities)
    ? obj.agentCapabilities
    : null;
  const sessionCaps =
    (isRecord(agentCaps?.sessionCapabilities)
      ? agentCaps.sessionCapabilities
      : null) ??
    (isRecord(agentCaps?.session_capabilities)
      ? agentCaps.session_capabilities
      : null);
  const forkCap = sessionCaps?.fork;
  const supported = Boolean(forkCap);
  const forkMeta =
    isRecord(forkCap) && isRecord(forkCap._meta) ? forkCap._meta : null;
  const explicitCheckpoint = forkMeta?.[AGY_CHECKPOINT_KEY];
  const checkpointSupported =
    supported &&
    (explicitCheckpoint === true ||
      (explicitCheckpoint !== false &&
        acpVersion !== null &&
        meetsAgyBaseline(acpVersion)));

  let reason: string | null = null;
  if (!supported) {
    const version = acpVersion ?? options.cliVersion;
    reason =
      version && meetsAgyBaseline(version)
        ? `Resolved AGY CLI (${version}) did not advertise ACP session/fork support; forks are unavailable on this CLI build.`
        : `Resolved AGY CLI (${version ?? options.binary}) did not advertise ACP session/fork support. Upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer for fork and historical checkpoint support.`;
  } else if (!checkpointSupported) {
    if (explicitCheckpoint === false) {
      const version = acpVersion ?? options.cliVersion;
      reason =
        version && meetsAgyBaseline(version)
          ? `Resolved AGY CLI (${version}) reported that historical checkpoint forks are unavailable; tip forks remain available.`
          : `Resolved AGY CLI (${version ?? options.binary}) reported that historical checkpoint forks are unavailable; upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer for historical checkpoint forks.`;
    } else if (acpVersion) {
      reason = `AGY ${acpVersion} supports tip forks only; upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer for historical checkpoint forks.`;
    } else {
      reason = `AGY ACP initialize did not report a version >= ${AGY_FULL_SUPPORT_BASELINE} or explicit checkpoint support; upgrade agy to ${AGY_FULL_SUPPORT_BASELINE} or newer for historical checkpoint forks.`;
    }
  }

  return {
    supported,
    checkpointSupported,
    acpVersion,
    reason,
  };
}

interface AgyForkProbeResult extends AgyForkCapabilityEvaluation {
  acpReachable: boolean;
}

export async function probeAgyFork(
  binary: string,
  options: AgyProbeOptions & { cliVersion?: string | null } = {},
): Promise<AgyForkProbeResult> {
  const env = buildAgyExecutionEnv(options.env ?? process.env, binary);
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;

  return new Promise((resolve) => {
    let settled = false;
    let stderr = "";
    const child = spawn(binary, ["acp"], {
      cwd: options.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const finish = (result: AgyForkProbeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.close();
      try {
        child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({
        supported: false,
        checkpointSupported: false,
        acpReachable: false,
        acpVersion: null,
        reason: `Timed out probing ACP capabilities on ${binary}.`,
      });
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      if (stderr.length < 4096) stderr += chunk.toString();
    });

    child.on("error", (error) => {
      finish({
        supported: false,
        checkpointSupported: false,
        acpReachable: false,
        acpVersion: null,
        reason: `Could not probe ACP capabilities on ${binary}: ${error.message}`,
      });
    });

    const rl = createInterface({ input: child.stdout });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        return;
      }
      if (!isRecord(parsed) || parsed.id !== 1) return;
      if (!isRecord(parsed.result)) {
        finish({
          supported: false,
          checkpointSupported: false,
          acpReachable: false,
          acpVersion: null,
          reason: "AGY ACP initialize returned an error response.",
        });
        return;
      }
      const evaluation = evaluateAgyForkInitializeResult(parsed.result, {
        cliVersion: options.cliVersion,
        binary,
      });
      finish({
        ...evaluation,
        acpReachable: true,
      });
    });

    child.on("close", () => {
      if (settled) return;
      const detail = stderr.trim();
      finish({
        supported: false,
        checkpointSupported: false,
        acpReachable: false,
        acpVersion: null,
        reason: detail
          ? `AGY ACP probe exited before responding: ${detail}`
          : `Resolved AGY CLI (${binary}) does not support ACP fork probing.`,
      });
    });

    child.stdin.on("error", () => {});
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      })}\n`,
    );
  });
}

export interface AgyHookEntry {
  name: string;
  enabled: boolean;
  path: string;
  hooks: string[];
}

export interface AgyHookProbeResult {
  repair?: "installed" | "adopted" | "repaired" | "failed";
  available: boolean;
  status: "ready" | "missing" | "disabled" | "invalid" | "error";
  entry: AgyHookEntry | null;
  reason: string | null;
}

export async function probeAgyHook(
  binary: string,
  options: AgyProbeOptions & { hookBundleDir?: string } = {},
): Promise<AgyHookProbeResult> {
  let probe = await inspectAgyHook(binary, options);
  const bundle = options.hookBundleDir;
  if (!bundle || options.repairHooks === false || probe.status === "disabled")
    return probe;
  if (!probe.entry && probe.status !== "missing") return probe;
  let bundleVersion: string;
  try {
    bundleVersion = verifiedBundleVersion(bundle);
  } catch (error) {
    return {
      available: false,
      entry: probe.entry,
      status: "error",
      reason: `Cannot verify bundled Antigravity hooks. ${error instanceof Error ? error.message : String(error)} Reinstall BB.`,
    };
  }
  const platform = options.platform ?? process.platform;
  let stagedDir: string | null = null;
  let attempted = false;
  try {
    let installDir = bundle;
    let expectedInstalledVersion = bundleVersion;
    if (platform === "win32") {
      stagedDir = fs.mkdtempSync(path.join(os.tmpdir(), "bb-agy-hook-"));
      for (const file of pluginFiles) {
        fs.copyFileSync(path.join(bundle, file), path.join(stagedDir, file));
      }
      const adaptedHooks = adaptHookManifestForWindows(
        JSON.parse(fs.readFileSync(path.join(bundle, "hooks.json"), "utf8")),
        options.hookRuntime ?? {
          execPath: process.execPath,
        },
      );
      fs.writeFileSync(
        path.join(stagedDir, "hooks.json"),
        JSON.stringify(adaptedHooks),
      );
      fs.writeFileSync(path.join(stagedDir, "bb-version"), bundleVersion);
      expectedInstalledVersion = hookVersion(stagedDir);
      installDir = stagedDir;
    }
    const repair = requiredHookRepair(
      probe,
      bundleVersion,
      expectedInstalledVersion,
    );
    if (!repair) return probe;
    attempted = true;
    const result = await runCommand(binary, ["plugin", "install", installDir], {
      env: buildAgyExecutionEnv(options.env ?? process.env, binary),
      cwd: options.cwd,
      timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
    });
    if (!result.ok)
      throw new Error(
        result.stderr.trim() ||
          result.errorMessage ||
          "AGY plugin install failed.",
      );
    probe = await inspectAgyHook(binary, options);
    if (
      !probe.available ||
      requiredHookRepair(probe, bundleVersion, expectedInstalledVersion)
    ) {
      throw new Error(
        probe.reason ?? "Installed hook files do not match the BB bundle.",
      );
    }
    return { ...probe, repair };
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    return {
      available: false,
      entry: probe.entry,
      status: "error",
      ...(attempted ? { repair: "failed" } : {}),
      reason: `Steering and scheduling unavailable. ${cause.slice(0, 1024)} Retry Antigravity hook repair.`,
    };
  } finally {
    if (stagedDir) {
      try {
        fs.rmSync(stagedDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

async function inspectAgyHook(
  binary: string,
  options: AgyProbeOptions,
): Promise<AgyHookProbeResult> {
  const env = buildAgyExecutionEnv(options.env ?? process.env, binary);
  if (env.AGY_ACP_DISABLE_STEER === "1") {
    return {
      available: false,
      status: "disabled",
      entry: null,
      reason: "Steering hook is disabled by AGY_ACP_DISABLE_STEER=1.",
    };
  }
  const result = await runCommand(binary, ["plugin", "list", "--json"], {
    env,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
  });
  if (!result.ok) {
    return {
      available: false,
      status: "error",
      entry: null,
      reason: `Could not inspect AGY plugins: ${result.stderr.trim() || result.errorMessage || "command failed"}`,
    };
  }
  let entries: unknown;
  try {
    entries = JSON.parse(result.stdout);
  } catch {
    return {
      available: false,
      status: "invalid",
      entry: null,
      reason: "AGY plugin list returned invalid JSON.",
    };
  }
  if (!Array.isArray(entries)) {
    return {
      available: false,
      status: "invalid",
      entry: null,
      reason: "AGY plugin list did not return an array.",
    };
  }
  const matches = entries.filter(
    (entry): entry is Record<string, unknown> =>
      isRecord(entry) && entry.name === AGY_STEER_PLUGIN_NAME,
  );
  const [match] = matches;
  if (matches.length > 1 || (match && typeof match.enabled !== "boolean")) {
    return {
      available: false,
      status: "invalid",
      entry: null,
      reason: "Ambiguous or invalid agy-acp-steer registration.",
    };
  }
  if (!match) {
    return {
      available: false,
      status: "missing",
      entry: null,
      reason: "The agy-acp-steer plugin is missing.",
    };
  }
  const enabled = match.enabled === true;
  const hookPath = typeof match.path === "string" ? match.path : "";
  const hooks = Array.isArray(match.hooks)
    ? match.hooks.filter((item): item is string => typeof item === "string")
    : [];
  const parsedEntry: AgyHookEntry = {
    name: AGY_STEER_PLUGIN_NAME,
    enabled,
    path: hookPath,
    hooks,
  };
  if (!enabled) {
    return {
      available: false,
      status: "disabled",
      entry: parsedEntry,
      reason:
        "Steering and scheduling unavailable. Enable agy-acp-steer and retry hook repair.",
    };
  }
  if (hooks.filter((name) => name === AGY_STEER_PLUGIN_NAME).length !== 1) {
    return {
      available: false,
      status: "invalid",
      entry: parsedEntry,
      reason: "Missing or duplicate agy-acp-steer hook registration.",
    };
  }
  return {
    available: true,
    status: "ready",
    entry: parsedEntry,
    reason: null,
  };
}

interface AgyModelsProbeResult {
  ok: boolean;
  authenticated: boolean;
  models: AgyModelEntry[];
  reason: string | null;
}

const AGY_AUTH_ERROR_RE =
  /please sign in|not logged in|not logged into|please log in|authentication required|unauthenticated|(?:session|token).{0,30}expired|re-authenticate|run .*agy login/i;

export function isAgyAuthError(text: string | null | undefined): boolean {
  return typeof text === "string" && AGY_AUTH_ERROR_RE.test(text);
}

export async function probeAgyModels(
  binary: string,
  options: AgyProbeOptions = {},
): Promise<AgyModelsProbeResult> {
  const env = buildAgyExecutionEnv(options.env ?? process.env, binary);
  const result = await runCommand(binary, ["models"], {
    env,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS,
  });
  const combinedDetail = [result.stderr.trim(), result.stdout.trim()]
    .filter((part) => part.length > 0)
    .join("\n");
  if (!result.ok) {
    return {
      ok: false,
      authenticated: false,
      models: [],
      reason: combinedDetail || result.errorMessage || "agy models failed",
    };
  }
  if (isAgyAuthError(result.stdout)) {
    return {
      ok: false,
      authenticated: false,
      models: [],
      reason: combinedDetail,
    };
  }
  const models = parseAgyModelsOutput(result.stdout);
  if (models.length === 0) {
    return {
      ok: false,
      authenticated: false,
      models: [],
      reason: combinedDetail || "agy did not return a usable model catalog",
    };
  }
  return {
    ok: true,
    authenticated: true,
    models,
    reason: null,
  };
}

interface AgyProbedCapabilities {
  installedVersion: string | null;
  parsedVersion: ParsedAgyVersion | null;
  baselineVersion: string;
  meetsBaseline: boolean;
  outdated: boolean;
  forkProbe: AgyForkProbeResult;
  hookProbe: AgyHookProbeResult;
  forkCapability: Record<string, unknown> | undefined;
  steerAvailable: boolean;
}

export async function probeAgyCapabilities(
  binary: string,
  options: AgyProbeOptions & {
    hookBundleDir?: string;
    repairHooks?: boolean;
  } = {},
): Promise<AgyProbedCapabilities> {
  const versionProbe = await probeAgyVersion(binary, options);
  const [forkProbe, hookProbe] = await Promise.all([
    probeAgyFork(binary, {
      ...options,
      cliVersion: versionProbe.installedVersion,
    }),
    probeAgyHook(binary, options),
  ]);
  const forkCapability = forkProbe.checkpointSupported
    ? { _meta: { [AGY_CHECKPOINT_KEY]: true } }
    : forkProbe.supported
      ? {}
      : undefined;
  const steerAvailable = hookProbe.available;
  return {
    installedVersion: versionProbe.installedVersion,
    parsedVersion: versionProbe.parsedVersion,
    baselineVersion: AGY_FULL_SUPPORT_BASELINE,
    meetsBaseline: versionProbe.meetsBaseline,
    outdated: versionProbe.outdated,
    forkProbe,
    hookProbe,
    forkCapability,
    steerAvailable,
  };
}

interface AgyCapabilityStatus {
  available: boolean;
  reason: string | null;
}

interface AgyCliCapabilities {
  chat: AgyCapabilityStatus;
  tipFork: AgyCapabilityStatus;
  checkpointFork: AgyCapabilityStatus;
  steering: AgyCapabilityStatus;
  scheduling: AgyCapabilityStatus;
}

export interface AgyCliDiagnostic {
  status: "ready" | "not_installed" | "unauthenticated" | "unknown";
  statusMessage: string | null;
  resolution: AgyCliResolution;
  executablePath: string | null;
  executableSource: "explicit" | "path" | null;
  configuredPath: string | null;
  installedVersion: string | null;
  baselineVersion: string;
  meetsBaseline: boolean;
  outdated: boolean;
  loginCommand: string | null;
  capabilities: AgyCliCapabilities;
  forkProbe: AgyForkProbeResult | null;
  hookProbe: AgyHookProbeResult | null;
  modelsProbe: AgyModelsProbeResult | null;
  adapter: AgyAdapterDiagnostic;
}

export interface AgyAdapterDiagnostic {
  available: boolean;
  version: string | null;
  entry: string | null;
  hookBundleDir: string | null;
  reason: string | null;
  fix: string | null;
  runtime: AdapterRuntime;
}

function unavailableCapabilities(reason: string): AgyCliCapabilities {
  return {
    chat: { available: false, reason },
    tipFork: { available: false, reason },
    checkpointFork: { available: false, reason },
    steering: { available: false, reason },
    scheduling: { available: false, reason },
  };
}

async function probeAgyCliCore(
  options: ResolveAgyCliOptions & {
    timeoutMs?: number;
    hookBundleDir?: string;
    repairHooks?: boolean;
    hookRuntime?: HookRuntimeTarget;
  } = {},
): Promise<Omit<AgyCliDiagnostic, "adapter">> {
  const platform = options.platform ?? process.platform;
  const resolution = resolveAgyCli(options);
  if (!resolution.ok) {
    return {
      status: resolution.kind === "not_installed" ? "not_installed" : "unknown",
      statusMessage: resolution.message,
      resolution,
      executablePath: null,
      executableSource: null,
      configuredPath: resolution.configuredPath,
      installedVersion: null,
      baselineVersion: AGY_FULL_SUPPORT_BASELINE,
      meetsBaseline: false,
      outdated: false,
      loginCommand: null,
      capabilities: unavailableCapabilities(resolution.message),
      forkProbe: null,
      hookProbe: null,
      modelsProbe: null,
    };
  }

  const execEnv = buildAgyExecutionEnv(
    options.env ?? process.env,
    resolution.path,
  );
  const loginCommand = formatAgyLoginCommand(resolution.path, platform);
  const versionProbe = await probeAgyVersion(resolution.path, {
    env: execEnv,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
  });

  if (!versionProbe.ok) {
    const reason =
      versionProbe.reason ??
      `Could not run resolved AGY executable: ${resolution.path}`;
    return {
      status: "unknown",
      statusMessage: reason,
      resolution,
      executablePath: resolution.path,
      executableSource: resolution.source,
      configuredPath: resolution.configuredPath,
      installedVersion: null,
      baselineVersion: AGY_FULL_SUPPORT_BASELINE,
      meetsBaseline: false,
      outdated: false,
      loginCommand,
      capabilities: unavailableCapabilities(reason),
      forkProbe: null,
      hookProbe: null,
      modelsProbe: null,
    };
  }

  const hookProbe = await probeAgyHook(resolution.path, {
    env: execEnv,
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
    hookBundleDir: options.hookBundleDir,
    repairHooks: options.repairHooks,
    platform,
    hookRuntime: options.hookRuntime,
  });
  const [forkProbe, modelsProbe] = await Promise.all([
    probeAgyFork(resolution.path, {
      env: execEnv,
      cwd: options.cwd,
      timeoutMs: options.timeoutMs,
      cliVersion: versionProbe.installedVersion,
    }),
    probeAgyModels(resolution.path, {
      env: execEnv,
      cwd: options.cwd,
      timeoutMs: options.timeoutMs,
    }),
  ]);

  const steerReady = hookProbe.available;
  const steerReason = steerReady ? null : hookProbe.reason;

  const capabilities: AgyCliCapabilities = {
    chat: {
      available: modelsProbe.authenticated,
      reason: modelsProbe.authenticated
        ? null
        : `Run ${loginCommand}, then retry.`,
    },
    tipFork: {
      available: forkProbe.supported,
      reason: forkProbe.supported ? null : forkProbe.reason,
    },
    checkpointFork: {
      available: forkProbe.checkpointSupported,
      reason: forkProbe.checkpointSupported
        ? null
        : (forkProbe.reason ?? versionProbe.reason),
    },
    steering: {
      available: steerReady,
      reason: steerReason,
    },
    scheduling: {
      available: steerReady,
      reason: steerReason,
    },
  };

  if (!modelsProbe.authenticated) {
    return {
      status: "unauthenticated",
      statusMessage: `Run ${loginCommand}, then retry.`,
      resolution,
      executablePath: resolution.path,
      executableSource: resolution.source,
      configuredPath: resolution.configuredPath,
      installedVersion: versionProbe.installedVersion,
      baselineVersion: AGY_FULL_SUPPORT_BASELINE,
      meetsBaseline: versionProbe.meetsBaseline,
      outdated: versionProbe.outdated,
      loginCommand,
      capabilities,
      forkProbe,
      hookProbe,
      modelsProbe,
    };
  }

  const messages: string[] = [];
  if (versionProbe.outdated && versionProbe.reason) {
    messages.push(versionProbe.reason);
  } else if (!forkProbe.supported && forkProbe.reason) {
    messages.push(forkProbe.reason);
  } else if (!forkProbe.checkpointSupported && forkProbe.reason) {
    messages.push(forkProbe.reason);
  }
  if (!steerReady && steerReason) {
    messages.push(steerReason);
  }

  return {
    status: "ready",
    statusMessage: messages.join(" ") || null,
    resolution,
    executablePath: resolution.path,
    executableSource: resolution.source,
    configuredPath: resolution.configuredPath,
    installedVersion: versionProbe.installedVersion,
    baselineVersion: AGY_FULL_SUPPORT_BASELINE,
    meetsBaseline: versionProbe.meetsBaseline,
    outdated: versionProbe.outdated,
    loginCommand,
    capabilities,
    forkProbe,
    hookProbe,
    modelsProbe,
  };
}

export interface AgyCliProbeOptions extends ResolveAgyCliOptions {
  timeoutMs?: number;
  hookBundleDir?: string;
  repairHooks?: boolean;
  hookRuntime?: HookRuntimeTarget;
  adapterVersion?: string | null;
  adapterEntry?: string | null;
}

function hookBundleProblem(dir: string | null): string | null {
  if (dir === null) return null;
  if (!hookBundleFiles.every((file) => fs.existsSync(path.join(dir, file)))) {
    return `The bundled Antigravity hook directory is missing required files at ${dir}.`;
  }
  if (!fs.existsSync(path.join(dir, "bb-version"))) {
    return `The bundled Antigravity hook directory is missing bb-version at ${dir}.`;
  }
  try {
    verifiedBundleVersion(dir);
    return null;
  } catch (error) {
    return `The bundled Antigravity hooks at ${dir} are damaged: ${
      error instanceof Error ? error.message : String(error)
    }`;
  }
}

export function applyAdapterDiagnostic(
  diagnostic: Omit<AgyCliDiagnostic, "adapter">,
  runtime: AdapterRuntime,
  options: AgyCliProbeOptions = {},
): AgyCliDiagnostic {
  const hookBundleDir = options.hookBundleDir ?? null;
  const adapterEntry = options.adapterEntry ?? null;
  const runtimeFix = adapterRuntimeFix(runtime);
  const bundleProblem = hookBundleProblem(hookBundleDir);
  const sqliteReason = runtime.sqlite.available
    ? null
    : `${runtime.sqlite.reason ?? "node:sqlite is unavailable."} Antigravity chat, forks, steering and scheduling need node:sqlite.`;
  const reasons = [
    sqliteReason,
    bundleProblem !== null
      ? `${bundleProblem} Steering and scheduling are unavailable.`
      : null,
  ].filter((value): value is string => value !== null);
  const fix = runtimeFix
    ? runtimeFix
    : bundleProblem !== null
      ? "Reinstall BB, or rebuild the Antigravity plugin assets with pnpm exec turbo run prepare:bundled --filter=bb-plugin-bb--provider-antigravity."
      : null;
  const available = bundleProblem === null && runtime.sqlite.available;
  const hookReason =
    bundleProblem !== null
      ? `${bundleProblem} Steering and scheduling are unavailable. Reinstall BB.`
      : null;
  const capabilities =
    hookReason !== null
      ? {
          ...diagnostic.capabilities,
          steering: { available: false, reason: hookReason },
          scheduling: { available: false, reason: hookReason },
        }
      : diagnostic.capabilities;
  const adapter = {
    available,
    version: options.adapterVersion ?? null,
    entry: adapterEntry,
    hookBundleDir,
    reason: reasons.join(" ") || null,
    fix,
    runtime,
  };

  if (sqliteReason !== null) {
    const statusMessage = [diagnostic.statusMessage, ...reasons, fix]
      .filter(Boolean)
      .join(" ");
    return {
      ...diagnostic,
      status: diagnostic.status === "ready" ? "unknown" : diagnostic.status,
      statusMessage: statusMessage || sqliteReason,
      capabilities: unavailableCapabilities(
        [sqliteReason, fix].filter(Boolean).join(" "),
      ),
      adapter,
    };
  }

  const statusMessage =
    bundleProblem !== null
      ? [diagnostic.statusMessage, ...reasons].filter(Boolean).join(" ")
      : diagnostic.statusMessage;
  return {
    ...diagnostic,
    statusMessage: statusMessage || null,
    capabilities,
    adapter,
  };
}

export async function probeAgyCli(
  options: AgyCliProbeOptions = {},
): Promise<AgyCliDiagnostic> {
  const runtime = await probeAdapterRuntime();
  return applyAdapterDiagnostic(
    await probeAgyCliCore(options),
    runtime,
    options,
  );
}
