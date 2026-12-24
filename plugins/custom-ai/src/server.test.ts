import { describe, expect, it, vi } from "vitest";
import type { PluginSettingValue } from "@get-bb/plugin-sdk";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import type { FetchLike } from "./client.js";
import { createCustomAiPlugin } from "./server.js";

const SECRET_KEY = "sk-super-secret-value-never-print";

async function setup(
  options: {
    settings?: Record<string, PluginSettingValue>;
    fetchFn?: FetchLike;
  } = {},
) {
  const fetchFn =
    options.fetchFn ??
    vi.fn<FetchLike>(async () =>
      Response.json({
        choices: [{ message: { content: "Add dark mode toggle" } }],
      }),
    );
  const pluginFactory = createCustomAiPlugin({ fetchFn });
  const host = createFakePluginHost({
    pluginId: "bb--custom-ai",
    ...(options.settings === undefined ? {} : { settings: options.settings }),
  });
  await pluginFactory(host.bb);
  const [service] = host.harness.registrations.aiServiceRegistrations;
  if (service?.complete === undefined || service.status === undefined) {
    throw new Error("custom-ai did not register its AI service");
  }
  return {
    host,
    fetchFn,
    pluginFactory,
    service,
    complete: service.complete,
    status: service.status,
  };
}

const signal = new AbortController().signal;

describe("Custom AI service registration and lifecycle", () => {
  it("starts unconfigured and rejects completions without issuing HTTP requests", async () => {
    const fetchFn = vi.fn<FetchLike>();
    const { service, status, complete } = await setup({ fetchFn });

    expect(service.id).toBe("custom");
    expect(service.displayName).toBe("Custom AI");
    await expect(status()).resolves.toMatchObject({
      ready: false,
      message: expect.stringContaining("Set a model"),
    });
    await expect(complete("Write a title", { signal })).rejects.toThrow(
      /Set a model/u,
    );
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("becomes ready when configured via settings and updates dynamically on settings changes", async () => {
    const fetchFn = vi.fn<FetchLike>(async () =>
      Response.json({
        choices: [{ message: { content: "Fix login redirect loop" } }],
      }),
    );
    const { host, status, complete } = await setup({ fetchFn });

    await host.harness.behavior.setSettings({
      model: "gpt-4o-mini",
      apiKey: SECRET_KEY,
    });
    await expect(status()).resolves.toEqual({ ready: true });
    await expect(complete("Write a title", { signal })).resolves.toBe(
      "Fix login redirect loop",
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await host.harness.behavior.setSettings({ apiKey: "" });
    await expect(status()).resolves.toMatchObject({
      ready: false,
      message: expect.stringContaining("Add an API key"),
    });
  });

  it("allows loopback endpoints without an API key and persists state across reloads", async () => {
    const fetchFn = vi.fn<FetchLike>(async () =>
      Response.json({
        choices: [{ message: { content: "Local Ollama title" } }],
      }),
    );
    const { host, pluginFactory } = await setup({ fetchFn });

    const configured = await host.harness.behavior.runCli([
      "configure",
      "--base-url",
      "http://127.0.0.1:11434/v1",
      "--model",
      "qwen2.5:7b",
      "--json",
    ]);
    expect(configured.exitCode).toBe(0);
    expect(JSON.parse(configured.stdout)).toMatchObject({
      serviceId: "custom",
      protocol: "openai-chat",
      baseUrl: "http://127.0.0.1:11434/v1",
      effectiveBaseUrl: "http://127.0.0.1:11434/v1",
      model: "qwen2.5:7b",
      apiKeyConfigured: false,
      loopback: true,
      status: { ready: true },
    });

    const reloaded = await host.harness.lifecycle.reload(pluginFactory);
    const [reloadedService] =
      reloaded.harness.registrations.aiServiceRegistrations;
    await expect(reloadedService?.status?.()).resolves.toEqual({ ready: true });
    await expect(
      reloadedService?.complete?.("Write a title", { signal }),
    ).resolves.toBe("Local Ollama title");
  });

  it("redacts the stored API key in overview RPC and CLI status output", async () => {
    const { host } = await setup({
      settings: {
        protocol: "anthropic",
        model: "claude-haiku-4-5",
        apiKey: SECRET_KEY,
      },
    });

    const overview = await host.harness.behavior.callRpc("overview", null);
    expect(overview).toEqual({
      serviceId: "custom",
      protocol: "anthropic",
      baseUrl: "",
      effectiveBaseUrl: "https://api.anthropic.com/v1",
      model: "claude-haiku-4-5",
      maxTokens: 200,
      apiKeyConfigured: true,
      loopback: false,
      status: { ready: true },
    });
    expect(JSON.stringify(overview)).not.toContain(SECRET_KEY);

    const statusText = await host.harness.behavior.runCli(["status"]);
    expect(statusText.exitCode).toBe(0);
    expect(statusText.stdout).toContain("API key: configured");
    expect(statusText.stdout).toContain("Ready");
    expect(statusText.stdout).not.toContain(SECRET_KEY);

    const statusJson = await host.harness.behavior.runCli(["status", "--json"]);
    expect(statusJson.exitCode).toBe(0);
    expect(statusJson.stdout).not.toContain(SECRET_KEY);
    expect(JSON.parse(statusJson.stdout)).toEqual(overview);
  });
});

describe("bb custom-ai CLI", () => {
  it("configures, tests, clears individual fields, and resets settings", async () => {
    const capturedUrls: string[] = [];
    const fetchFn = vi.fn<FetchLike>(async (input) => {
      capturedUrls.push(String(input));
      return Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: "Add settings dark mode" }],
            },
          },
        ],
      });
    });
    const { host } = await setup({ fetchFn });

    const missingChanges = await host.harness.behavior.runCli(["configure"]);
    expect(missingChanges.exitCode).not.toBe(0);
    expect(missingChanges.stderr).toContain("No settings were provided");

    const invalidUrl = await host.harness.behavior.runCli([
      "configure",
      "--base-url",
      "ftp://invalid.example.com",
    ]);
    expect(invalidUrl.exitCode).not.toBe(0);
    expect(invalidUrl.stderr).toContain("http:// or https://");

    const configured = await host.harness.behavior.runCli([
      "configure",
      "--protocol",
      "gemini",
      "--model",
      "gemini-2.5-flash",
      "--api-key",
      SECRET_KEY,
      "--max-tokens",
      "128",
      "--json",
    ]);
    expect(configured.exitCode).toBe(0);
    expect(configured.stdout).not.toContain(SECRET_KEY);
    expect(JSON.parse(configured.stdout)).toMatchObject({
      protocol: "gemini",
      model: "gemini-2.5-flash",
      maxTokens: 128,
      apiKeyConfigured: true,
      status: { ready: true },
    });

    const tested = await host.harness.behavior.runCli(["test", "--json"]);
    expect(tested.exitCode).toBe(0);
    expect(JSON.parse(tested.stdout)).toMatchObject({
      ok: true,
      protocol: "gemini",
      model: "gemini-2.5-flash",
      text: "Add settings dark mode",
    });
    expect(capturedUrls).toEqual([
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    ]);

    const clearedKey = await host.harness.behavior.runCli([
      "configure",
      "--clear-api-key",
      "--json",
    ]);
    expect(clearedKey.exitCode).toBe(0);
    expect(JSON.parse(clearedKey.stdout)).toMatchObject({
      apiKeyConfigured: false,
      status: { ready: false },
    });

    const testWhenUnready = await host.harness.behavior.runCli(["test"]);
    expect(testWhenUnready.exitCode).not.toBe(0);
    expect(testWhenUnready.stderr).toContain("Add an API key");

    const reset = await host.harness.behavior.runCli(["reset", "--json"]);
    expect(reset.exitCode).toBe(0);
    expect(JSON.parse(reset.stdout)).toMatchObject({
      protocol: "openai-chat",
      baseUrl: "",
      model: "",
      maxTokens: 200,
      apiKeyConfigured: false,
      status: { ready: false },
    });
  });

  it("reports upstream HTTP errors cleanly from `bb custom-ai test`", async () => {
    const fetchFn = vi.fn<FetchLike>(
      async () =>
        new Response(
          JSON.stringify({ error: { message: "Model not found" } }),
          {
            status: 404,
            headers: { "content-type": "application/json" },
          },
        ),
    );
    const { host } = await setup({
      settings: {
        baseUrl: "http://127.0.0.1:11434/v1",
        model: "missing-model",
      },
      fetchFn,
    });

    const result = await host.harness.behavior.runCli(["test"]);
    expect(result.exitCode).not.toBe(0);
    expect(result.stderr).toContain("HTTP 404: Model not found");
  });
});
