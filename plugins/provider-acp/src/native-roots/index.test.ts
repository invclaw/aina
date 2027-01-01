import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acpProviderDeclaration } from "../declaration.js";
import { KNOWN_ACP_AGENTS } from "../known-agents.js";
import { resolveAcpNativeRoots } from "./index.js";

let tempRoot: string;

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), "bb-acp-native-roots-index-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(tempRoot, { recursive: true, force: true });
});

describe("resolveAcpNativeRoots", () => {
  it.each(["workspace", "workspace/nested"])(
    "exposes OpenCode project commands before a session exists in %s",
    async (workspace) => {
      const cwd = path.join(tempRoot, workspace);
      const answer = await resolveAcpNativeRoots({
        agentId: "acp-opencode",
        cwd,
        homeDir: path.join(tempRoot, "home"),
        env: {},
      });

      expect(answer.commands).toEqual([
        {
          path: path.join(cwd, ".opencode", "commands"),
          origin: "project",
          shape: "commands",
          ancestors: true,
        },
      ]);
    },
  );

  it("omits OpenCode project command roots without a workspace", async () => {
    const answer = await resolveAcpNativeRoots({
      agentId: "acp-opencode",
      cwd: null,
      homeDir: path.join(tempRoot, "home"),
      env: {},
    });

    expect(answer.commands).toEqual([]);
  });

  it("answers for the agent asked and nothing for the rest", async () => {
    const homeDir = path.join(tempRoot, "home");
    const args = { cwd: null, homeDir, env: { OPENCODE_CONFIG_DIR: "oc" } };

    const opencode = await resolveAcpNativeRoots({
      ...args,
      agentId: "acp-opencode",
    });
    expect(opencode.skills?.map((root) => root.path)).toEqual([
      path.join(homeDir, ".config", "opencode", "skills"),
      path.join(homeDir, "oc", "skills"),
    ]);
    expect(
      await resolveAcpNativeRoots({ ...args, agentId: "acp-amp" }),
    ).toEqual({});
  });

  it("drops only the root the contract refuses, with one warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const homeDir = path.join(tempRoot, "home");
    const pluginRoot = path.join(homeDir, ".grok", "plugins", "bad name");
    await mkdir(path.join(pluginRoot, "skills"), { recursive: true });
    await mkdir(path.join(homeDir, ".grok"), { recursive: true });
    await writeFile(
      path.join(homeDir, ".grok", "config.toml"),
      '[plugins]\nenabled = ["bad name"]\n',
      "utf8",
    );

    const answer = await resolveAcpNativeRoots({
      agentId: "acp-grok",
      cwd: null,
      homeDir,
      env: {},
    });
    expect(answer.skills?.map((root) => root.path)).toEqual([
      path.join(homeDir, ".grok", "skills"),
      path.join(homeDir, ".claude", "skills"),
      path.join(homeDir, ".cursor", "skills"),
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(
      `dropped the skills root "${path.join(pluginRoot, "skills")}"`,
    );
  });

  it("resolves WorkBuddy and CodeBuddy custom config dir and plugin skill roots", async () => {
    const homeDir = path.join(tempRoot, "home");
    const customConfigDir = path.join(tempRoot, "custom-workbuddy");
    const workspaceDir = path.join(tempRoot, "workspace");
    const userPluginRoot = path.join(customConfigDir, "plugins", "team-helper");
    const disabledPluginRoot = path.join(
      customConfigDir,
      "plugins",
      "disabled-helper",
    );
    const projectPluginRoot = path.join(
      workspaceDir,
      ".workbuddy",
      "plugins",
      "repo-helper",
    );

    await Promise.all([
      mkdir(path.join(workspaceDir, ".git"), { recursive: true }),
      mkdir(path.join(userPluginRoot, ".workbuddy-plugin"), {
        recursive: true,
      }),
      mkdir(path.join(userPluginRoot, "skills"), { recursive: true }),
      mkdir(path.join(disabledPluginRoot, ".workbuddy-plugin"), {
        recursive: true,
      }),
      mkdir(path.join(disabledPluginRoot, "skills"), { recursive: true }),
      mkdir(path.join(projectPluginRoot, ".codebuddy-plugin"), {
        recursive: true,
      }),
      mkdir(path.join(projectPluginRoot, "skills"), { recursive: true }),
    ]);

    await Promise.all([
      writeFile(
        path.join(userPluginRoot, ".workbuddy-plugin", "plugin.json"),
        JSON.stringify({ name: "team-helper" }),
        "utf8",
      ),
      writeFile(
        path.join(disabledPluginRoot, ".workbuddy-plugin", "plugin.json"),
        JSON.stringify({ name: "disabled-helper", disabled: true }),
        "utf8",
      ),
      writeFile(
        path.join(projectPluginRoot, ".codebuddy-plugin", "plugin.json"),
        JSON.stringify({ name: "repo-helper" }),
        "utf8",
      ),
    ]);

    const answer = await resolveAcpNativeRoots({
      agentId: "acp-workbuddy",
      cwd: workspaceDir,
      homeDir,
      env: {
        WORKBUDDY_CONFIG_DIR: customConfigDir,
        CODEBUDDY_CONFIG_DIR: customConfigDir,
      },
    });

    expect(answer.skills).toEqual([
      {
        path: path.join(customConfigDir, "skills"),
        origin: "user",
        recursive: true,
        shape: "skills",
      },
      {
        path: path.join(customConfigDir, "skills-marketplace", "skills"),
        origin: "user",
        recursive: true,
        shape: "skills",
      },
      {
        path: path.join(projectPluginRoot, "skills"),
        origin: "project",
        recursive: false,
        shape: "skills",
      },
      {
        path: path.join(userPluginRoot, "skills"),
        origin: "user",
        recursive: false,
        shape: "skills",
      },
    ]);
  });
});

describe("known agent declarations", () => {
  it("declares the native-roots resolver flag for agents with dynamic roots", () => {
    expect(
      KNOWN_ACP_AGENTS.filter(
        (agent) =>
          acpProviderDeclaration(agent).experimental_resolvesNativeRoots ===
          true,
      ).map((agent) => agent.id),
    ).toEqual(
      KNOWN_ACP_AGENTS.filter(
        (agent) => agent.id !== "acp-dsh" && agent.id !== "acp-codebuddy-code",
      ).map((agent) => agent.id),
    );
  });
});
