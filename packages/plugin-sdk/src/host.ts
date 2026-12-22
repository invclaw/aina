export {
  experimental_defineHostEntry,
  type ExperimentalHostEntry,
  type ExperimentalHostPaths,
  type ExperimentalHostRpcContext,
  type ExperimentalHostRpcHandlers,
  type ExperimentalHostSignalContract,
  type ExperimentalHostSignals,
  type ExperimentalHostWatchChange,
  type ExperimentalHostWatchChangeType,
  type ExperimentalHostWatchEvent,
  type ExperimentalHostWatchListener,
  type ExperimentalHostWatchOptions,
  type ExperimentalHostWatchSubscription,
  type ExperimentalHostWorkerLease,
} from "./host-contract.js";
export {
  experimental_filterResolvedNativeRoots,
  experimental_nativeRootsHostContract,
  experimental_nativeRootsResolveInputSchema,
  experimental_nativeRootsResolveOutputSchema,
  type ExperimentalDroppedNativeRoot,
  type ExperimentalFilteredNativeRoots,
  type ExperimentalNativeRootsHostContract,
  type ExperimentalNativeRootsResolveAnswer,
  type ExperimentalNativeRootsResolveInput,
  type ExperimentalNativeRootsResolveOutput,
} from "./native-roots-contract.js";
export {
  EXPERIMENTAL_SESSION_IMPORT_MAX_HOST_BYTES,
  experimental_fitNativeSessionTranscript,
  experimental_nativeSessionImportListInputSchema,
  experimental_nativeSessionImportListOutputSchema,
  experimental_nativeSessionImportReadInputSchema,
  experimental_nativeSessionImportReadOutputSchema,
  experimental_nativeSessionImportSourcesInputSchema,
  experimental_nativeSessionImportSourcesOutputSchema,
  experimental_nativeSessionItemSchema,
  experimental_nativeSessionItemStatusSchema,
  experimental_nativeSessionProjectSchema,
  experimental_nativeSessionSourceSchema,
  experimental_nativeSessionWatchTargetSchema,
  experimental_nativeSessionSummarySchema,
  experimental_nativeSessionTranscriptSchema,
  experimental_nativeSessionTurnSchema,
  experimental_nativeSessionUserContentSchema,
  experimental_sessionImportHostContract,
  type ExperimentalNativeSessionImportListInput,
  type ExperimentalNativeSessionImportListOutput,
  type ExperimentalNativeSessionImportReadInput,
  type ExperimentalNativeSessionImportReadOutput,
  type ExperimentalNativeSessionImportSourcesInput,
  type ExperimentalNativeSessionImportSourcesOutput,
  type ExperimentalNativeSessionItem,
  type ExperimentalNativeSessionItemStatus,
  type ExperimentalNativeSessionProject,
  type ExperimentalNativeSessionSource,
  type ExperimentalNativeSessionWatchTarget,
  type ExperimentalNativeSessionSummary,
  type ExperimentalNativeSessionTranscript,
  type ExperimentalNativeSessionTurn,
  type ExperimentalNativeSessionUserContent,
  type ExperimentalSessionImportHostContract,
} from "./session-import-contract.js";
export {
  experimental_resolveClaudePluginRoots,
  experimental_resolveVendorPluginRoots,
  type ExperimentalClaudePluginRoots,
  type ExperimentalClaudePluginRootsArgs,
  type ExperimentalVendorPlugin,
  type ExperimentalVendorPluginRoots,
  type ExperimentalVendorPluginRootsArgs,
} from "./vendor-plugin-roots.js";

export { experimental_killProcessesWithCwdUnder } from "./kill-processes.js";

/**
 * Cut text to at most `maxChars` UTF-16 code units from the start or the end
 * without splitting a surrogate pair. Experimental: see docs/api_to_audit.md.
 */
export {
  sliceUtf16Head as experimental_sliceUtf16Head,
  sliceUtf16Tail as experimental_sliceUtf16Tail,
} from "@bb/text-utils";

export {
  experimental_readProcessIdentity,
  type ExperimentalProcessIdentity,
} from "./process-identity.js";

/**
 * Spawns output-only child processes with a sanitized inherited environment
 * for host-local plugin operations such as git.
 * Experimental: see docs/api_to_audit.md.
 */
export {
  sanitizeInheritedChildProcessEnv as experimental_sanitizeInheritedChildProcessEnv,
  spawnPortableOutputProcess as experimental_spawnPortableOutputProcess,
} from "@bb/process-utils";
export type { SanitizeInheritedChildProcessEnvArgs as ExperimentalSanitizeInheritedChildProcessEnvArgs } from "@bb/process-utils";

export { runVcsProcess as experimental_runVcsProcess } from "@bb/process-utils";
export type {
  VcsProcessOptions as ExperimentalVcsProcessOptions,
  VcsProcessPriority as ExperimentalVcsProcessPriority,
} from "@bb/process-utils";
