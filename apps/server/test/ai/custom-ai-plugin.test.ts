import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { runTextAiTask } from "../../src/services/ai/ai-tasks.js";
import { BUILTIN_PLUGINS } from "../../src/services/plugins/builtin-registry.js";
import { withTestHarness } from "../helpers/test-app.js";

interface CapturedRequest {
  url: string;
  authorization: string | undefined;
  body: Record<string, unknown>;
}

async function startMockOpenAiServer(replyText: string): Promise<{
  baseUrl: string;
  requests: CapturedRequest[];
  close(): Promise<void>;
}> {
  const requests: CapturedRequest[] = [];
  const server = createServer(
    (req: IncomingMessage, res: ServerResponse): void => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const body = JSON.parse(raw) as Record<string, unknown>;
        requests.push({
          url: req.url ?? "",
          authorization: req.headers.authorization,
          body,
        });
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ message: { content: replyText } }],
          }),
        );
      });
    },
  );

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

describe("builtin custom-ai plugin", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  it("is declared as a default-disabled builtin plugin", () => {
    expect(
      BUILTIN_PLUGINS.find((plugin) => plugin.name === "custom-ai"),
    ).toEqual({
      name: "custom-ai",
      pluginId: "bb--custom-ai",
      autoInstall: true,
      defaultEnabled: false,
    });
  });

  it("registers the custom AI service and reports not ready before configuration", async () => {
    await withTestHarness({}, async (harness) => {
      const entry = await harness.pluginService.install("builtin:custom-ai", {
        kind: "root",
      });
      expect(entry).toMatchObject({
        id: "bb--custom-ai",
        status: "running",
        enabled: true,
      });

      const key = { pluginId: "bb--custom-ai", serviceId: "custom" };
      expect(harness.deps.aiServices.get(key)).toMatchObject({
        id: "custom",
        displayName: "Custom AI",
        pluginId: "bb--custom-ai",
        builtin: true,
      });
      await expect(harness.deps.aiServices.status(key)).resolves.toMatchObject({
        ready: false,
        message: expect.stringContaining("Set a model"),
      });
      await expect(
        runTextAiTask(harness.deps, {
          task: "thread-title",
          label: "unconfigured",
          prompt: "Write a short title",
        }),
      ).resolves.toMatchObject({ ok: false, reason: "unavailable" });
    });
  }, 30_000);

  it("configures via CLI, serves thread-title and commit-message tasks, and unregisters when disabled", async () => {
    const upstream = await startMockOpenAiServer("Add custom AI service");
    closers.push(upstream.close);

    await withTestHarness({}, async (harness) => {
      const entry = await harness.pluginService.install("builtin:custom-ai", {
        kind: "root",
      });
      expect(entry).toMatchObject({
        id: "bb--custom-ai",
        status: "running",
        enabled: true,
      });
      expect(harness.pluginService.listCliContributions()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            pluginId: "bb--custom-ai",
            name: "custom-ai",
          }),
        ]),
      );

      const secretKey = "sk-e2e-custom-ai-secret";
      const configureResult = await harness.pluginService.runCliCommand(
        "bb--custom-ai",
        [
          "configure",
          "--base-url",
          upstream.baseUrl,
          "--model",
          "local-fast",
          "--api-key",
          secretKey,
          "--json",
        ],
        {},
      );
      expect(configureResult.exitCode, configureResult.stderr).toBe(0);
      expect(configureResult.stdout).not.toContain(secretKey);
      expect(JSON.parse(configureResult.stdout)).toMatchObject({
        serviceId: "custom",
        protocol: "openai-chat",
        effectiveBaseUrl: upstream.baseUrl,
        model: "local-fast",
        apiKeyConfigured: true,
        status: { ready: true },
      });

      const testResult = await harness.pluginService.runCliCommand(
        "bb--custom-ai",
        ["test", "--json"],
        {},
      );
      expect(testResult.exitCode, testResult.stderr).toBe(0);
      expect(JSON.parse(testResult.stdout)).toMatchObject({
        ok: true,
        protocol: "openai-chat",
        model: "local-fast",
        text: "Add custom AI service",
      });

      const titleResult = await runTextAiTask(harness.deps, {
        task: "thread-title",
        label: "test-title",
        prompt: "Write a short title for adding a Custom AI plugin",
      });
      expect(titleResult).toMatchObject({
        ok: true,
        value: "Add custom AI service",
        service: { id: "custom", pluginId: "bb--custom-ai" },
      });

      const commitResult = await runTextAiTask(harness.deps, {
        task: "commit-message",
        label: "test-commit",
        prompt: "Write a commit message for adding a Custom AI plugin",
      });
      expect(commitResult).toMatchObject({
        ok: true,
        value: "Add custom AI service",
        service: { id: "custom", pluginId: "bb--custom-ai" },
      });

      expect(upstream.requests).toHaveLength(3);
      expect(upstream.requests[0]).toMatchObject({
        url: "/v1/chat/completions",
        authorization: `Bearer ${secretKey}`,
        body: { model: "local-fast" },
      });

      await harness.pluginService.setEnabled("bb--custom-ai", false);
      expect(
        harness.deps.aiServices.get({
          pluginId: "bb--custom-ai",
          serviceId: "custom",
        }),
      ).toBeNull();
      await expect(
        runTextAiTask(harness.deps, {
          task: "thread-title",
          label: "after-disable",
          prompt: "Write a short title",
        }),
      ).resolves.toMatchObject({ ok: false, reason: "unavailable" });
    });
  }, 30_000);
});
