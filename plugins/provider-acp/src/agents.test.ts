import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  customAcpAgentDefinition,
  formatCustomAcpProviderId,
  parseCustomAcpAgents,
  type AcpAgentDefinition,
  type CustomAcpAgent,
} from "./agents.js";
import { acpProviderDeclaration } from "./declaration.js";
import { KNOWN_ACP_AGENTS, RESERVED_ACP_PROVIDER_IDS } from "./known-agents.js";
import { REGISTRY_ICON_AGENT_IDS } from "./registry-icons.js";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";

const reserved = RESERVED_ACP_PROVIDER_IDS;

describe("parseCustomAcpAgents", () => {
  it("keeps a well-formed agent and defaults what it left out", () => {
    const parsed = parseCustomAcpAgents({
      entries: [{ id: "amp", displayName: "Amp", command: "amp" }],
      reservedProviderIds: reserved,
    });

    expect(parsed.problems).toEqual([]);
    expect(parsed.agents).toEqual([
      {
        id: "amp",
        displayName: "Amp",
        command: "amp",
        args: [],
        env: {},
        supportsManualCompaction: false,
        supportsNativeUserQuestion: false,
      },
    ]);
  });

  it("reports a malformed entry, a shadowed built-in, and a duplicate", () => {
    const parsed = parseCustomAcpAgents({
      entries: [
        { id: "Bad Slug", displayName: "x", command: "x" },
        { id: "grok", displayName: "Mine", command: "mine" },
        { id: "amp", displayName: "Amp", command: "amp" },
        { id: "amp", displayName: "Amp again", command: "amp" },
      ],
      reservedProviderIds: new Set(["acp-grok"]),
    });

    expect(parsed.agents.map((agent) => agent.id)).toEqual(["amp"]);
    expect(parsed.problems).toHaveLength(3);
    expect(parsed.problems[1]).toContain(
      'resolves to built-in provider "acp-grok"',
    );
    expect(parsed.problems[2]).toContain("configured more than once");
  });

  it("rejects the legacy logo field the setting never had", () => {
    const parsed = parseCustomAcpAgents({
      entries: [
        {
          id: "amp",
          displayName: "Amp",
          command: "amp",
          logo: "/home/user/amp.svg",
        },
      ],
      reservedProviderIds: reserved,
    });

    expect(parsed.agents).toEqual([]);
    expect(parsed.problems[0]).toContain("is not a valid agent");
  });

  it("only accepts entries whose launch spec the bridge will parse", () => {
    const parsed = parseCustomAcpAgents({
      entries: [
        {
          id: "amp",
          displayName: "Amp",
          command: "amp",
          args: ["acp"],
          env: { AMP_TOKEN: "x" },
          modelCli: { listArgs: ["--models"], primaryModels: ["amp-1"] },
          reasoningCli: {
            flag: "--effort",
            supportedLevels: ["low", "high"],
            levelValues: { low: "cheap", high: "deep" },
            defaultLevel: "high",
          },
          nativeReasoning: {
            configId: "effort",
            supportedLevels: ["medium"],
            levelValues: { medium: "balanced" },
          },
          nativeSkillRoots: { user: [".amp/skills"], project: [".amp"] },
          permissionCli: { full: ["--dangerous"] },
        },
      ],
      reservedProviderIds: reserved,
    });

    expect(parsed.problems).toEqual([]);
    const [agent] = parsed.agents;
    if (agent === undefined) throw new Error("expected the agent to parse");
    const launch = customAcpAgentDefinition(agent).launch;
    expect(experimental_acpLaunchSpecSchema.safeParse(launch).success).toBe(
      true,
    );
    expect(launch.nativeSkillRoots).toEqual({
      user: [".amp/skills"],
      project: [".amp"],
    });
  });

  it.each([
    ["an absolute skill root", { nativeSkillRoots: { user: ["/etc/skills"] } }],
    [
      "an empty level id",
      { reasoningCli: { flag: "-e", supportedLevels: [""] } },
    ],
    [
      "a default level it does not support",
      {
        reasoningCli: {
          flag: "-e",
          supportedLevels: ["low"],
          defaultLevel: "high",
        },
      },
    ],
    ["an unknown skill-root shape", { nativeSkillRoots: { argFlag: "-s" } }],
  ])("rejects %s", (_label, extra) => {
    const parsed = parseCustomAcpAgents({
      entries: [{ id: "amp", displayName: "Amp", command: "amp", ...extra }],
      reservedProviderIds: reserved,
    });

    expect(parsed.agents).toEqual([]);
    expect(parsed.problems).toHaveLength(1);
  });
});

describe("custom agent icons", () => {
  it("ships and declares an icon file for every registry agent it names", () => {
    const manifest = z
      .object({
        bb: z.object({
          branding: z.object({
            experimental_icons: z.record(z.string(), z.string()),
          }),
        }),
      })
      .parse(
        JSON.parse(
          readFileSync(new URL("../package.json", import.meta.url), "utf8"),
        ),
      );
    const declared = manifest.bb.branding.experimental_icons;
    for (const agentId of REGISTRY_ICON_AGENT_IDS) {
      const path = declared[`registry-${agentId}`];
      expect(path).toBe(`./icons/registry-${agentId}.svg`);
      expect(
        existsSync(
          new URL(`../icons/registry-${agentId}.svg`, import.meta.url),
        ),
      ).toBe(true);
    }
    expect(
      Object.keys(declared).filter((name) => name.startsWith("registry-")),
    ).toHaveLength(REGISTRY_ICON_AGENT_IDS.length);
  });
});

describe("customAcpAgentDefinition", () => {
  it("carries the launch spec and drops a model CLI with nothing to list", () => {
    const [agent] = parseCustomAcpAgents({
      entries: [
        {
          id: "amp",
          displayName: "Amp",
          command: "amp",
          args: ["acp"],
          env: { AMP_TOKEN: "x" },
          cwd: "/srv/amp",
          modelCli: { listArgs: [], primaryModels: [] },
          supportsManualCompaction: true,
        },
      ],
      reservedProviderIds: reserved,
    }).agents;
    if (agent === undefined) throw new Error("expected the agent to parse");
    const definition = customAcpAgentDefinition(agent);

    expect(definition.id).toBe(formatCustomAcpProviderId("amp"));
    expect(definition.launch).toEqual({
      displayName: "Amp",
      command: "amp",
      args: ["acp"],
      env: { AMP_TOKEN: "x" },
      cwd: "/srv/amp",
    });
    expect(definition.supportsManualCompaction).toBe(true);
    expect(acpProviderDeclaration(definition).capabilities.fork).toBe("none");
  });

  it("gives a registry agent launched with npx its dialect from the registry id", () => {
    const definitionOf = (entry: Record<string, unknown>) => {
      const [agent] = parseCustomAcpAgents({
        entries: [entry],
        reservedProviderIds: reserved,
      }).agents;
      if (agent === undefined) throw new Error("expected the agent to parse");
      return customAcpAgentDefinition(agent);
    };

    expect(
      definitionOf({
        id: "grok-build",
        displayName: "Grok Build",
        command: "npx",
        args: ["-y", "@xai-official/grok@1.0.107", "agent", "stdio"],
      }).dialect,
    ).toBe("grok");
    expect(
      definitionOf({
        id: "grok-build",
        displayName: "Grok Build",
        command: "npx",
        dialect: "acp",
      }).dialect,
    ).toBe("acp");
    expect(
      definitionOf({ id: "amp", displayName: "Amp", command: "amp" }).dialect,
    ).toBeUndefined();
  });
});

describe("custom agents that report usage", () => {
  const parse = (entry: Record<string, unknown>) => {
    const [agent] = parseCustomAcpAgents({
      entries: [entry],
      reservedProviderIds: reserved,
    }).agents;
    if (agent === undefined) throw new Error("expected the agent to parse");
    return agent;
  };

  it("reads an opencode agent's models and modes per workspace and any other agent's once per machine", () => {
    const scopeOf = (agent: AcpAgentDefinition) =>
      acpProviderDeclaration(agent).models?.scope;
    const custom = (dialect: string | undefined) =>
      customAcpAgentDefinition(
        parse({
          id: "routed",
          displayName: "Routed",
          command: "routed",
          args: ["acp"],
          ...(dialect === undefined ? {} : { dialect }),
        }),
      );

    expect(
      KNOWN_ACP_AGENTS.filter((agent) => scopeOf(agent) === "workspace").map(
        (agent) => agent.id,
      ),
    ).toEqual(["acp-opencode"]);
    expect(scopeOf(custom("opencode"))).toBe("workspace");
    expect(scopeOf(custom("grok"))).toBe("host");
    expect(scopeOf(custom(undefined))).toBe("host");
  });

  it("preserves shipped icon and iconTint when customAgents overrides a known agent without custom icon", () => {
    const shippedDsh = KNOWN_ACP_AGENTS.find((agent) => agent.id === "acp-dsh");
    const shippedFx = KNOWN_ACP_AGENTS.find((agent) => agent.id === "acp-fx");
    expect(shippedDsh).toBeDefined();
    expect(shippedFx).toBeDefined();

    const overriddenDsh = customAcpAgentDefinition(
      parse({
        id: "dsh",
        displayName: "DSH Custom",
        command: "dsh",
        args: ["--profile", "acp"],
      }),
      shippedDsh,
    );
    expect(overriddenDsh.icon).toBe("provider-acp/dsh");
    expect(overriddenDsh.iconTint).toEqual(shippedDsh!.iconTint);

    const overriddenFx = customAcpAgentDefinition(
      parse({
        id: "fx",
        displayName: "FX Custom",
        command: "fx",
        args: ["acp"],
      }),
      shippedFx,
    );
    expect(overriddenFx.icon).toBe("provider-acp/fx");

    const customIconOverride = customAcpAgentDefinition(
      parse({
        id: "dsh",
        displayName: "DSH Custom",
        command: "dsh",
        args: ["--profile", "acp"],
        icon: "Sparkles",
      }),
      shippedDsh,
    );
    expect(customIconOverride.icon).toBe("Sparkles");
    expect(customIconOverride.iconTint).toBeUndefined();
  });
});

describe("acpProviderDeclaration", () => {
  it("declares each known agent's own fork support and dialect", () => {
    const byId = new Map(
      KNOWN_ACP_AGENTS.map((agent) => [
        agent.id,
        acpProviderDeclaration(agent),
      ]),
    );

    expect(byId.get("acp-grok")?.capabilities.fork).toBe("none");
    expect(byId.get("acp-opencode")?.capabilities.fork).toBe("tip");
    expect(byId.get("acp-grok")?.experimental_bridgeOptions).toMatchObject({
      acpDialect: "grok",
      acpLaunchSpec: {
        command: "grok",
        args: ["agent", "stdio"],
        permissionCli: {
          full: ["--always-approve"],
          insertAfterArgs: 1,
        },
      },
    });
    expect(
      byId.get("acp-grok")?.experimental_bridgeOptions?.["acpLaunchSpec"],
    ).not.toHaveProperty("modelCli");
    expect(
      byId.get("acp-grok")?.experimental_bridgeOptions?.["acpLaunchSpec"],
    ).not.toHaveProperty("reasoningCli");
    expect(byId.get("acp-opencode")?.experimental_bridgeOptions).toMatchObject({
      acpDialect: "opencode",
    });
    expect(byId.get("acp-opencode")?.maintenance).toEqual({
      health: true,
      usage: true,
      installation: false,
    });
    expect(
      byId.get("acp-opencode")?.capabilities.supportsManualCompaction,
    ).toBe(true);
    expect(byId.get("acp-cursor")?.maintenance).toEqual({
      health: true,
      usage: false,
      installation: false,
    });
    expect(byId.get("acp-dsh")?.icon).toBe("provider-acp/dsh");
    expect(byId.get("acp-fx")?.capabilities.supportsManualCompaction).toBe(
      false,
    );
  });

  it("defaults codebuddy-code and workbuddy custom agents to the workbuddy dialect", () => {
    const workbuddy = customAcpAgentDefinition({
      id: "workbuddy",
      displayName: "WorkBuddy",
      command: "node",
      args: ["codebuddy-lite-wb.mjs", "--serve", "--acp"],
      env: {},
      supportsManualCompaction: false,
      supportsNativeUserQuestion: false,
    });
    const registryCodebuddy = customAcpAgentDefinition({
      id: "codebuddy-code",
      displayName: "CodeBuddy Code",
      command: "npx",
      args: ["-y", "@tencent-ai/codebuddy-code", "--acp"],
      env: {},
      supportsManualCompaction: false,
      supportsNativeUserQuestion: false,
    });

    expect(workbuddy.dialect).toBe("workbuddy");
    expect(registryCodebuddy.dialect).toBe("workbuddy");
    expect(
      acpProviderDeclaration(workbuddy).experimental_resolvesNativeRoots,
    ).toBe(true);
    expect(
      acpProviderDeclaration(registryCodebuddy)
        .experimental_resolvesNativeRoots,
    ).toBe(true);
    expect(workbuddy.launch.nativeSkillRoots).toEqual({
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
    });
  });

  it("enables manual compaction and native user questions by default for codebuddy custom agents while honoring explicit false", () => {
    const parsed = parseCustomAcpAgents({
      entries: [
        {
          id: "workbuddy",
          displayName: "WorkBuddy",
          command: "node",
          args: ["codebuddy-lite-wb.mjs", "--serve", "--acp"],
        },
        {
          id: "workbuddy-opt-out",
          displayName: "WorkBuddy Opt Out",
          command: "node",
          dialect: "workbuddy",
          supportsManualCompaction: false,
          supportsNativeUserQuestion: false,
        },
      ],
      reservedProviderIds: reserved,
    });

    expect(parsed.problems).toEqual([]);
    const [workbuddy, optOut] = parsed.agents;
    expect(workbuddy?.supportsManualCompaction).toBe(true);
    expect(workbuddy?.supportsNativeUserQuestion).toBe(true);
    expect(optOut?.supportsManualCompaction).toBe(false);
    expect(optOut?.supportsNativeUserQuestion).toBe(false);
    if (workbuddy === undefined || optOut === undefined) {
      throw new Error("expected both agents to parse");
    }
    expect(
      acpProviderDeclaration(customAcpAgentDefinition(workbuddy)).capabilities
        .supportsManualCompaction,
    ).toBe(true);
    expect(
      acpProviderDeclaration(customAcpAgentDefinition(workbuddy)).capabilities
        .supportsNativeUserQuestion,
    ).toBe(true);
    expect(
      acpProviderDeclaration(customAcpAgentDefinition(optOut)).capabilities
        .supportsManualCompaction,
    ).toBe(false);
    expect(
      acpProviderDeclaration(customAcpAgentDefinition(optOut)).capabilities
        .supportsNativeUserQuestion,
    ).toBe(false);
  });

  it("defaults codebuddy custom agents to checkpoint fork while honoring explicit fork caps and dialect overrides", () => {
    const parsed = parseCustomAcpAgents({
      entries: [
        {
          id: "workbuddy",
          displayName: "WorkBuddy",
          command: "node",
          args: ["codebuddy-lite-wb.mjs", "--serve", "--acp"],
        },
        {
          id: "codebuddy-code",
          displayName: "CodeBuddy Code",
          command: "npx",
          args: ["-y", "@tencent-ai/codebuddy-code", "--acp"],
        },
        {
          id: "codebuddy-tip-only",
          displayName: "CodeBuddy Tip",
          command: "node",
          dialect: "workbuddy",
          fork: "tip",
        },
        {
          id: "codebuddy-no-fork",
          displayName: "CodeBuddy No Fork",
          command: "node",
          dialect: "workbuddy",
          fork: "none",
        },
        {
          id: "workbuddy-generic",
          displayName: "WorkBuddy Generic",
          command: "node",
          dialect: "acp",
        },
      ],
      reservedProviderIds: reserved,
    });

    expect(parsed.problems).toEqual([]);
    const defs = Object.fromEntries(
      parsed.agents.map((agent) => [agent.id, customAcpAgentDefinition(agent)]),
    );
    expect(defs["workbuddy"]?.fork).toBe("checkpoint");
    expect(acpProviderDeclaration(defs["workbuddy"]!).capabilities.fork).toBe(
      "checkpoint",
    );
    expect(defs["codebuddy-code"]?.fork).toBe("checkpoint");
    expect(defs["codebuddy-tip-only"]?.fork).toBe("tip");
    expect(defs["codebuddy-no-fork"]?.fork).toBe("none");
    expect(defs["workbuddy-generic"]?.fork).toBeUndefined();
    expect(
      acpProviderDeclaration(defs["workbuddy-generic"]!).capabilities.fork,
    ).toBe("none");
  });
});
