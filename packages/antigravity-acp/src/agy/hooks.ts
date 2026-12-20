import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { AgyHookProbeResult } from "./cli";

export const pluginFiles: readonly string[] = [
  "plugin.json",
  "steer-hook.mjs",
  "schedule-hook.mjs",
];
export const hookBundleFiles = [...pluginFiles, "hooks.json"].sort();
const legacyHookFiles: readonly string[] = [
  "hooks.json",
  "plugin.json",
  "schedule-hook.ts",
  "steer-hook.ts",
];

const POSIX_HOOK_COMMAND_RE =
  /^if \[ -n "\$BB_AGY_NODE" \]; then ELECTRON_RUN_AS_NODE=1 exec "\$BB_AGY_NODE" (\.\/[^;]+); else echo '\{\}'; fi$/;

export function hookVersion(
  dir: string,
  files: readonly string[] = hookBundleFiles,
) {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(dir, file)));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

export interface HookRuntimeTarget {
  execPath: string;
  isElectron?: boolean;
}

export function formatWindowsHookCommand(
  scriptArgs: string,
  runtime: HookRuntimeTarget,
): string {
  const quoted = `"${runtime.execPath.replaceAll('"', '\\"')}"`;
  if (runtime.isElectron) {
    return `set "ELECTRON_RUN_AS_NODE=1" && ${quoted} ${scriptArgs}`;
  }
  return `${quoted} ${scriptArgs}`;
}

function extractHookScriptArgs(command: string): string | null {
  if (command.startsWith("node ./")) {
    return command.slice(5);
  }
  const match = POSIX_HOOK_COMMAND_RE.exec(command);
  return match?.[1] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function rewriteHookManifest(
  rawHooks: unknown,
  formatCommand: (command: unknown) => string,
): Record<string, unknown> {
  if (!isRecord(rawHooks)) {
    throw new Error("Invalid AGY hook manifest");
  }
  const hooks = structuredClone(rawHooks);
  const steerHooks = hooks["agy-acp-steer"];
  if (!isRecord(steerHooks)) {
    throw new Error('Missing "agy-acp-steer" section in AGY hook manifest');
  }
  let adaptedCount = 0;
  for (const group of Object.values(steerHooks)) {
    if (!Array.isArray(group)) {
      throw new Error("Invalid AGY hook group");
    }
    for (const rule of group) {
      if (!isRecord(rule)) {
        throw new Error("Invalid AGY hook rule");
      }
      const entries = Array.isArray(rule.hooks) ? rule.hooks : [rule];
      for (const hook of entries) {
        if (!isRecord(hook)) {
          throw new Error("Invalid AGY hook entry");
        }
        hook.command = formatCommand(hook.command);
        adaptedCount += 1;
      }
    }
  }
  if (adaptedCount === 0) {
    throw new Error('No hook commands found under "agy-acp-steer"');
  }
  return hooks;
}

export function adaptHookManifestForWindows(
  rawHooks: unknown,
  runtime: HookRuntimeTarget,
): Record<string, unknown> {
  return rewriteHookManifest(rawHooks, (command) => {
    const scriptArgs =
      typeof command === "string" ? extractHookScriptArgs(command) : null;
    if (!scriptArgs) {
      throw new Error(`Unexpected AGY hook command: ${String(command)}`);
    }
    return formatWindowsHookCommand(scriptArgs, runtime);
  });
}

const manualVersions = new Set([
  "sha256:0d99bad574cdcb249147e445a03959119283256b328d0396f9ab6d670a26f850",
  "sha256:de94c8db52ba199419941cfcb8d20fce0030d01c9ef19d437cc99affd11fc3f0",
]);

export function verifiedBundleVersion(dir: string): string {
  const version = hookVersion(dir);
  if (readFileSync(join(dir, "bb-version"), "utf8").trim() !== version) {
    throw new Error("Bundled Antigravity hooks are damaged.");
  }
  return version;
}

export function requiredHookRepair(
  probe: AgyHookProbeResult,
  bundleVersion: string,
  expectedInstalledVersion: string = bundleVersion,
) {
  if (probe.status === "missing") return "installed";
  const dir = probe.entry?.path;
  if (!dir || !isAbsolute(dir)) throw new Error("Invalid AGY plugin path.");
  if (!statSync(dir, { throwIfNoEntry: false })) return "repaired";
  const marker = join(dir, "bb-version");
  if (existsSync(marker)) {
    const previous = readFileSync(marker, "utf8").trim();
    if (/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/.test(previous)) {
      if (!probe.available || previous !== bundleVersion) return "repaired";
      try {
        if (hookVersion(dir) === expectedInstalledVersion) return null;
      } catch {}
      return "repaired";
    }
  } else {
    const entries = readdirSync(dir);
    if (
      entries.every((file) => hookBundleFiles.includes(file)) &&
      hookBundleFiles.every((file) => existsSync(join(dir, file)))
    ) {
      const installed = hookVersion(dir);
      if (
        installed === expectedInstalledVersion ||
        installed === bundleVersion ||
        manualVersions.has(installed)
      )
        return "adopted";
    } else if (
      entries.every((file) => legacyHookFiles.includes(file)) &&
      legacyHookFiles.every((file) => existsSync(join(dir, file)))
    ) {
      const installed = hookVersion(dir, legacyHookFiles);
      if (manualVersions.has(installed)) return "adopted";
    }
  }
  throw new Error(
    `Unrecognized agy-acp-steer installation at ${dir}. Resolve the name conflict before repair.`,
  );
}
