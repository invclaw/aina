import type {
  BbPluginApi,
  PluginProviderDeclaration,
} from "@get-bb/plugin-sdk";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { z } from "zod";
import { acpHostContract } from "./src/contract.js";

const agentSchema = experimental_acpLaunchSpecSchema
  .extend({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    dialect: z.literal("workbuddy").optional(),
    icon: z.string().optional(),
    iconTint: z.object({ light: z.string(), dark: z.string() }).optional(),
    supportsManualCompaction: z.boolean().default(false),
    supportsNativeUserQuestion: z.boolean().default(false),
    supportsServiceTier: z.boolean().default(true),
    providerUsage: z.boolean().default(false),
    steeringMode: z.enum(["auto", "interrupt", "prompt"]).optional(),
    permissionModes: z
      .array(z.enum(["accept-edits", "full", "auto"]))
      .min(1)
      .default(["accept-edits", "full"]),
    reasoningLevels: z
      .array(
        z.enum([
          "none",
          "low",
          "medium",
          "high",
          "xhigh",
          "max",
          "ultra",
          "ultracode",
        ]),
      )
      .min(1)
      .default(["low", "medium", "high", "xhigh", "max"]),
    fork: z.enum(["none", "tip", "checkpoint"]).default("checkpoint"),
    env: z
      .record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), z.string())
      .default({}),
    args: z.array(z.string()).default([]),
  })
  .strict();
const agentsSchema = z
  .array(agentSchema)
  .refine(
    (entries) => new Set(entries.map((e) => e.id)).size === entries.length,
    "Duplicate agent ID",
  );
type Agent = z.infer<typeof agentSchema>;
function declaration(agent: Agent): PluginProviderDeclaration {
  const {
    id,
    icon,
    iconTint,
    supportsManualCompaction,
    supportsNativeUserQuestion,
    supportsServiceTier,
    providerUsage,
    steeringMode,
    permissionModes,
    reasoningLevels,
    fork,
    dialect = "workbuddy",
    ...launch
  } = agent;
  const roots = launch.nativeSkillRoots ?? {
    user: [
      ".workbuddy/skills",
      ".workbuddy/skills-marketplace/skills",
      ".codebuddy/skills",
      ".agents/skills",
    ].map((path) => ({ path, recursive: true })),
    project: [".workbuddy/skills", ".codebuddy/skills", ".agents/skills"].map(
      (path) => ({ path, recursive: true, ancestors: true }),
    ),
  };
  return {
    id: "acp-" + id,
    displayName: launch.displayName,
    family: "acp",
    icon: icon ?? "Code",
    strings: {
      signInHint: "Sign in through the vendor CLI.",
      expiredHint: "Sign in again through the vendor CLI.",
      installUrl: "https://www.codebuddy.ai/",
      iconTint,
    },
    serviceTiers: [
      { id: "default", label: "Default" },
      ...(supportsServiceTier ? [{ id: "fast", label: "Fast" }] : []),
    ],
    experimental_nativeSkillRoots: {
      user: [...roots.user],
      project: [...roots.project],
    },
    experimental_resolvesNativeRoots: !launch.nativeSkillRoots,
    experimental_bridgeOptions: {
      acpDialect: dialect,
      acpLaunchSpec: { ...launch, nativeSkillRoots: roots },
      ...(steeringMode ? { acpSteeringMode: steeringMode } : {}),
    },
    models: { scope: "host" },
    maintenance: { health: true, usage: providerUsage, installation: false },
    capabilities: {
      supportsManualCompaction,
      supportsNativeUserQuestion,
      supportsServiceTier,
      permissionModes,
      reasoningLevels,
      fork,
      supportsThreadArchive: false,
      supportsThreadRename: false,
    },
    composerActions: [],
  };
}
function parse(value: string) {
  return agentsSchema.parse(JSON.parse(value || "[]"));
}
export default async function workBuddy(bb: BbPluginApi) {
  const host = bb.hosts.experimental_client({ contract: acpHostContract });
  const settings = bb.settings.define({
    customAgents: {
      type: "string",
      label: "WorkBuddy and CodeBuddy Code launches",
      experimental_multiline: true,
      default: JSON.stringify([
        {
          id: "codebuddy",
          displayName: "CodeBuddy Code",
          command: "codebuddy",
          args: ["--acp"],
          permissionCli: {
            workspaceWrite: ["--permission-mode", "acceptEdits"],
            full: ["--permission-mode", "bypassPermissions"],
          },
        },
      ]),
      experimental_schema: z.string().refine((value) => {
        try {
          parse(value);
          return true;
        } catch {
          return false;
        }
      }, "Invalid WorkBuddy launch list"),
    },
  });
  const registrations = new Map<
    string,
    { agent: Agent; dispose: () => void; probed: Set<string> }
  >();
  function register(agent: Agent) {
    const provider = declaration(agent);
    registrations.get(provider.id)?.dispose();
    registrations.delete(provider.id);
    const entry = bb.providers.register(provider);
    registrations.set(provider.id, {
      agent,
      probed: new Set(),
      dispose: () => entry.dispose(),
    });
  }
  function clear() {
    for (const entry of registrations.values()) entry.dispose();
    registrations.clear();
  }
  function apply(values: { customAgents: string }) {
    const agents = parse(values.customAgents);
    clear();
    for (const agent of agents) register(agent);
  }
  apply(await settings.get());
  settings.onChange(apply);
  bb.onDispose(clear);
  bb.events.on("thread.active", async ({ thread }) => {
    const current = registrations.get(thread.providerId);
    if (!current || !thread.environmentId || current.agent.fork === "none")
      return;
    const { hostId } = await bb.sdk.environments.get({
      environmentId: thread.environmentId,
    });
    if (
      current.probed.has(hostId) ||
      registrations.get(thread.providerId) !== current
    )
      return;
    current.probed.add(hostId);
    const { command, args, env, cwd, fork } = current.agent;
    try {
      const probe = await host.call(
        "probeAgent",
        {
          command,
          args,
          env,
          ...(cwd === undefined ? {} : { cwd }),
          dialectId: "workbuddy",
        },
        { hostId },
      );
      if (registrations.get(thread.providerId) !== current) return;
      if (!probe.reachable) {
        current.probed.delete(hostId);
        return;
      }
      const supported = !probe.fork
        ? "none"
        : probe.checkpointFork
          ? fork
          : "tip";
      if (supported !== fork) register({ ...current.agent, fork: supported });
    } catch (error) {
      current.probed.delete(hostId);
      bb.log.warn("WorkBuddy capability check failed: " + String(error));
    }
  });
}
