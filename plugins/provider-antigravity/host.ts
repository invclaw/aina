import { homedir } from "node:os";
import { join } from "node:path";
import { experimental_execHostFile } from "@get-bb/plugin-sdk/process";
import {
  experimental_defineHostEntry,
  experimental_fitNativeSessionTranscript,
} from "@get-bb/plugin-sdk/host";
import { antigravityHostContract } from "./src/host-contract.js";
import { agyDiagnosticSchema, type AgyDiagnostic } from "./src/rpc.js";
import {
  createBridgeIo,
  experimental_defineProviderBridge,
  providerHealthResultSchema,
  providerUsageResultSchema,
  withoutBridgeRuntimeEnv,
  type ProviderBridgeEntry,
} from "@get-bb/plugin-sdk/provider-bridge";
import { withProviderMaintenance } from "bb-plugin-provider-acp/maintenance-bridge";
import {
  experimental_steeringAcpProviderBridge,
  experimental_acpLaunchSpecSchema,
} from "@get-bb/plugin-sdk/provider-bridge/acp";
import { z } from "zod";
import { resolveAntigravityNativeRoots } from "./src/native-roots.js";
import {
  ADAPTER_MISSING_FIX,
  ADAPTER_MISSING_REASON,
  readSelfEmbeddedAdapterAssets,
  resolveAdapterAssets,
  type AdapterAssets,
} from "./src/adapter-assets.js";
import {
  listAntigravitySessions,
  listAntigravitySessionSources,
  readAntigravitySessionTranscript,
} from "./src/native-session-import.js";

const LAUNCH_COMMAND = "bb-agy";

const options = z.looseObject({
  providerId: z.literal("acp-agy").optional(),
  providerOptions: z
    .looseObject({
      acpLaunchSpec: z.looseObject({
        command: z.string(),
        args: z.array(z.string()).optional(),
        env: z.record(z.string(), z.string()).optional(),
      }),
    })
    .optional(),
});
const request = z.looseObject({
  params: options.extend({ options: options.optional() }),
});

function isElectron(): boolean {
  return process.versions.electron !== undefined;
}

export function adapterProcessEnv(
  env: NodeJS.ProcessEnv,
  electron: boolean = isElectron(),
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined) next[key] = value;
  }
  if (electron) next.ELECTRON_RUN_AS_NODE = "1";
  else delete next.ELECTRON_RUN_AS_NODE;
  return next;
}

export function rewriteLaunchSpec(
  line: string,
  assets: AdapterAssets | null,
  options: { electron?: boolean; execPath?: string } = {},
): string {
  if (assets === null) return line;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return line;
  }
  const result = request.safeParse(raw);
  if (!result.success) return line;
  const spec = (
    result.data.params.options?.providerOptions ??
    result.data.params.providerOptions
  )?.acpLaunchSpec;
  if (spec?.command !== LAUNCH_COMMAND) return line;
  spec.command = options.execPath ?? process.execPath;
  spec.args = [assets.entry, ...(spec.args ?? [])];
  const env = { ...spec.env };
  if (process.env.AGY_ACP_BASELINE_PEER) {
    env.AGY_ACP_BASELINE_PEER = process.env.AGY_ACP_BASELINE_PEER;
  }
  spec.env = adapterProcessEnv(env, options.electron ?? isElectron());
  return JSON.stringify(result.data);
}

function missingAdapterDiagnostic(
  configuredPath: string | null,
): AgyDiagnostic {
  const statusMessage = `${ADAPTER_MISSING_REASON} ${ADAPTER_MISSING_FIX}`;
  const unavailable = { available: false, reason: statusMessage };
  return {
    status: "unknown",
    statusMessage,
    resolution: {
      ok: false,
      kind: "adapter_missing",
      reason: "adapter_missing",
      configuredPath,
      message: statusMessage,
    },
    executablePath: null,
    executableSource: null,
    configuredPath,
    installedVersion: null,
    baselineVersion: null,
    meetsBaseline: false,
    outdated: false,
    loginCommand: null,
    capabilities: {
      chat: unavailable,
      tipFork: unavailable,
      checkpointFork: unavailable,
      steering: unavailable,
      scheduling: unavailable,
    },
    forkProbe: null,
    hookProbe: null,
    modelsProbe: null,
    adapter: {
      available: false,
      version: null,
      entry: null,
      hookBundleDir: null,
      reason: ADAPTER_MISSING_REASON,
      fix: ADAPTER_MISSING_FIX,
      runtime: null,
    },
  };
}

export function withAgyMaintenance(
  delegate: ProviderBridgeEntry,
  assets: AdapterAssets | null,
  write?: (line: string) => void,
): ProviderBridgeEntry {
  return withProviderMaintenance(
    delegate,
    ({ id, method, params }) => {
      if (params.providerId !== "acp-agy") return null;
      const usage = method === "provider/usage";
      return async (io, signal) => {
        if (assets === null) {
          sendMaintenanceError(
            io,
            id,
            usage,
            ADAPTER_MISSING_REASON,
            missingAdapterDiagnostic(null).adapter,
          );
          return;
        }
        const entry = usage ? assets.usageEntry : assets.entry;
        if (entry === null) {
          sendMaintenanceError(
            io,
            id,
            usage,
            "The bundled Antigravity usage helper is missing from this aina installation.",
          );
          return;
        }
        const launch = experimental_acpLaunchSpecSchema.safeParse(
          params.providerOptions?.acpLaunchSpec,
        );
        const env = withoutBridgeRuntimeEnv({
          ...process.env,
          ...params.envVars,
          ...(launch.success ? launch.data.env : {}),
        });
        try {
          const { stdout } = await experimental_execHostFile(
            process.execPath,
            usage ? [entry] : [entry, "status"],
            {
              timeout: 25000,
              signal,
              env: adapterProcessEnv(env),
            },
          );
          const value: unknown = JSON.parse(stdout);
          if (usage) {
            io.sendResult(id, providerUsageResultSchema.parse(value));
            return;
          }
          const diagnostic = agyDiagnosticSchema.parse(value);
          io.sendResult(
            id,
            providerHealthResultSchema.parse({
              supported: true,
              health: {
                status: diagnostic.status,
                statusMessage: diagnostic.statusMessage,
                accountEmail: null,
                planLabel: null,
                installedVersion: diagnostic.installedVersion,
                minimumSupportedVersion: diagnostic.baselineVersion ?? null,
                canInstall: false,
                canUpdate: false,
                loginCommand: diagnostic.loginCommand ?? "agy login",
                adapter: diagnostic.adapter,
              },
            }),
          );
        } catch {
          if (signal.aborted) return;
          sendMaintenanceError(
            io,
            id,
            usage,
            usage
              ? "Could not read Antigravity account usage on this host. Run bb antigravity status for details."
              : "Could not read Antigravity status on this host. Run bb antigravity status for details.",
          );
        }
      };
    },
    write,
  );
}

function sendMaintenanceError(
  io: ReturnType<typeof createBridgeIo>,
  id: string | number,
  usage: boolean,
  message: string,
  adapter?: AgyDiagnostic["adapter"],
): void {
  io.sendResult(
    id,
    usage
      ? providerUsageResultSchema.parse({
          supported: true,
          usage: {
            status: "error",
            message,
            planLabel: null,
            accountEmail: null,
          },
        })
      : providerHealthResultSchema.parse({
          supported: true,
          health: {
            status: "unknown",
            statusMessage: message,
            accountEmail: null,
            planLabel: null,
            installedVersion: null,
            minimumSupportedVersion: null,
            canInstall: false,
            canUpdate: false,
            loginCommand: "agy login",
            ...(adapter === undefined ? {} : { adapter }),
          },
        }),
  );
}

const embeddedAdapterAssets = readSelfEmbeddedAdapterAssets(import.meta.url);
const adapterAssets = resolveAdapterAssets(
  import.meta.dirname,
  embeddedAdapterAssets,
);

const launchBridge: ProviderBridgeEntry = experimental_defineProviderBridge({
  ...experimental_steeringAcpProviderBridge,
  handleLine(line) {
    return experimental_steeringAcpProviderBridge.handleLine(
      rewriteLaunchSpec(line, adapterAssets),
    );
  },
});

export const experimental_providerBridge = withAgyMaintenance(
  launchBridge,
  adapterAssets,
);

export async function diagnoseAgyHost(
  input: {
    action: "status" | "redetect" | "repair";
    env: Record<string, string>;
  },
  context: { signal: AbortSignal },
) {
  const assets =
    adapterAssets ??
    resolveAdapterAssets(import.meta.dirname, embeddedAdapterAssets);
  if (assets === null)
    return missingAdapterDiagnostic(input.env.AGY_BIN ?? null);
  const { stdout } = await experimental_execHostFile(
    process.execPath,
    [assets.entry, input.action],
    {
      env: adapterProcessEnv({ ...process.env, ...input.env }),
      signal: context.signal,
      timeout: input.action === "repair" ? 60_000 : 30_000,
    },
  );
  return agyDiagnosticSchema.parse(JSON.parse(stdout));
}

function resolveImportEnv(
  providerOptions: Record<string, unknown> | undefined,
): { env: NodeJS.ProcessEnv; homeDir: string } {
  const launchSpec =
    providerOptions !== undefined &&
    typeof providerOptions.acpLaunchSpec === "object" &&
    providerOptions.acpLaunchSpec !== null &&
    !Array.isArray(providerOptions.acpLaunchSpec)
      ? (providerOptions.acpLaunchSpec as Record<string, unknown>)
      : null;
  const specEnv =
    launchSpec !== null &&
    typeof launchSpec.env === "object" &&
    launchSpec.env !== null &&
    !Array.isArray(launchSpec.env)
      ? (launchSpec.env as Record<string, unknown>)
      : null;
  const mergedEnv: NodeJS.ProcessEnv = { ...process.env };
  if (specEnv !== null) {
    for (const [key, value] of Object.entries(specEnv)) {
      if (typeof value === "string" && value.length > 0) {
        mergedEnv[key] = value;
      }
    }
  }
  const homeDir =
    typeof mergedEnv.HOME === "string" && mergedEnv.HOME.length > 0
      ? mergedEnv.HOME
      : homedir();
  return { env: mergedEnv, homeDir };
}

export default experimental_defineHostEntry({
  contract: antigravityHostContract,
  handlers: {
    diagnoseAgy: diagnoseAgyHost,
    resolveNativeRoots: (input) =>
      resolveAntigravityNativeRoots({
        cwd: input.cwd,
        homeDir: homedir(),
      }),
    "nativeSessionImport.sources": (input) => {
      const { env, homeDir } = resolveImportEnv(input.providerOptions);
      return listAntigravitySessionSources({ env, homeDir });
    },
    "nativeSessionImport.list": (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(
          `Unknown Antigravity history source "${input.sourceId}"`,
        );
      }
      const { env, homeDir } = resolveImportEnv(input.providerOptions);
      return listAntigravitySessions({
        env,
        homeDir,
        cursor: input.cursor,
      });
    },
    "nativeSessionImport.read": async (input) => {
      if (input.sourceId !== undefined && input.sourceId !== "default") {
        throw new Error(
          `Unknown Antigravity history source "${input.sourceId}"`,
        );
      }
      const { env, homeDir } = resolveImportEnv(input.providerOptions);
      return experimental_fitNativeSessionTranscript(
        await readAntigravitySessionTranscript({
          env,
          homeDir,
          sessionId: input.sessionId,
          cwd: input.cwd,
        }),
      );
    },
  },
});
