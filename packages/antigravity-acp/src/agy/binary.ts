import { resolveAgyCli, type ResolveAgyCliOptions } from "./cli";

export {
  resolveAgyCli,
  type AgyCliResolution,
  type ResolveAgyCliOptions,
} from "./cli";

export function resolveAgyBinary(options?: ResolveAgyCliOptions): string {
  const resolution = resolveAgyCli(options);
  if (resolution.ok) return resolution.path;
  if (resolution.kind === "invalid_explicit") {
    throw new Error(resolution.message);
  }
  const platform = options?.platform ?? process.platform;
  return platform === "win32" ? "agy.exe" : "agy";
}
