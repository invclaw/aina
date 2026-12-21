export interface AdapterSqliteStatus {
  available: boolean;
  version: string | null;
  reason: string | null;
}

export interface AdapterRuntime {
  kind: "node" | "electron";
  nodeVersion: string;
  electronVersion: string | null;
  platform: string;
  arch: string;
  execPath: string;
  sqlite: AdapterSqliteStatus;
}

export type SqliteImporter = () => Promise<unknown>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function probeAdapterSqlite(
  importSqlite: SqliteImporter = () => import("node:sqlite"),
): Promise<AdapterSqliteStatus> {
  let module: unknown;
  try {
    module = await importSqlite();
  } catch (error) {
    return {
      available: false,
      version: null,
      reason: `The adapter runtime cannot load the node:sqlite built-in module: ${messageOf(error)}`,
    };
  }
  const DatabaseSync = (
    module as {
      DatabaseSync?: new (path: string) => {
        prepare(sql: string): {
          get(): unknown;
        };
        close(): void;
      };
    }
  ).DatabaseSync;
  if (typeof DatabaseSync !== "function") {
    return {
      available: false,
      version: null,
      reason:
        "The adapter runtime does not expose the node:sqlite DatabaseSync API.",
    };
  }
  let database: { close(): void } | null = null;
  try {
    const db = new DatabaseSync(":memory:");
    database = db;
    const row = db.prepare("select sqlite_version() as version").get() as
      | { version?: unknown }
      | undefined;
    return {
      available: true,
      version:
        typeof row?.version === "string" && row.version.length > 0
          ? row.version
          : null,
      reason: null,
    };
  } catch (error) {
    return {
      available: false,
      version: null,
      reason: `The adapter runtime cannot open a node:sqlite database: ${messageOf(error)}`,
    };
  } finally {
    try {
      database?.close();
    } catch {}
  }
}

export async function probeAdapterRuntime(
  options: {
    sqlite?: AdapterSqliteStatus;
    importSqlite?: SqliteImporter;
  } = {},
): Promise<AdapterRuntime> {
  const sqlite =
    options.sqlite ?? (await probeAdapterSqlite(options.importSqlite));
  const electronVersion = process.versions.electron ?? null;
  return {
    kind: electronVersion === null ? "node" : "electron",
    nodeVersion: process.versions.node,
    electronVersion,
    platform: process.platform,
    arch: process.arch,
    execPath: process.execPath,
    sqlite,
  };
}

export function adapterRuntimeFix(runtime: AdapterRuntime): string | null {
  if (runtime.sqlite.available) return null;
  if (runtime.kind === "electron") {
    return "Upgrade BB to a desktop build whose Electron runtime includes node:sqlite.";
  }
  return (
    "Run BB on Node 22.19.0 or newer with node:sqlite enabled, or use the packaged BB runtime. " +
    "Remove NODE_OPTIONS flags that disable SQLite, then restart BB and redetect."
  );
}
