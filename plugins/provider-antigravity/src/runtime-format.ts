import type { AgyDiagnostic } from "./rpc.js";

type AdapterRuntime = NonNullable<AgyDiagnostic["adapter"]["runtime"]>;

export function formatAdapterRuntime(
  runtime: AdapterRuntime | null,
): string | null {
  if (runtime === null) return null;
  return runtime.kind === "electron"
    ? `Electron ${runtime.electronVersion ?? "unknown"} (Node ${runtime.nodeVersion})`
    : `Node ${runtime.nodeVersion}`;
}

export function formatAdapterSqlite(
  runtime: AdapterRuntime | null,
): string | null {
  if (runtime === null) return null;
  return `node:sqlite ${
    runtime.sqlite.available
      ? (runtime.sqlite.version ?? "available")
      : "unavailable"
  }`;
}
