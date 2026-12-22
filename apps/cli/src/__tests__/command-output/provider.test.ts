import { describe, expect, it, vi } from "vitest";
import {
  setupCommandOutputTestEnvironment,
  collectLogPayloads,
  runCommand,
  stubServerApi,
} from "../helpers/command-output-harness.js";
import type { CommandRegistrar } from "../helpers/command-output-harness.js";
import { registerProviderCommands } from "../../commands/provider.js";

describe("bb provider command output", () => {
  setupCommandOutputTestEnvironment();

  const register: CommandRegistrar = (program) =>
    registerProviderCommands(program, () => "http://server");

  it("bb provider list resolves a machine and preserves portable JSON output", async () => {
    const getProviders = vi.fn(async () => [
      { id: "acp-remote", displayName: "Remote ACP" },
    ]);
    stubServerApi({
      "v1.hosts.$get": vi.fn(async () => [
        {
          id: "host-remote",
          name: "builder",
          status: "connected",
          lastSeenAt: 1,
          route: null,
          lastRejectedProtocolVersion: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ]),
      "v1.system.providers.$get": getProviders,
    });

    await runCommand(
      ["provider", "list", "--machine", "builder", "--json"],
      register,
    );

    expect(getProviders).toHaveBeenCalledWith({
      query: { hostId: "host-remote" },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      JSON.stringify(
        [{ id: "acp-remote", displayName: "Remote ACP" }],
        null,
        2,
      ),
    ]);
  });

  it("bb provider models includes a matching selected-only model", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [
        {
          model: "claude-haiku-4-5",
          displayName: "Claude Haiku 4.5",
          isDefault: true,
        },
      ],
      selectedOnlyModels: [
        {
          model: "claude-opus-4-6",
          displayName: "Claude Opus 4.6",
          isDefault: false,
        },
      ],
      modelLoadError: null,
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(
      [
        "provider",
        "models",
        "claude-code",
        "--selected-model",
        "claude-opus-4-6",
      ],
      register,
    );

    expect(get).toHaveBeenCalledWith({
      query: {
        providerId: "claude-code",
        selectedModel: "claude-opus-4-6",
      },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      "Models for claude-code:",
      "",
      "Model             Name              Default\n----------------  ----------------  -------\nclaude-opus-4-6   Claude Opus 4.6\n----------------  ----------------  -------\nclaude-haiku-4-5  Claude Haiku 4.5  *",
      "",
    ]);
  });

  it("bb provider models lists selected-only models after primary models", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [
        {
          model: "default",
          displayName: "Auto",
          isDefault: true,
        },
        {
          model: "grok-4.6",
          displayName: "Grok 4.6",
          isDefault: false,
        },
      ],
      selectedOnlyModels: [
        {
          model: "gemini-4-neon",
          displayName: "Gemini 4 Neon",
          isDefault: false,
        },
        {
          model: "grok-4.7",
          displayName: "Grok 4.7",
          isDefault: false,
        },
      ],
      modelLoadError: null,
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(["provider", "models", "acp-grok", "--json"], register);

    expect(get).toHaveBeenCalledWith({
      query: {
        providerId: "acp-grok",
      },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      JSON.stringify(
        [
          {
            model: "default",
            displayName: "Auto",
            isDefault: true,
          },
          {
            model: "grok-4.6",
            displayName: "Grok 4.6",
            isDefault: false,
          },
          {
            model: "gemini-4-neon",
            displayName: "Gemini 4 Neon",
            isDefault: false,
          },
          {
            model: "grok-4.7",
            displayName: "Grok 4.7",
            isDefault: false,
          },
        ],
        null,
        2,
      ),
    ]);
  });

  it("bb provider models promotes --selected-model while still listing other selected-only models", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [
        {
          model: "default",
          displayName: "Auto",
          isDefault: true,
        },
      ],
      selectedOnlyModels: [
        {
          model: "gemini-4-neon",
          displayName: "Gemini 4 Neon",
          isDefault: false,
        },
        {
          model: "grok-4.7",
          displayName: "Grok 4.7",
          isDefault: false,
        },
      ],
      modelLoadError: null,
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(
      [
        "provider",
        "models",
        "acp-grok",
        "--selected-model",
        "grok-4.7",
        "--json",
      ],
      register,
    );

    expect(
      JSON.parse(collectLogPayloads(vi.mocked(console.log))[0]!).map(
        (entry: { model: string }) => entry.model,
      ),
    ).toEqual(["grok-4.7", "default", "gemini-4-neon"]);
  });

  it("bb provider models routes through an environment", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [],
      selectedOnlyModels: [],
      modelLoadError: null,
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(
      ["provider", "models", "codex", "--environment", "env-remote", "--json"],
      register,
    );

    expect(get).toHaveBeenCalledWith({
      query: { environmentId: "env-remote", providerId: "codex" },
    });
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual(["[]"]);
  });

  it("bb provider models names the project whose checkout scopes the list", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [],
      selectedOnlyModels: [],
      modelLoadError: null,
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(
      ["provider", "models", "acp-opencode", "--project", "proj_1", "--json"],
      register,
    );

    expect(get).toHaveBeenCalledWith({
      query: { projectId: "proj_1", providerId: "acp-opencode" },
    });
    await expect(
      runCommand(
        [
          "provider",
          "models",
          "acp-opencode",
          "--project",
          "proj_1",
          "--environment",
          "env_1",
        ],
        register,
      ),
    ).rejects.toThrow("process.exit:1");
    expect(console.error).toHaveBeenCalledWith(
      "Error: Cannot combine --project with --environment; the environment already selects its folder.",
    );
  });

  it("bb provider models reports a model-load failure and its detail on stderr", async () => {
    const get = vi.fn(async () => ({
      providers: [],
      models: [],
      selectedOnlyModels: [],
      modelLoadError: {
        providerId: "codex",
        code: "failed",
        detail: "bb could not find the Codex CLI on this machine.",
      },
    }));
    stubServerApi({ "v1.system.execution-options.$get": get });

    await runCommand(["provider", "models", "codex"], register);

    expect(vi.mocked(console.error).mock.calls).toEqual([
      ["Could not load models for codex (failed)"],
      ["  bb could not find the Codex CLI on this machine."],
    ]);
    expect(collectLogPayloads(vi.mocked(console.log))).toEqual([
      "No models available",
    ]);
  });

  it("rejects simultaneous machine and environment selectors", async () => {
    await expect(
      runCommand(
        [
          "provider",
          "list",
          "--host",
          "builder",
          "--environment",
          "env-remote",
        ],
        register,
      ),
    ).rejects.toThrow("process.exit:1");
    expect(console.error).toHaveBeenCalledWith(
      "Error: Cannot combine --machine or --host with --environment; the environment already selects its machine.",
    );
  });

  it("bb provider import providers lists importable providers as JSON", async () => {
    const postProviders = vi.fn(async () => ({
      hostId: "host-local",
      hostName: "workstation",
      providers: [
        {
          providerId: "demo-agent",
          displayName: "Demo Agent",
          icon: null,
          logoUrl: null,
          iconTint: null,
          pluginId: "provider-demo",
          supported: true,
          sources: [
            {
              id: "default",
              path: "/tmp/demo",
              configured: true,
              hasNames: true,
            },
          ],
        },
      ],
    }));
    stubServerApi({
      "v1.session-import.providers.$post": postProviders,
    });

    await runCommand(["provider", "import", "providers", "--json"], register);

    expect(postProviders).toHaveBeenCalledWith({ json: {} });
    expect(
      JSON.parse(collectLogPayloads(vi.mocked(console.log))[0]!),
    ).toMatchObject({
      hostId: "host-local",
      providers: [{ providerId: "demo-agent" }],
    });
  });

  it("bb provider import sessions resolves default host and forwards cursor", async () => {
    const postProviders = vi.fn(async () => ({
      hostId: "host-local",
      hostName: "workstation",
      providers: [],
    }));
    const postSessions = vi.fn(async () => ({
      available: true,
      sessions: [
        {
          sessionId: "sess-1",
          cwd: "/repo/demo",
          title: "First chat",
          updatedAt: "2026-04-02T00:00:00.000Z",
          createdAt: "2026-04-02T00:00:00.000Z",
          nativeProject: null,
          imported: false,
          importedThreadId: null,
        },
      ],
      nextCursor: "page-2",
    }));
    stubServerApi({
      "v1.session-import.providers.$post": postProviders,
      "v1.session-import.sessions.$post": postSessions,
    });

    await runCommand(
      [
        "provider",
        "import",
        "sessions",
        "demo-agent",
        "--source",
        "default",
        "--cursor",
        "page-1",
        "--json",
      ],
      register,
    );

    expect(postSessions).toHaveBeenCalledWith({
      json: {
        hostId: "host-local",
        providerId: "demo-agent",
        sourceId: "default",
        cursor: "page-1",
      },
    });
    expect(
      JSON.parse(collectLogPayloads(vi.mocked(console.log))[0]!),
    ).toMatchObject({
      available: true,
      nextCursor: "page-2",
      sessions: [{ sessionId: "sess-1" }],
    });
  });

  it("bb provider import run paginates --all and chunks commits into batches of 5", async () => {
    const postProviders = vi.fn(async () => ({
      hostId: "host-local",
      hostName: "workstation",
      providers: [],
    }));
    const makeSession = (index: number, imported = false) => ({
      sessionId: `sess-${index}`,
      cwd: "/repo/demo",
      title: `Chat ${index}`,
      updatedAt: "2026-04-02T00:00:00.000Z",
      createdAt: "2026-04-02T00:00:00.000Z",
      nativeProject: null,
      imported,
      importedThreadId: imported ? `thr_existing_${index}` : null,
    });
    const postSessions = vi
      .fn()
      .mockResolvedValueOnce({
        available: true,
        sessions: [
          makeSession(1),
          makeSession(2, true),
          makeSession(3),
          makeSession(4),
        ],
        nextCursor: "p2",
      })
      .mockResolvedValueOnce({
        available: true,
        sessions: [makeSession(5), makeSession(6), makeSession(7)],
        nextCursor: null,
      });
    const postCommit = vi.fn(
      async (input: { json: { sessions: Array<{ sessionId: string }> } }) => ({
        imported: input.json.sessions.map((entry) => ({
          sessionId: entry.sessionId,
          threadId: `thr_${entry.sessionId}`,
          projectId: "proj_1",
          projectCreated: false,
          alreadyImported: false,
        })),
        failed: [],
      }),
    );
    stubServerApi({
      "v1.session-import.providers.$post": postProviders,
      "v1.session-import.sessions.$post": postSessions,
      "v1.session-import.import.$post": postCommit,
    });

    await runCommand(
      ["provider", "import", "run", "demo-agent", "--all", "--json"],
      register,
    );

    expect(postSessions).toHaveBeenCalledTimes(2);
    expect(postCommit).toHaveBeenCalledTimes(2);
    expect(postCommit.mock.calls[0]?.[0].json.sessions).toHaveLength(5);
    expect(postCommit.mock.calls[1]?.[0].json.sessions).toHaveLength(1);
    const payload = JSON.parse(collectLogPayloads(vi.mocked(console.log))[0]!);
    expect(payload.imported).toHaveLength(6);
    expect(payload.failed).toEqual([]);
  });

  it("bb provider import run validates --all vs --session flags", async () => {
    await expect(
      runCommand(["provider", "import", "run", "demo-agent"], register),
    ).rejects.toThrow("process.exit:1");
    expect(console.error).toHaveBeenCalledWith(
      "Error: Specify --session <id> or --all to choose conversations to import.",
    );

    await expect(
      runCommand(
        [
          "provider",
          "import",
          "run",
          "demo-agent",
          "--all",
          "--session",
          "sess-1",
        ],
        register,
      ),
    ).rejects.toThrow("process.exit:1");
    expect(console.error).toHaveBeenCalledWith(
      "Error: Cannot combine --all with --session.",
    );
  });
});
