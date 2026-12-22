import { z } from "zod";
import type { PluginProviderReasoningLevel } from "@get-bb/plugin-sdk";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";
import type { AcpLaunchSpec } from "@get-bb/plugin-sdk/provider-bridge/acp";
import type { AcpNativeRootsResolver } from "./native-roots/resolver.js";
import { WORKBUDDY_NATIVE_ROOTS_RESOLVERS } from "./native-roots/workbuddy.js";
import { registryAgentIcon } from "./registry-icons.js";

export const ACP_FAMILY = "acp";

export function formatCustomAcpProviderId(slug: string): string {
  return `acp-${slug}`;
}

export type { AcpLaunchSpec };

export interface AcpAgentDefinition {
  id: string;
  displayName: string;
  icon?: string;
  launch: AcpLaunchSpec;
  dialect?: string;
  visibility?: "always" | "installed";
  signInCommand?: string;
  installUrl?: string;
  iconTint?: { light: string; dark: string };
  supportsManualCompaction?: boolean;
  supportsNativeUserQuestion?: boolean;
  fork?: "none" | "tip" | "checkpoint";
  steeringMode?: "auto" | "interrupt" | "prompt";
  parameterizedModelPicker?: boolean;
  primaryModels?: readonly string[];
  reasoningProbePriorityModelIds?: readonly string[];
  permissionModes?: readonly ("accept-edits" | "auto" | "full")[];
  supportsServiceTier?: boolean;
  enhanced?: "cursor";
  reasoningLevels?: readonly PluginProviderReasoningLevel[];
  providerUsage?: boolean;
  providerInstallation?: boolean;
  supportsSessionImport?: boolean;
  nativeRootsResolver?: AcpNativeRootsResolver;
  modelCatalogScope?: "host" | "workspace";
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/u;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

const launchSpecFields = experimental_acpLaunchSpecSchema.shape;

const CUSTOM_AGENT_GLYPH = "Toolbox";

const REGISTRY_AGENT_DIALECTS: Readonly<Record<string, string>> = {
  "codebuddy-code": "workbuddy",
  "grok-build": "grok",
  workbuddy: "workbuddy",
};

export const customAcpAgentSchema = z
  .object({
    id: z.string().regex(SLUG_PATTERN),
    displayName: z.string().min(1),
    icon: z.string().trim().min(1).optional(),
    iconTint: z
      .object({
        light: z.string().trim().min(1),
        dark: z.string().trim().min(1),
      })
      .strict()
      .optional(),
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string().regex(ENV_NAME_PATTERN), z.string()).default({}),
    cwd: z.string().min(1).optional(),
    dialect: z.string().min(1).optional(),
    steeringMode: z.enum(["auto", "interrupt", "prompt"]).optional(),
    modelCli: launchSpecFields.modelCli,
    reasoningCli: launchSpecFields.reasoningCli,
    nativeReasoning: launchSpecFields.nativeReasoning,
    nativeSkillRoots: launchSpecFields.nativeSkillRoots,
    permissionCli: launchSpecFields.permissionCli,
    fork: z.enum(["none", "tip", "checkpoint"]).optional(),
    supportsManualCompaction: z.boolean().optional(),
    supportsNativeUserQuestion: z.boolean().optional(),
    providerUsage: z.boolean().optional(),
    permissionModes: z
      .array(z.enum(["accept-edits", "auto", "full"]))
      .min(1)
      .optional(),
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
      .optional(),
    supportsServiceTier: z.boolean().optional(),
  })
  .strict()
  .transform((agent) => {
    const resolvedDialect = agent.dialect ?? REGISTRY_AGENT_DIALECTS[agent.id];
    return {
      ...agent,
      supportsManualCompaction:
        agent.supportsManualCompaction ?? resolvedDialect === "workbuddy",
      supportsNativeUserQuestion:
        agent.supportsNativeUserQuestion ?? resolvedDialect === "workbuddy",
    };
  });
export type CustomAcpAgent = z.infer<typeof customAcpAgentSchema>;

const WORKBUDDY_DEFAULT_SKILL_ROOTS: NonNullable<
  AcpLaunchSpec["nativeSkillRoots"]
> = {
  user: [
    { path: ".workbuddy/skills", recursive: true },
    { path: ".workbuddy/skills-marketplace/skills", recursive: true },
    { path: ".codebuddy/skills", recursive: true },
    { path: ".agents/skills", recursive: true },
  ],
  project: [
    { path: ".workbuddy/skills", recursive: true, ancestors: true },
    { path: ".codebuddy/skills", recursive: true, ancestors: true },
    { path: ".agents/skills", recursive: true, ancestors: true },
  ],
};

export function customAcpAgentDefinition(
  agent: CustomAcpAgent,
  shipped?: AcpAgentDefinition,
): AcpAgentDefinition {
  const providerId = formatCustomAcpProviderId(agent.id);
  const dialect = agent.dialect ?? REGISTRY_AGENT_DIALECTS[agent.id];
  const fork =
    agent.fork ?? (dialect === "workbuddy" ? "checkpoint" : undefined);
  const nativeSkillRoots =
    agent.nativeSkillRoots ??
    shipped?.launch.nativeSkillRoots ??
    (dialect === "workbuddy" ? WORKBUDDY_DEFAULT_SKILL_ROOTS : undefined);
  const nativeRootsResolver =
    shipped?.nativeRootsResolver ??
    (dialect === "workbuddy"
      ? WORKBUDDY_NATIVE_ROOTS_RESOLVERS[providerId]
      : undefined);
  return {
    id: providerId,
    displayName: agent.displayName,
    icon: agent.icon?.startsWith("acp-extensions/")
      ? (shipped?.icon ?? CUSTOM_AGENT_GLYPH)
      : (agent.icon ??
        shipped?.icon ??
        registryAgentIcon(agent.id) ??
        CUSTOM_AGENT_GLYPH),
    launch: {
      displayName: agent.displayName,
      command: agent.command,
      args: [...agent.args],
      env: { ...agent.env },
      ...(agent.cwd === undefined ? {} : { cwd: agent.cwd }),
      ...(agent.modelCli === undefined ? {} : { modelCli: agent.modelCli }),
      ...(agent.reasoningCli === undefined
        ? {}
        : { reasoningCli: agent.reasoningCli }),
      ...(agent.nativeReasoning === undefined
        ? {}
        : { nativeReasoning: agent.nativeReasoning }),
      ...(nativeSkillRoots === undefined ? {} : { nativeSkillRoots }),
      ...(agent.permissionCli === undefined
        ? {}
        : { permissionCli: agent.permissionCli }),
    },
    ...(agent.providerUsage ? { providerUsage: true } : {}),
    ...(dialect === undefined ? {} : { dialect }),
    ...(nativeRootsResolver === undefined ? {} : { nativeRootsResolver }),
    ...(shipped?.supportsSessionImport === true
      ? { supportsSessionImport: true }
      : {}),
    ...(shipped?.modelCatalogScope === "workspace" ||
    agent.dialect === "opencode"
      ? { modelCatalogScope: "workspace" as const }
      : {}),
    visibility: "always",
    fork,
    iconTint:
      agent.iconTint ??
      (agent.icon === undefined || agent.icon.startsWith("acp-extensions/")
        ? shipped?.iconTint
        : undefined),
    permissionModes: agent.permissionModes,
    reasoningLevels: agent.reasoningLevels,
    supportsServiceTier: agent.supportsServiceTier,
    steeringMode: agent.steeringMode,
    supportsManualCompaction: agent.supportsManualCompaction,
    supportsNativeUserQuestion: agent.supportsNativeUserQuestion,
  };
}

export function parseCustomAcpAgents(args: {
  entries: readonly unknown[];
  reservedProviderIds: ReadonlySet<string>;
}): {
  agents: CustomAcpAgent[];
  problems: string[];
  acceptedIndices: ReadonlyMap<string, number>;
} {
  const agents: CustomAcpAgent[] = [];
  const problems: string[] = [];
  const acceptedIndices = new Map<string, number>();
  for (const [index, entry] of args.entries.entries()) {
    const parsed = customAcpAgentSchema.safeParse(entry);
    if (!parsed.success) {
      problems.push(
        `entry ${index} is not a valid agent: ${parsed.error.message}`,
      );
      continue;
    }
    const providerId = formatCustomAcpProviderId(parsed.data.id);
    if (args.reservedProviderIds.has(providerId)) {
      problems.push(
        `agent "${parsed.data.id}" resolves to built-in provider "${providerId}"`,
      );
      continue;
    }
    if (acceptedIndices.has(parsed.data.id)) {
      problems.push(`agent "${parsed.data.id}" is configured more than once`);
      continue;
    }
    const launch = experimental_acpLaunchSpecSchema.safeParse(
      customAcpAgentDefinition(parsed.data).launch,
    );
    if (!launch.success) {
      problems.push(
        `agent "${parsed.data.id}" does not produce a launch the bridge accepts: ${launch.error.message}`,
      );
      continue;
    }
    acceptedIndices.set(parsed.data.id, index);
    agents.push(parsed.data);
  }
  return { agents, problems, acceptedIndices };
}
