import {
  PluginCliError,
  cliCommand,
  defineCli,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { registerUsageSource } from "bb-plugin-provider-acp/usage-source";
import { ANTIGRAVITY_NATIVE_SKILL_ROOTS } from "./src/native-roots.js";
import { antigravityHostContract } from "./src/host-contract.js";
import { antigravityRpcContract, type AgyDiagnostic } from "./src/rpc.js";
import { z } from "zod";

const JSON_OPTION = {
  type: "boolean" as const,
  description: "Emit machine-readable JSON",
};

type AgyAction = "status" | "redetect" | "repair";

export default async function antigravity(bb: BbPluginApi) {
  registerUsageSource(bb);
  const nativeSkillRoots = {
    user: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.user],
    project: [...ANTIGRAVITY_NATIVE_SKILL_ROOTS.project],
  };
  const settings = bb.settings.define({
    cliPath: {
      type: "string",
      label: "AGY CLI path",
      default: "",
      description:
        "Absolute path on the execution host. Leave empty to use AGY_BIN or PATH.",
      experimental_schema: z
        .string()
        .refine(
          (value) => value.trim() === "" || value.trim().startsWith("/"),
          "AGY CLI path must be absolute or empty.",
        ),
    },
    accountHome: {
      type: "string",
      label: "AGY account home",
      default: "",
      description:
        "Existing HOME override for the AGY account on the execution host.",
    },
    stateDir: {
      type: "string",
      label: "Adapter state directory",
      default: "",
      description: "Existing AGY_ACP_STATE_DIR on the execution host.",
    },
    conversationsDir: {
      type: "string",
      label: "Conversation directory",
      default: "",
      description: "Existing AGY_CONVERSATIONS_DIR on the execution host.",
    },
  });
  const host = bb.hosts.experimental_client({
    contract: antigravityHostContract,
  });
  const currentSettings = await settings.get();

  function executionEnv(value: typeof currentSettings): Record<string, string> {
    return {
      ...(value.cliPath ? { AGY_BIN: value.cliPath } : {}),
      ...(value.accountHome ? { HOME: value.accountHome } : {}),
      ...(value.stateDir ? { AGY_ACP_STATE_DIR: value.stateDir } : {}),
      ...(value.conversationsDir
        ? { AGY_CONVERSATIONS_DIR: value.conversationsDir }
        : {}),
    };
  }

  async function selectHost(hostId?: string): Promise<string> {
    if (hostId) return hostId;
    const hosts = await bb.sdk.hosts.list();
    const selected =
      hosts.find((item) => item.status !== "disconnected") ?? hosts[0];
    if (!selected) throw new Error("No execution host is available.");
    return selected.id;
  }

  async function diagnose(action: AgyAction, hostId?: string) {
    const value = await settings.get();
    return host.call(
      "diagnoseAgy",
      { action, env: executionEnv(value) },
      {
        hostId: await selectHost(hostId),
        timeoutMs: action === "repair" ? 60_000 : 30_000,
      },
    );
  }

  function formatDiagnostic(diagnostic: AgyDiagnostic, json: boolean): string {
    if (json) return `${JSON.stringify(diagnostic, null, 2)}\n`;
    const adapterRuntime = diagnostic.adapter.runtime;
    const adapter = diagnostic.adapter.available
      ? [
          diagnostic.adapter.version ?? "bundled",
          adapterRuntime
            ? adapterRuntime.kind === "electron"
              ? `Electron ${adapterRuntime.electronVersion ?? "unknown"} (Node ${adapterRuntime.nodeVersion})`
              : `Node ${adapterRuntime.nodeVersion}`
            : "runtime unknown",
          adapterRuntime
            ? `node:sqlite ${adapterRuntime.sqlite.available ? (adapterRuntime.sqlite.version ?? "available") : "unavailable"}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : [diagnostic.adapter.reason, diagnostic.adapter.fix]
          .filter(Boolean)
          .join(" ");
    const capabilities = Object.entries(diagnostic.capabilities)
      .map(
        ([name, value]) =>
          `${name}=${value.available ? "ready" : value.reason}`,
      )
      .join(" ");
    return (
      [
        `Antigravity ${diagnostic.status}`,
        `CLI: ${diagnostic.executablePath ?? "unavailable"}`,
        `Version: ${diagnostic.installedVersion ?? "unavailable"}`,
        `Adapter: ${adapter || "unavailable"}`,
        `Sign-in: ${
          diagnostic.modelsProbe?.authenticated === true
            ? "signed in"
            : "required or unknown"
        }`,
        "Permissions: Full access",
        `Capabilities: ${capabilities}`,
        diagnostic.statusMessage ?? "",
      ]
        .filter(Boolean)
        .join("\n") + "\n"
    );
  }

  bb.rpc.register(antigravityRpcContract, {
    status: ({ hostId }) => diagnose("status", hostId),
    redetect: ({ hostId }) => diagnose("redetect", hostId),
    repair: ({ hostId }) => diagnose("repair", hostId),
    setPath: async ({ hostId, path }) => {
      if (path !== null && !path.startsWith("/"))
        throw new Error("AGY CLI path must be absolute.");
      await settings.experimental_set({ cliPath: path ?? "" });
      return diagnose("redetect", hostId);
    },
  });

  bb.cli.register(
    defineCli({
      name: "antigravity",
      summary: "Inspect and repair the Antigravity provider",
      commands: {
        status: cliCommand({
          summary: "Show the effective CLI, authentication and capabilities",
          options: {
            host: { type: "string", description: "Execution host ID" },
            json: JSON_OPTION,
          },
          async run(input) {
            const diagnostic = await diagnose("status", input.options.host);
            return {
              exitCode: 0,
              stdout: formatDiagnostic(diagnostic, input.options.json),
            };
          },
        }),
        redetect: cliCommand({
          summary: "Run fresh Antigravity capability detection",
          options: {
            host: { type: "string", description: "Execution host ID" },
            json: JSON_OPTION,
          },
          async run(input) {
            const diagnostic = await diagnose("redetect", input.options.host);
            return {
              exitCode: 0,
              stdout: formatDiagnostic(diagnostic, input.options.json),
            };
          },
        }),
        repair: cliCommand({
          summary: "Repair the BB-owned Antigravity hooks and recheck them",
          options: {
            host: { type: "string", description: "Execution host ID" },
            json: JSON_OPTION,
          },
          async run(input) {
            const diagnostic = await diagnose("repair", input.options.host);
            return {
              exitCode: 0,
              stdout: formatDiagnostic(diagnostic, input.options.json),
            };
          },
        }),
        path: cliCommand({
          summary: "Set or clear the Antigravity CLI path",
          positionals: [
            {
              name: "value",
              description: "Absolute path, or empty to use PATH",
              required: true,
            },
          ],
          options: {
            host: { type: "string", description: "Execution host ID" },
            json: JSON_OPTION,
          },
          async run(input) {
            const value = input.positionals.value.trim();
            if (value && !value.startsWith("/"))
              throw new PluginCliError("AGY CLI path must be absolute.", {
                code: "invalid_value",
              });
            await settings.experimental_set({ cliPath: value });
            const diagnostic = await diagnose("redetect", input.options.host);
            return {
              exitCode: 0,
              stdout: formatDiagnostic(diagnostic, input.options.json),
            };
          },
        }),
      },
    }),
  );

  function register(value: Awaited<ReturnType<typeof settings.get>>) {
    return bb.providers.register({
      id: "acp-agy",
      displayName: "Antigravity",
      family: "acp",
      icon: "./icons/antigravity.svg",
      strings: {
        signInHint: "Run `agy login` on the machine to sign in.",
        expiredHint:
          "Your Antigravity session expired. Run `agy login` on the machine to sign in.",
        installUrl: "https://antigravity.google/docs/cli",
        iconTint: { light: "#3186FF", dark: "#60A5FA" },
      },
      experimental_visibility: "installed",
      experimental_nativeSkillRoots: nativeSkillRoots,
      experimental_resolvesNativeRoots: true,
      experimental_bridgeOptions: {
        acpDialect: "agy",
        acpLaunchSpec: {
          displayName: "Antigravity",
          command: "bb-agy",
          requireRestore: true,
          args: [],
          env: executionEnv(value),
          nativeSkillRoots,
        },
      },
      models: { scope: "host" },
      maintenance: { health: true, usage: true, installation: false },
      capabilities: {
        supportsServiceTier: false,
        supportsNativeUserQuestion: false,
        supportsManualCompaction: true,
        supportsThreadArchive: false,
        supportsThreadRename: false,
        fork: "checkpoint",
        experimental_strictHistoricalFork: true,
        permissionModes: ["full"],
        reasoningLevels: ["none", "low", "medium", "high", "xhigh", "max"],
      },
      serviceTiers: [{ id: "default", label: "Default" }],
      composerActions: [],
    });
  }
  let registration = register(currentSettings);
  settings.onChange((next) => {
    registration.dispose();
    registration = register(next);
  });
}
