import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  ExperimentalHostEntry,
  ExperimentalHostRpcContext,
} from "./host-contract.js";
import {
  EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES,
  experimental_nativeSessionImportListOutputSchema,
  experimental_nativeSessionImportReadOutputSchema,
  experimental_nativeSessionImportSourcesOutputSchema,
  type ExperimentalNativeSessionImportListOutput,
  type ExperimentalNativeSessionImportReadOutput,
  type ExperimentalNativeSessionImportSourcesOutput,
} from "./session-import-contract.js";

const REQUIRED_SESSION_IMPORT_METHODS = [
  "nativeSessionImport.sources",
  "nativeSessionImport.list",
  "nativeSessionImport.read",
] as const;

export type SessionImportConformanceRuleId =
  | "contract/methods-exported"
  | "sources/schema-valid"
  | "list/schema-valid"
  | "list/invalid-cursor-rejected"
  | "list/invalid-source-rejected"
  | "read/schema-valid"
  | "read/host-ipc-byte-budget"
  | "read/rejects-path-traversal"
  | "read/invalid-source-rejected"
  | "store/read-only";

export interface SessionImportConformanceCheckResult {
  readonly id: SessionImportConformanceRuleId;
  readonly status: "pass" | "fail";
  readonly detail?: string;
}

export interface SessionImportConformanceReport {
  readonly providerId: string;
  readonly passed: boolean;
  readonly results: readonly SessionImportConformanceCheckResult[];
}

export interface RunSessionImportConformanceOptions {
  /** The plugin's `bb.host` default export created by `experimental_defineHostEntry`. */
  readonly hostEntry: ExperimentalHostEntry<any, any>;
  /** Provider ID under test (for example `"my-provider"`). */
  readonly providerId: string;
  /** Optional provider options forwarded in every `nativeSessionImport.*` call. */
  readonly providerOptions?: Record<string, unknown>;
  /** Session ID expected to appear in `list` and succeed in `read`. */
  readonly expectedSessionId: string;
  /** Optional additional session IDs expected in `list` (used to verify newest-first sorting when 2+ exist). */
  readonly expectedSessionIds?: readonly string[];
  /** Optional session ID pointing to an oversized (>8 MiB) fixture to verify host IPC compaction. */
  readonly oversizedSessionId?: string;
  /** Root directory of the native session store fixture, verified unmodified after all RPC calls. */
  readonly storeRootDir: string;
  /** Temporary directory provided to host RPC context. */
  readonly tempDir?: string;
}

function createStubHostContext(tempDir: string): ExperimentalHostRpcContext {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    lifecycle: { signal: controller.signal },
    experimental_paths: {
      dataDir: tempDir,
      tempDir,
    },
    experimental_emitSignal: async () => undefined,
    experimental_watch: async () => ({
      dispose: async () => undefined,
    }),
    experimental_retainWorker: () => ({
      dispose: async () => undefined,
    }),
  };
}

async function snapshotDirectoryTree(
  rootDir: string,
): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>();
  const walk = async (currentDir: string): Promise<void> => {
    const entries = await readdir(currentDir, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootDir, fullPath);
      if (entry.isDirectory()) {
        snapshot.set(relPath, "dir");
        await walk(fullPath);
      } else if (entry.isFile()) {
        const info = await stat(fullPath);
        snapshot.set(relPath, `file:${info.size}:${Math.trunc(info.mtimeMs)}`);
      }
    }
  };
  await walk(rootDir);
  return snapshot;
}

function diffSnapshots(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string | null {
  for (const [key, value] of before) {
    const next = after.get(key);
    if (next !== value) {
      return `Modified or removed "${key}" (before=${value}, after=${next ?? "missing"})`;
    }
  }
  for (const [key, value] of after) {
    if (!before.has(key)) {
      return `Created unexpected path "${key}" (${value})`;
    }
  }
  return null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the canonical session-import contract suite against a provider plugin's
 * `bb.host` entry. Use this in every provider plugin that declares
 * `capabilities.experimental_supportsSessionImport: true`.
 */
export async function experimental_runSessionImportConformance(
  options: RunSessionImportConformanceOptions,
): Promise<SessionImportConformanceReport> {
  const results: SessionImportConformanceCheckResult[] = [];
  const context = createStubHostContext(
    options.tempDir ?? options.storeRootDir,
  );
  const baseOptions =
    options.providerOptions !== undefined
      ? { providerOptions: options.providerOptions }
      : {};
  const handlers = options.hostEntry.handlers as Record<
    string,
    ((input: unknown, ctx: ExperimentalHostRpcContext) => unknown) | undefined
  >;
  const contract = options.hostEntry.contract as Record<string, unknown>;

  const beforeSnapshot = await snapshotDirectoryTree(options.storeRootDir);

  const missingMethods = REQUIRED_SESSION_IMPORT_METHODS.filter(
    (method) => !(method in contract) || typeof handlers[method] !== "function",
  );
  if (missingMethods.length > 0) {
    results.push({
      id: "contract/methods-exported",
      status: "fail",
      detail: `Missing host contract/handlers: ${missingMethods.join(", ")}`,
    });
    return {
      providerId: options.providerId,
      passed: false,
      results,
    };
  }
  results.push({ id: "contract/methods-exported", status: "pass" });

  let sourcesOutput: ExperimentalNativeSessionImportSourcesOutput | null = null;
  try {
    const raw = await handlers["nativeSessionImport.sources"]!(
      { providerId: options.providerId, ...baseOptions },
      context,
    );
    const parsed =
      experimental_nativeSessionImportSourcesOutputSchema.parse(raw);
    if (!parsed.supported || parsed.sources.length === 0) {
      results.push({
        id: "sources/schema-valid",
        status: "fail",
        detail: `Expected supported=true and >=1 source, got supported=${parsed.supported} sources=${parsed.sources.length}`,
      });
    } else {
      sourcesOutput = parsed;
      results.push({ id: "sources/schema-valid", status: "pass" });
    }
  } catch (error) {
    results.push({
      id: "sources/schema-valid",
      status: "fail",
      detail: errorMessage(error),
    });
  }

  const sourceId = sourcesOutput?.sources[0]?.id;
  let listOutput: ExperimentalNativeSessionImportListOutput | null = null;
  try {
    const raw = await handlers["nativeSessionImport.list"]!(
      {
        providerId: options.providerId,
        ...(sourceId !== undefined ? { sourceId } : {}),
        ...baseOptions,
      },
      context,
    );
    const parsed = experimental_nativeSessionImportListOutputSchema.parse(raw);
    const requiredIds = [
      options.expectedSessionId,
      ...(options.expectedSessionIds ?? []),
    ];
    const missingIds = requiredIds.filter(
      (id) => !parsed.sessions.some((session) => session.sessionId === id),
    );
    let sortProblem: string | null = null;
    for (let index = 1; index < parsed.sessions.length; index += 1) {
      const prevMs = Date.parse(parsed.sessions[index - 1]?.updatedAt ?? "");
      const currMs = Date.parse(parsed.sessions[index]?.updatedAt ?? "");
      if (
        Number.isFinite(prevMs) &&
        Number.isFinite(currMs) &&
        currMs > prevMs
      ) {
        sortProblem = `Sessions not sorted newest-first at index ${index}`;
        break;
      }
    }
    if (!parsed.available || missingIds.length > 0 || sortProblem !== null) {
      results.push({
        id: "list/schema-valid",
        status: "fail",
        detail:
          sortProblem ??
          (!parsed.available
            ? "Expected available=true"
            : `Missing expected session IDs: ${missingIds.join(", ")}`),
      });
    } else {
      listOutput = parsed;
      results.push({ id: "list/schema-valid", status: "pass" });
    }
  } catch (error) {
    results.push({
      id: "list/schema-valid",
      status: "fail",
      detail: errorMessage(error),
    });
  }

  try {
    await handlers["nativeSessionImport.list"]!(
      {
        providerId: options.providerId,
        ...(sourceId !== undefined ? { sourceId } : {}),
        cursor: "!!!not-a-valid-cursor!!!",
        ...baseOptions,
      },
      context,
    );
    results.push({
      id: "list/invalid-cursor-rejected",
      status: "fail",
      detail: "Expected invalid cursor to reject with an Error",
    });
  } catch (error) {
    results.push(
      error instanceof Error
        ? { id: "list/invalid-cursor-rejected", status: "pass" }
        : {
            id: "list/invalid-cursor-rejected",
            status: "fail",
            detail: `Rejected with non-Error value: ${String(error)}`,
          },
    );
  }

  try {
    await handlers["nativeSessionImport.list"]!(
      {
        providerId: options.providerId,
        sourceId: "nonexistent-source-id-conformance",
        ...baseOptions,
      },
      context,
    );
    results.push({
      id: "list/invalid-source-rejected",
      status: "fail",
      detail: "Expected unknown sourceId to reject with an Error",
    });
  } catch (error) {
    results.push(
      error instanceof Error
        ? { id: "list/invalid-source-rejected", status: "pass" }
        : {
            id: "list/invalid-source-rejected",
            status: "fail",
            detail: `Rejected with non-Error value: ${String(error)}`,
          },
    );
  }

  const targetSummary = listOutput?.sessions.find(
    (session) => session.sessionId === options.expectedSessionId,
  );
  let readOutput: ExperimentalNativeSessionImportReadOutput | null = null;
  try {
    const raw = await handlers["nativeSessionImport.read"]!(
      {
        providerId: options.providerId,
        sessionId: options.expectedSessionId,
        ...(sourceId !== undefined ? { sourceId } : {}),
        ...(targetSummary?.cwd !== undefined ? { cwd: targetSummary.cwd } : {}),
        ...baseOptions,
      },
      context,
    );
    const parsed = experimental_nativeSessionImportReadOutputSchema.parse(raw);
    const hasUser = parsed.turns.some((turn) =>
      turn.items.some((item) => item.type === "userMessage"),
    );
    const hasAgent = parsed.turns.some((turn) =>
      turn.items.some((item) => item.type === "agentMessage"),
    );
    if (
      parsed.sessionId !== options.expectedSessionId ||
      parsed.turns.length === 0 ||
      !hasUser ||
      !hasAgent
    ) {
      results.push({
        id: "read/schema-valid",
        status: "fail",
        detail: `Expected sessionId=${options.expectedSessionId} with userMessage and agentMessage turns (got turns=${parsed.turns.length}, hasUser=${hasUser}, hasAgent=${hasAgent})`,
      });
    } else {
      readOutput = parsed;
      results.push({ id: "read/schema-valid", status: "pass" });
    }
  } catch (error) {
    results.push({
      id: "read/schema-valid",
      status: "fail",
      detail: errorMessage(error),
    });
  }

  try {
    const encoder = new TextEncoder();
    const checkedTranscripts: ExperimentalNativeSessionImportReadOutput[] = [];
    if (readOutput !== null) {
      checkedTranscripts.push(readOutput);
    }
    if (options.oversizedSessionId !== undefined) {
      const rawOversized = await handlers["nativeSessionImport.read"]!(
        {
          providerId: options.providerId,
          sessionId: options.oversizedSessionId,
          ...(sourceId !== undefined ? { sourceId } : {}),
          ...baseOptions,
        },
        context,
      );
      checkedTranscripts.push(
        experimental_nativeSessionImportReadOutputSchema.parse(rawOversized),
      );
    }
    const oversized = checkedTranscripts.find(
      (transcript) =>
        encoder.encode(JSON.stringify(transcript)).byteLength >
        EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES,
    );
    if (checkedTranscripts.length === 0) {
      results.push({
        id: "read/host-ipc-byte-budget",
        status: "fail",
        detail: "No transcript available to measure byte budget",
      });
    } else if (oversized !== undefined) {
      results.push({
        id: "read/host-ipc-byte-budget",
        status: "fail",
        detail: `Transcript ${oversized.sessionId} exceeded ${EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES} bytes`,
      });
    } else {
      results.push({ id: "read/host-ipc-byte-budget", status: "pass" });
    }
  } catch (error) {
    results.push({
      id: "read/host-ipc-byte-budget",
      status: "fail",
      detail: errorMessage(error),
    });
  }

  try {
    await handlers["nativeSessionImport.read"]!(
      {
        providerId: options.providerId,
        sessionId: "../../etc/passwd",
        ...(sourceId !== undefined ? { sourceId } : {}),
        ...baseOptions,
      },
      context,
    );
    results.push({
      id: "read/rejects-path-traversal",
      status: "fail",
      detail: "Expected path traversal sessionId to reject",
    });
  } catch (error) {
    results.push(
      error instanceof Error
        ? { id: "read/rejects-path-traversal", status: "pass" }
        : {
            id: "read/rejects-path-traversal",
            status: "fail",
            detail: `Rejected with non-Error value: ${String(error)}`,
          },
    );
  }

  try {
    await handlers["nativeSessionImport.read"]!(
      {
        providerId: options.providerId,
        sessionId: options.expectedSessionId,
        sourceId: "nonexistent-source-id-conformance",
        ...(targetSummary?.cwd !== undefined ? { cwd: targetSummary.cwd } : {}),
        ...baseOptions,
      },
      context,
    );
    results.push({
      id: "read/invalid-source-rejected",
      status: "fail",
      detail: "Expected unknown sourceId to reject with an Error",
    });
  } catch (error) {
    results.push(
      error instanceof Error
        ? { id: "read/invalid-source-rejected", status: "pass" }
        : {
            id: "read/invalid-source-rejected",
            status: "fail",
            detail: `Rejected with non-Error value: ${String(error)}`,
          },
    );
  }

  const afterSnapshot = await snapshotDirectoryTree(options.storeRootDir);
  const diff = diffSnapshots(beforeSnapshot, afterSnapshot);
  results.push(
    diff === null
      ? { id: "store/read-only", status: "pass" }
      : { id: "store/read-only", status: "fail", detail: diff },
  );

  return {
    providerId: options.providerId,
    passed: results.every((result) => result.status === "pass"),
    results,
  };
}
