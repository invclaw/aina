import { resolveAgyCli, type ResolveAgyCliOptions } from "./cli";

export {
  resolveAgyCli,
  type AgyCliResolution,
  type ResolveAgyCliOptions,
} from "./cli";

export function resolveAgyBinary(options?: ResolveAgyCliOptions): string {
  const resolution = resolveAgyCli(options);
  if (resolution.ok) return resolution.path;
  throw new Error(resolution.message);
}
