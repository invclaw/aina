import { enhancedBin } from "./src/enhanced.js";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createFakePluginHost,
  makeHostResponse,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { z } from "zod";
import { KNOWN_ACP_AGENTS } from "./src/known-agents.js";
import acpProvidersPlugin from "./server.js";

vi.mock("./src/enhanced.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./src/enhanced.js")>()),
  enhancedBin: vi.fn(() => null),
}));

const PLUGIN_ID = "provider-acp";

const DECLARED_ICON_NAMES = Object.keys(
  z
    .object({
      bb: z.object({
        branding: z.object({
          experimental_icons: z.record(z.string(), z.string()),
        }),
      }),
    })
    .parse(
      JSON.parse(
        readFileSync(new URL("./package.json", import.meta.url), "utf8"),
      ),
    ).bb.branding.experimental_icons,
);

function customAgents(...agents: unknown[]): string {
  return JSON.stringify(agents);
}

function forkOf(
  host: ReturnType<typeof createFakePluginHost>,
  providerId: string,
): string | undefined {
  return host.harness.registrations.providerRegistrations.find(
    (declaration) => declaration.id === providerId,
  )?.capabilities.fork;
}

function registeredIds(
  host: ReturnType<typeof createFakePluginHost>,
): string[] {
  return host.harness.registrations.providerRegistrations.map(
    (declaration) => declaration.id,
  );
}

async function loadPlugin(options: {
  customAgents?: string;
  probe?: (command: string) => unknown;
}) {
  const host = createFakePluginHost({
    pluginId: PLUGIN_ID,
    experimental_declaredIconNames: DECLARED_ICON_NAMES,
    ...(options.customAgents === undefined
      ? {}
      : { settings: { customAgents: options.customAgents } }),
    ...(options.probe === undefined
      ? {}
      : {
          experimental_callHostRpc: (call: { input: unknown }) =>
            options.probe?.(
              (call.input as { command: string }).command,
            ) as never,
        }),
  });
  host.harness.sdk.stub("plugins.list", async () => ({ plugins: [] }));
  host.harness.sdk.stub("environments.get", () =>
    Promise.resolve({ hostId: "host_1" }),
  );
  await acpProvidersPlugin(host.bb);
  return host;
}

describe("the ACP plugin's registrations", () => {
  it("saves only the first valid launch per ID and keeps the pre-migration settings", async () => {
    const active = {
      id: "custom",
      displayName: "Custom",
      command: "active",
      args: ["--user"],
    };
    const registry = {
      id: "registry",
      displayName: "Registry",
      command: "official",
      env: { FLAG: "on" },
    };
    const original = customAgents(
      active,
      { id: "registry", command: "invalid" },
      { id: "custom", displayName: "Old", command: "old" },
      registry,
    );
    const host = await loadPlugin({ customAgents: original });
    expect(
      host.harness.registrations.providerRegistrations
        .filter((entry) => ["acp-custom", "acp-registry"].includes(entry.id))
        .map((entry) => entry.displayName)
        .sort(),
    ).toEqual(["Custom", "Registry"]);
    expect(await host.bb.storage.kv.get("migration:overlappingAgents:v1")).toBe(
      original,
    );
    await host.harness.reload(async (bb) => {
      const settings = bb.settings.define({
        customAgents: { type: "string", label: "Agents", default: "" },
      });
      const saved = (await settings.get()).customAgents;
      expect(JSON.parse(saved)).toEqual([active, registry]);
      await host.harness.setSettings({ customAgents: saved });
    });
  });

  it("registers every shipped agent, and a configured one beside them", async () => {
    const host = await loadPlugin({
      customAgents: customAgents({
        id: "amp",
        displayName: "Amp",
        command: "amp",
      }),
    });

    expect(registeredIds(host)).toContain("acp-grok");
    expect(registeredIds(host)).toContain("acp-amp");
  });

  it("removes a configured agent the setting no longer lists", async () => {
    const host = await loadPlugin({
      customAgents: customAgents({
        id: "amp",
        displayName: "Amp",
        command: "amp",
      }),
    });
    expect(registeredIds(host)).toContain("acp-amp");

    await host.harness.setSettings({ customAgents: "[]" });

    await vi.waitFor(() =>
      expect(registeredIds(host)).not.toContain("acp-amp"),
    );
    expect(registeredIds(host)).toContain("acp-grok");
  });

  it("keeps the rest of the list when one entry is malformed", async () => {
    const host = await loadPlugin({
      customAgents: customAgents(
        { id: "Bad Slug", displayName: "x", command: "x" },
        { id: "amp", displayName: "Amp", command: "amp" },
      ),
    });

    expect(registeredIds(host)).toContain("acp-amp");
    expect(
      host.harness.logEntries.some((entry) =>
        entry.message.includes("is not a valid agent"),
      ),
    ).toBe(true);
  });
});

describe("the ACP plugin's registration bookkeeping", () => {
  it("does not transiently register shared agents while checking ownership", async () => {
    const host = createFakePluginHost({
      pluginId: PLUGIN_ID,
      experimental_declaredIconNames: DECLARED_ICON_NAMES,
    });
    host.harness.sdk.stub("plugins.list", async () => ({ plugins: [] }));
    const loading = acpProvidersPlugin(host.bb);
    expect(registeredIds(host)).toEqual([]);
    await loading;
    expect(registeredIds(host)).toContain("acp-grok");
  });

  it("restores the shipped agent when its override is removed", async () => {
    const host = await loadPlugin({
      customAgents: customAgents({
        id: "opencode",
        displayName: "My opencode",
        command: "/opt/opencode",
      }),
    });
    const override = host.harness.registrations.providerRegistrations.find(
      (declaration) => declaration.id === "acp-opencode",
    );
    expect(override?.displayName).toBe("My opencode");
    expect(override?.experimental_nativeSkillRoots?.project).toHaveLength(3);
    expect(override?.experimental_resolvesNativeRoots).toBe(true);

    await host.harness.setSettings({ customAgents: "[]" });

    await vi.waitFor(() => {
      const opencode = host.harness.registrations.providerRegistrations.filter(
        (declaration) => declaration.id === "acp-opencode",
      );
      expect(opencode).toHaveLength(1);
      expect(opencode[0]?.displayName).toBe("opencode");
    });
  });

  it("keeps an untouched agent's registration identical across a save", async () => {
    const host = await loadPlugin({ customAgents: "[]" });
    const idsBefore = registeredIds(host);
    const before = host.harness.registrations.providerRegistrations.find(
      (declaration) => declaration.id === "acp-grok",
    );

    await host.harness.setSettings({
      customAgents: customAgents({
        id: "amp",
        displayName: "Amp",
        command: "amp",
      }),
    });
    await vi.waitFor(() =>
      expect(registeredIds(host)).toEqual([...idsBefore, "acp-amp"]),
    );

    expect(
      host.harness.registrations.providerRegistrations.find(
        (declaration) => declaration.id === "acp-grok",
      ),
    ).toBe(before);
  });

  it("serializes overlapping settings changes into one consistent state", async () => {
    const host = await loadPlugin({ customAgents: "[]" });
    const grokBefore = host.harness.registrations.providerRegistrations.find(
      (declaration) => declaration.id === "acp-grok",
    );

    await Promise.all([
      host.harness.setSettings({
        customAgents: customAgents({
          id: "amp",
          displayName: "Amp",
          command: "amp",
        }),
      }),
      host.harness.setSettings({
        customAgents: customAgents({
          id: "amp",
          displayName: "Amp",
          command: "amp",
        }),
      }),
    ]);

    await vi.waitFor(() => expect(registeredIds(host)).toContain("acp-amp"));
    expect(registeredIds(host).filter((id) => id === "acp-amp")).toHaveLength(
      1,
    );
    expect(
      host.harness.registrations.providerRegistrations.find(
        (declaration) => declaration.id === "acp-grok",
      ),
    ).toBe(grokBefore);
  });
});

function activeThread(
  providerId: string,
  environmentId: string | null = "env_1",
) {
  return {
    thread: makeThreadResponse({
      id: `thr_${providerId}`,
      providerId,
      environmentId,
      status: "active",
    }),
  };
}

describe("the ACP plugin's capability probe", () => {
  it("probes nothing until a thread of a probeable agent runs", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: false, reason: "not installed" }),
    });

    await host.harness.emitThreadEvent("thread.active", activeThread("codex"));
    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-grok"),
    );

    expect(host.harness.registrations.services).toEqual([]);
    expect(host.harness.experimental_hostRpcCalls).toEqual([]);
    expect(host.harness.sdk.callsTo("environments.get")).toEqual([]);
  });

  it("probes the running agent on its thread's host", async () => {
    const probed: string[] = [];
    const host = await loadPlugin({
      probe: (command) => {
        probed.push(command);
        return { reachable: true, fork: true };
      },
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );

    await vi.waitFor(() => expect(probed).toEqual(["opencode"]));
    expect(host.harness.experimental_hostRpcCalls[0]).toMatchObject({
      hostId: "host_1",
    });
    expect(forkOf(host, "acp-opencode")).toBe("tip");
  });

  it("narrows a declared fork the agent does not advertise", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: true, fork: false }),
    });
    expect(forkOf(host, "acp-opencode")).toBe("tip");

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );

    await vi.waitFor(() => expect(forkOf(host, "acp-opencode")).toBe("none"));
    expect(forkOf(host, "acp-omp")).toBe("tip");
  });

  it("probes an agent once per host however often its threads run", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: false, reason: "not installed" }),
    });

    for (let turn = 0; turn < 3; turn += 1) {
      await host.harness.emitThreadEvent(
        "thread.active",
        activeThread("acp-opencode"),
      );
    }

    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls).toHaveLength(1),
    );
    await host.harness.experimental_emitHostWorkerExit("host_1");
    expect(host.harness.experimental_hostRpcCalls).toHaveLength(1);
  });

  it("probes an agent again on a host that replaced a deleted one", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: false, reason: "not installed" }),
    });
    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls).toHaveLength(1),
    );

    await host.harness.emitThreadEvent("experimental_host.deleted", {
      host: makeHostResponse({ id: "host_1", status: "disconnected" }),
    });
    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );

    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls).toHaveLength(2),
    );
  });

  it("probes the configured launch again after its command changes", async () => {
    const host = await loadPlugin({
      customAgents: customAgents({
        id: "opencode",
        displayName: "My opencode",
        command: "/opt/opencode",
      }),
      probe: () => ({ reachable: true, fork: true, checkpointFork: true }),
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );

    await vi.waitFor(() =>
      expect(forkOf(host, "acp-opencode")).toBe("checkpoint"),
    );
    await host.harness.setSettings({
      customAgents: customAgents({
        id: "opencode",
        displayName: "New",
        command: "new",
        fork: "tip",
      }),
    });
    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls).toHaveLength(2),
    );
    expect(forkOf(host, "acp-opencode")).toBe("tip");
  });

  it("skips a thread without an environment", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: true, fork: false }),
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode", null),
    );

    expect(host.harness.experimental_hostRpcCalls).toEqual([]);
  });

  it("ignores a probe answer the probe schema rejects", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: true }),
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls.length).toBeGreaterThan(0),
    );

    expect(forkOf(host, "acp-opencode")).toBe("tip");
  });

  it("leaves the declaration alone when the agent is unreachable", async () => {
    const host = await loadPlugin({
      probe: () => ({ reachable: false, reason: "not installed" }),
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() =>
      expect(host.harness.experimental_hostRpcCalls.length).toBeGreaterThan(0),
    );

    expect(forkOf(host, "acp-opencode")).toBe("tip");
  });

  it("retries probing after a transient host RPC failure", async () => {
    let attempts = 0;
    const host = await loadPlugin({
      probe: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("host temporarily unreachable");
        }
        return { reachable: true, fork: false };
      },
    });

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() => expect(attempts).toBe(1));
    expect(forkOf(host, "acp-opencode")).toBe("tip");

    await host.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-opencode"),
    );
    await vi.waitFor(() => expect(forkOf(host, "acp-opencode")).toBe("none"));
    expect(attempts).toBe(2);
  });

  it("passes dialectId when probing WorkBuddy and keeps or downgrades checkpoint fork based on the probe result", async () => {
    const supported = await loadPlugin({
      customAgents: customAgents({
        id: "workbuddy",
        displayName: "WorkBuddy",
        command: "node",
        args: ["codebuddy-lite-wb.mjs", "--serve", "--acp"],
      }),
      probe: () => ({ reachable: true, fork: true, checkpointFork: true }),
    });
    expect(forkOf(supported, "acp-workbuddy")).toBe("checkpoint");

    await supported.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-workbuddy"),
    );
    await vi.waitFor(() =>
      expect(supported.harness.experimental_hostRpcCalls).toHaveLength(1),
    );
    expect(supported.harness.experimental_hostRpcCalls[0]).toMatchObject({
      method: "probeAgent",
      input: {
        command: "node",
        dialectId: "workbuddy",
      },
    });
    expect(forkOf(supported, "acp-workbuddy")).toBe("checkpoint");

    const unsupported = await loadPlugin({
      customAgents: customAgents({
        id: "workbuddy",
        displayName: "WorkBuddy",
        command: "node",
        args: ["old-codebuddy.mjs", "--acp"],
      }),
      probe: () => ({ reachable: true, fork: false, checkpointFork: false }),
    });
    expect(forkOf(unsupported, "acp-workbuddy")).toBe("checkpoint");

    await unsupported.harness.emitThreadEvent(
      "thread.active",
      activeThread("acp-workbuddy"),
    );
    await vi.waitFor(() =>
      expect(forkOf(unsupported, "acp-workbuddy")).toBe("none"),
    );
  });
});

describe("known agent logos", () => {
  it("declares every agent logo in the manifest", () => {
    for (const agent of KNOWN_ACP_AGENTS) {
      expect(agent.icon, agent.id).toBeDefined();
      expect(agent.icon, agent.id).toMatch(
        new RegExp(`^${PLUGIN_ID}/[a-z0-9][a-z0-9-]*$`, "u"),
      );
      expect(DECLARED_ICON_NAMES, `${agent.id} icon ${agent.icon}`).toContain(
        agent.icon!.slice(PLUGIN_ID.length + 1),
      );
    }
    const grokSvg = readFileSync(
      new URL("./icons/grok-build.svg", import.meta.url),
      "utf8",
    );
    const cursorSvg = readFileSync(
      new URL("./icons/registry-cursor.svg", import.meta.url),
      "utf8",
    );
    expect(grokSvg).not.toBe(cursorSvg);
    expect(grokSvg).toContain("Grok Build");
  });
});

describe("the ACP registry", () => {
  const REGISTRY_DOCUMENT = {
    version: "1.0.0",
    agents: [
      {
        id: "claude-acp",
        name: "Claude Agent",
        version: "0.88.0",
        description: "ACP wrapper for Anthropic's Claude",
        distribution: {
          npx: { package: "@agentclientprotocol/claude-agent-acp@0.88.0" },
        },
      },
      {
        id: "grok",
        name: "Grok Build",
        version: "1.0.0",
        distribution: { npx: { package: "grok-acp@1.0.0" } },
      },
      {
        id: "native-only",
        name: "Native Only",
        version: "2.0.0",
        distribution: {
          binary: { "linux-x86_64": { archive: "https://x.test/a", cmd: "a" } },
        },
      },
    ],
  };

  function stubRegistry(respond: () => Response | Promise<Response>) {
    const fetchMock = vi.fn(respond);
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  function statuses(view: unknown): Record<string, string> {
    return Object.fromEntries(
      (view as { agents: { id: string; status: string }[] }).agents.map(
        (agent) => [agent.id, agent.status],
      ),
    );
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("updates, removes and adds Registry agents after overlapping settings migrate", async () => {
    stubRegistry(() => Response.json(REGISTRY_DOCUMENT));
    const host = await loadPlugin({
      customAgents: customAgents(
        { id: "custom", displayName: "Active", command: "active" },
        { id: "claude-acp", command: "invalid" },
        { id: "custom", displayName: "Old", command: "old" },
        {
          id: "claude-acp",
          displayName: "Work",
          command: "npx",
          args: ["-y", "@agentclientprotocol/claude-agent-acp@0.80.0"],
        },
        { id: "claude-acp", displayName: "Shadowed", command: "other" },
      ),
    });
    const id = "claude-acp";
    const before = await host.harness.callRpc("listRegistry", {
      refresh: false,
    });
    expect(statuses(before)[id]).toBe("update-available");
    const updated = await host.harness.callRpc("addRegistryAgent", { id });
    expect(statuses(updated)[id]).toBe("added");
    await vi.waitFor(() =>
      expect(
        host.harness.registrations.providerRegistrations.filter(
          (agent) => agent.id === "acp-claude-acp",
        ),
      ).toMatchObject([
        {
          displayName: "Work",
          experimental_bridgeOptions: {
            acpLaunchSpec: {
              args: ["-y", "@agentclientprotocol/claude-agent-acp@0.88.0"],
            },
          },
        },
      ]),
    );
    expect(await host.harness.runCli(["remove", id])).toMatchObject({
      exitCode: 0,
    });
    await vi.waitFor(() =>
      expect(registeredIds(host)).not.toContain("acp-claude-acp"),
    );
    expect(await host.harness.runCli(["add", id])).toMatchObject({
      exitCode: 0,
    });
    expect(
      host.harness.registrations.providerRegistrations.filter(
        (agent) => agent.id === "acp-custom",
      ),
    ).toMatchObject([{ displayName: "Active" }]);
  });

  it("adds a registry agent as a provider and removes it again, through RPC and the CLI", async () => {
    const fetchMock = stubRegistry(() => Response.json(REGISTRY_DOCUMENT));
    const host = await loadPlugin({
      customAgents: customAgents({
        id: "grok",
        displayName: "Work",
        command: "work-grok",
        icon: "acp-extensions/grok",
        fork: "none",
      }),
    });

    const listed = await host.harness.callRpc("listRegistry", {
      refresh: false,
    });
    expect(statuses(listed)).toEqual({
      "claude-acp": "available",
      grok: "built-in",
      "native-only": "manual-install",
    });

    const added = await host.harness.callRpc("addRegistryAgent", {
      id: "claude-acp",
    });
    expect(statuses(added)["claude-acp"]).toBe("added");
    await vi.waitFor(() =>
      expect(registeredIds(host)).toContain("acp-claude-acp"),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const removed = await host.harness.runCli(["remove", "claude-acp"]);
    expect(removed).toMatchObject({
      exitCode: 0,
      stdout: "Removed claude-acp",
    });
    await vi.waitFor(() =>
      expect(registeredIds(host)).not.toContain("acp-claude-acp"),
    );

    const readded = await host.harness.runCli(["add", "claude-acp"]);
    expect(
      host.harness.registrations.providerRegistrations.filter(
        (agent) => agent.id === "acp-grok",
      ),
    ).toMatchObject([
      {
        displayName: "Work",
        experimental_bridgeOptions: { acpLaunchSpec: { command: "work-grok" } },
      },
    ]);
    expect(readded.stdout).toBe(
      "Added Claude Agent 0.88.0 as provider acp-claude-acp\nRuns: npx -y @agentclientprotocol/claude-agent-acp@0.88.0",
    );
    const listing = await host.harness.runCli(["registry"]);
    expect(listing.stdout.split("\n")).toEqual([
      "claude-acp  Claude Agent 0.88.0  [added]  ACP wrapper for Anthropic's Claude",
      "grok  Grok Build 1.0.0  [built in]",
      "native-only  Native Only 2.0.0  [manual install]",
    ]);
  });

  it("refuses a built-in, a binary-only and an unknown agent without touching the setting", async () => {
    stubRegistry(() => Response.json(REGISTRY_DOCUMENT));
    const host = await loadPlugin({});

    await expect(
      host.harness.callRpc("addRegistryAgent", { id: "grok" }),
    ).rejects.toThrow("already built into aina");
    await expect(
      host.harness.callRpc("addRegistryAgent", { id: "native-only" }),
    ).rejects.toThrow("only as a downloadable binary");
    await expect(
      host.harness.callRpc("addRegistryAgent", { id: "nope" }),
    ).rejects.toThrow('The ACP registry has no agent "nope"');
    const failed = await host.harness.runCli(["add", "nope"]);
    expect(failed.exitCode).not.toBe(0);
    expect(
      await host.harness.callRpc("listRegistry", { refresh: false }),
    ).toMatchObject({ agents: [{ status: "available" }, {}, {}] });
  });

  it("serves the saved copy with the reason when the registry cannot be reached, and says so when there is none", async () => {
    let online = true;
    const fetchMock = stubRegistry(() =>
      online
        ? Response.json(REGISTRY_DOCUMENT)
        : new Response("down", { status: 503 }),
    );
    const host = await loadPlugin({});
    await host.harness.callRpc("listRegistry", { refresh: false });

    online = false;
    const stale = (await host.harness.callRpc("listRegistry", {
      refresh: true,
    })) as {
      error: string | null;
      fetchedAt: number | null;
      agents: unknown[];
    };
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stale.error).toBe("The ACP registry answered 503.");
    expect(stale.fetchedAt).not.toBeNull();
    expect(stale.agents).toHaveLength(3);

    const fresh = await loadPlugin({});
    const empty = await fresh.harness.runCli(["registry"]);
    expect(empty.stdout).toBe(
      "Could not load the ACP registry: The ACP registry answered 503.",
    );
  });
});

it("keeps prepared external launches and advertised controls alongside shipped agents", async () => {
  const host = await loadPlugin({
    customAgents: customAgents({
      id: "work",
      displayName: "Work",
      command: "node",
      args: ["proxy", "--acp-compat-proxy=custom", "agent", "acp"],
      env: { PROFILE: "work" },
      modelCli: {
        listArgs: ["proxy", "--acp-compat-proxy=custom", "agent", "--models"],
        primaryModels: [],
      },
      permissionCli: { full: ["--full"], insertAfterArgs: 4 },
      steeringMode: "prompt",
      permissionModes: ["full"],
      reasoningLevels: ["high"],
      supportsServiceTier: false,
      providerUsage: true,
    }),
  });
  expect(registeredIds(host)).toEqual(
    expect.arrayContaining(["acp-work", "acp-dsh", "acp-fx"]),
  );
  expect(registeredIds(host)).not.toContain("acp-cursor");
  expect(
    host.harness.registrations.providerRegistrations.find(
      (p) => p.id === "acp-work",
    ),
  ).toMatchObject({
    capabilities: {
      permissionModes: ["full"],
      reasoningLevels: ["high"],
      supportsServiceTier: false,
    },
    maintenance: { usage: true },
    experimental_bridgeOptions: {
      acpSteeringMode: "prompt",
      acpLaunchSpec: {
        command: "node",
        env: { PROFILE: "work" },
        permissionCli: { insertAfterArgs: 4 },
        modelCli: {
          listArgs: ["proxy", "--acp-compat-proxy=custom", "agent", "--models"],
        },
      },
    },
  });
});

it("leaves shared and custom IDs to enabled acp-extensions while serving other agents", async () => {
  const host = createFakePluginHost({
    pluginId: PLUGIN_ID,
    experimental_declaredIconNames: DECLARED_ICON_NAMES,
    settings: {
      customAgents: customAgents({
        id: "work",
        displayName: "Work",
        command: "work",
      }),
    },
  });
  host.harness.sdk.stub("plugins.list", async () => ({
    plugins: [{ id: "acp-extensions", enabled: true }],
  }));
  host.harness.sdk.stub("plugins.getSettings", async () => ({
    values: {
      customAgents: customAgents({
        id: "work",
        displayName: "Work",
        command: "custom",
      }),
    },
  }));
  await acpProvidersPlugin(host.bb);
  expect(registeredIds(host).sort()).toEqual(["acp-codebuddy-code", "acp-fx"]);
});

it.each(["agy", "antigravity"])(
  "keeps saved %s migration data inert while editing another agent",
  async (id) => {
    const legacy = {
      id,
      displayName: "Old account",
      command: "agy",
      env: { PROFILE: "work" },
    };
    const host = await loadPlugin({ customAgents: customAgents(legacy) });
    expect(registeredIds(host)).not.toContain("acp-" + id);
    await host.harness.setSettings({
      customAgents: customAgents(legacy, {
        id: "work",
        displayName: "Work",
        command: "work",
      }),
    });
    await vi.waitFor(() => expect(registeredIds(host)).toContain("acp-work"));
    expect(registeredIds(host)).not.toContain("acp-" + id);
  },
);

it("keeps bundled Cursor alongside a saved AGY launch", async () => {
  vi.mocked(enhancedBin).mockReturnValueOnce("/bin");
  const host = await loadPlugin({
    customAgents: customAgents({
      id: "agy",
      displayName: "Work",
      command: "custom",
    }),
  });
  expect(registeredIds(host)).not.toContain("acp-agy");
  expect(registeredIds(host)).toContain("acp-cursor-sdk");
  expect(
    host.harness.registrations.providerRegistrations.find(
      (p) => p.id === "acp-cursor-sdk",
    )?.icon,
  ).toBe("provider-acp/registry-cursor");
});

it("omits legacy built-in Cursor while keeping Grok probe preferences", async () => {
  const host = await loadPlugin({});
  const options = (id: string) =>
    host.harness.registrations.providerRegistrations.find(
      (agent) => agent.id === id,
    )?.experimental_bridgeOptions;
  expect(registeredIds(host)).not.toContain("acp-cursor");
  expect(options("acp-grok")).toMatchObject({
    reasoningProbePriorityModelIds: ["grok-4.6", "grok-4.5"],
  });
});

it("registers the legacy Cursor ID with explicitly configured skill directories", async () => {
  const nativeSkillRoots = {
    user: [{ path: ".cursor/skills", recursive: true }],
    project: [{ path: ".cursor/skills", recursive: true, ancestors: true }],
  };
  const host = await loadPlugin({
    customAgents: customAgents({
      id: "cursor",
      displayName: "Cursor CLI",
      command: "cursor-agent",
      args: ["acp"],
      nativeSkillRoots,
    }),
  });
  expect(registeredIds(host)).toContain("acp-cursor");
  expect(
    host.harness.registrations.providerRegistrations.find(
      (agent) => agent.id === "acp-cursor",
    ),
  ).toMatchObject({
    id: "acp-cursor",
    displayName: "Cursor CLI",
    experimental_nativeSkillRoots: nativeSkillRoots,
    experimental_bridgeOptions: {
      acpLaunchSpec: {
        command: "cursor-agent",
        args: ["acp"],
      },
    },
  });
});

it("defers overlapping launches when external settings are unavailable and refreshes ownership on save", async () => {
  vi.mocked(enhancedBin).mockReturnValueOnce("/bin");
  const profile = customAgents({
    id: "work",
    displayName: "Work",
    command: "custom",
  });
  const host = createFakePluginHost({
    pluginId: PLUGIN_ID,
    experimental_declaredIconNames: DECLARED_ICON_NAMES,
    settings: { customAgents: profile },
  });
  let enabled = true;
  host.harness.sdk.stub("plugins.list", async () => ({
    plugins: [{ id: "acp-extensions", enabled }],
  }));
  let saved: string | undefined;
  host.harness.sdk.stub("plugins.getSettings", async () => {
    if (saved === undefined) throw new Error("not loaded");
    return { values: { customAgents: saved } };
  });
  await acpProvidersPlugin(host.bb);
  expect(registeredIds(host)).not.toContain("acp-work");
  expect(registeredIds(host)).not.toContain("acp-agy");
  saved = "[]";
  await host.harness.setSettings({ customAgents: profile + " " });
  await vi.waitFor(() => expect(registeredIds(host)).toContain("acp-work"));
  saved = profile;
  await host.harness.setSettings({ customAgents: profile });
  await vi.waitFor(() => expect(registeredIds(host)).not.toContain("acp-work"));
  enabled = false;
  await host.harness.setSettings({ customAgents: profile + " " });
  await vi.waitFor(() => expect(registeredIds(host)).toContain("acp-grok"));
  expect(registeredIds(host)).toContain("acp-work");
  enabled = true;
  saved = undefined;
  await host.harness.setSettings({ customAgents: profile + "  " });
  await vi.waitFor(() => expect(registeredIds(host)).toEqual([]));
  saved = profile;
  await host.harness.setSettings({ customAgents: profile });
  await vi.waitFor(() => expect(registeredIds(host)).toContain("acp-fx"));
  await vi.waitFor(() => expect(registeredIds(host)).not.toContain("acp-grok"));
  expect(registeredIds(host)).not.toContain("acp-work");
});
