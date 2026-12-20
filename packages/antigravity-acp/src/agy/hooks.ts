import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { AgyHookProbeResult } from "./cli";

export const pluginFiles: readonly string[] = [
  "plugin.json",
  "steer-hook.mjs",
  "schedule-hook.mjs",
];
const hookFiles = [...pluginFiles, "hooks.json"].sort();
const legacyHookFiles: readonly string[] = [
  "hooks.json",
  "plugin.json",
  "schedule-hook.ts",
  "steer-hook.ts",
];

const POSIX_HOOK_COMMAND_RE =
  /^if \[ -n "\$BB_AGY_NODE" \]; then ELECTRON_RUN_AS_NODE=1 exec "\$BB_AGY_NODE" (\.\/[^;]+); else echo '\{\}'; fi$/;

export function hookVersion(dir: string, files: readonly string[] = hookFiles) {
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

export function adaptHookManifestForWindows(
  rawHooks: unknown,
  runtime: HookRuntimeTarget,
): Record<string, unknown> {
  if (!rawHooks || typeof rawHooks !== "object" || Array.isArray(rawHooks)) {
    throw new Error("Invalid AGY hook manifest");
  }
  const hooks = structuredClone(rawHooks) as Record<string, unknown>;
  const steerHooks = hooks["agy-acp-steer"];
  if (
    !steerHooks ||
    typeof steerHooks !== "object" ||
    Array.isArray(steerHooks)
  ) {
    throw new Error('Missing "agy-acp-steer" section in AGY hook manifest');
  }
  let adaptedCount = 0;
  for (const group of Object.values(steerHooks as Record<string, unknown>)) {
    if (!Array.isArray(group)) {
      throw new Error("Invalid AGY hook group");
    }
    for (const rule of group) {
      const entries =
        rule && typeof rule === "object" && Array.isArray(rule.hooks)
          ? (rule.hooks as Array<Record<string, unknown>>)
          : [rule as Record<string, unknown>];
      for (const hook of entries) {
        const scriptArgs =
          typeof hook?.command === "string"
            ? extractHookScriptArgs(hook.command)
            : null;
        if (!scriptArgs) {
          throw new Error(`Unexpected AGY hook command: ${hook?.command}`);
        }
        hook.command = formatWindowsHookCommand(scriptArgs, runtime);
        adaptedCount += 1;
      }
    }
  }
  if (adaptedCount === 0) {
    throw new Error('No hook commands found under "agy-acp-steer"');
  }
  return hooks;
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
      entries.every((file) => hookFiles.includes(file)) &&
      hookFiles.every((file) => existsSync(join(dir, file)))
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
