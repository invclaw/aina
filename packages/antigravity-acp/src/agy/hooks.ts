import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { AgyHookProbeResult } from "./cli";

export const pluginFiles: readonly string[] = [
  "plugin.json",
  "steer-hook.ts",
  "schedule-hook.ts",
];
const hookFiles = [...pluginFiles, "hooks.json"].sort();

export function hookVersion(dir: string) {
  const hash = createHash("sha256");
  for (const file of hookFiles) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(dir, file)));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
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

export function requiredHookRepair(probe: AgyHookProbeResult, version: string) {
  if (probe.status === "missing") return "installed";
  const dir = probe.entry?.path;
  if (!dir || !isAbsolute(dir)) throw new Error("Invalid AGY plugin path.");
  if (!statSync(dir, { throwIfNoEntry: false })) return "repaired";
  const marker = join(dir, "bb-version");
  if (existsSync(marker)) {
    const previous = readFileSync(marker, "utf8").trim();
    if (/^(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})$/.test(previous)) {
      if (!probe.available || previous !== version) return "repaired";
      try {
        if (hookVersion(dir) === version) return null;
      } catch {}
      return "repaired";
    }
  } else if (readdirSync(dir).every((file) => hookFiles.includes(file))) {
    const installed = hookVersion(dir);
    if (installed === version || manualVersions.has(installed))
      return "adopted";
  }
  throw new Error(
    `Unrecognized agy-acp-steer installation at ${dir}. Resolve the name conflict before repair.`,
  );
}
