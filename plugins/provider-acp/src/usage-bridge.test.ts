import { describe, expect, it, vi } from "vitest";
import { withAgyUsage } from "./usage-bridge.js";
import { usageError } from "./agy-usage.js";

const params = (binary = "/fixture/agy") => ({
  providerId: "acp-renamed-agent",
  providerOptions: {
    acpDialect: "agy",
    acpLaunchSpec: {
      displayName: "Agent",
      command: "adapter",
      args: [],
      env: { AGY_BIN: binary },
    },
  },
});
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("AGY maintenance alongside standard ACP", () => {
  it("uses BB launch configuration, shares identical reads, and delegates other requests unchanged", async () => {
    const forwarded: string[] = [],
      output: any[] = [],
      reads: any[] = [];
    const bridge = withAgyUsage(
      {
        experimental_apiVersion: 1,
        handleLine: (line) => {
          forwarded.push(line);
        },
      },
      async (command, options) => {
        reads.push({ command, cwd: options.cwd, env: options.env });
        return usageError("fixture");
      },
      (line) => output.push(JSON.parse(line)),
    );
    const send = (id: number, method: string, input: unknown) =>
      bridge.handleLine(
        JSON.stringify({ jsonrpc: "2.0", id, method, params: input }),
      );
    send(1, "provider/usage", { ...params(), cwd: "/fixture/work" });
    send(2, "provider/usage", { ...params(), cwd: "/fixture/work" });
    send(3, "provider/usage", params("/other/agy"));
    send(4, "thread/resume", { providerThreadId: "preserved" });
    send(5, "provider/usage", {
      providerId: "acp-cursor-sdk",
      providerOptions: { acpDialect: "cursor" },
    });
    send(6, "provider/usage", {
      providerId: "acp-agent",
      providerOptions: { acpDialect: "agy" },
    });
    await tick();
    expect(reads).toEqual([
      {
        command: "/fixture/agy",
        cwd: "/fixture/work",
        env: { AGY_BIN: "/fixture/agy" },
      },
      { command: "/other/agy", cwd: undefined, env: { AGY_BIN: "/other/agy" } },
    ]);
    expect(output.filter((reply) => reply.result)).toHaveLength(3);
    expect(output.find((reply) => reply.id === 6).error.code).toBe(-32602);
    expect(JSON.parse(forwarded[0]!)).toMatchObject({
      method: "thread/resume",
      params: { providerThreadId: "preserved" },
    });
    expect(forwarded.map((line) => JSON.parse(line).id)).toEqual([4, 5]);
  });

  it("merges host envVars and falls back to host AGY_BIN", async () => {
    const output: any[] = [];
    const reads: any[] = [];
    const bridge = withAgyUsage(
      { experimental_apiVersion: 1, handleLine() {} },
      async (command, options) => {
        reads.push({ command, cwd: options.cwd, env: options.env });
        return usageError("fixture");
      },
      (line) => output.push(JSON.parse(line)),
    );
    bridge.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "provider/usage",
        params: {
          providerId: "acp-agy",
          envVars: { AGY_BIN: "/host/agy", HTTPS_PROXY: "http://proxy:8080" },
          providerOptions: {
            acpDialect: "agy",
            acpLaunchSpec: {
              displayName: "AGY",
              command: "adapter",
              args: [],
              env: { CUSTOM_FLAG: "1" },
            },
          },
        },
      }),
    );
    await tick();
    expect(reads).toEqual([
      {
        command: "/host/agy",
        cwd: undefined,
        env: {
          AGY_BIN: "/host/agy",
          HTTPS_PROXY: "http://proxy:8080",
          CUSTOM_FLAG: "1",
        },
      },
    ]);
    expect(output).toHaveLength(1);
  });
  it("waits for a cancelled quota subprocess before delegating shutdown", async () => {
    const events: string[] = [];
    const bridge = withAgyUsage(
      {
        experimental_apiVersion: 1,
        handleLine() {},
        onClose() {
          events.push("closed");
        },
      },
      async (_command, options) => {
        await new Promise<void>((resolve) =>
          options.signal!.addEventListener(
            "abort",
            () =>
              setImmediate(() => {
                events.push("cleaned");
                resolve();
              }),
            { once: true },
          ),
        );
        return usageError("cancelled");
      },
      () => {},
    );
    bridge.handleLine(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "provider/usage",
        params: params(),
      }),
    );
    await tick();
    bridge.onClose?.();
    await tick();
    await tick();
    expect(events).toEqual(["cleaned", "closed"]);
  });

  it("reports invalid explicit AGY_BIN clearly instead of falling back to PATH or not_installed", async () => {
    if (process.platform === "win32") return;
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "bb-usage-bridge-"));
    try {
      const pathAgy = join(dir, "agy");
      writeFileSync(
        pathAgy,
        "#!/bin/sh\nprintf 'Models\\tDaily Limit Remaining\\t50%%\\t\\n'\n",
        { mode: 0o755 },
      );
      const output: any[] = [];
      const bridge = withAgyUsage(
        { experimental_apiVersion: 1, handleLine() {} },
        undefined,
        (line) => output.push(JSON.parse(line)),
      );
      const missing = join(dir, "missing-agy");
      bridge.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "provider/usage",
          params: {
            providerId: "acp-agy",
            envVars: { PATH: dir },
            providerOptions: {
              acpDialect: "agy",
              acpLaunchSpec: {
                displayName: "AGY",
                command: "adapter",
                args: [],
                env: { AGY_BIN: missing },
              },
            },
          },
        }),
      );
      bridge.handleLine(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "provider/usage",
          params: {
            providerId: "acp-agy",
            envVars: { PATH: join(dir, "empty-path") },
            providerOptions: {
              acpDialect: "agy",
              acpLaunchSpec: {
                displayName: "AGY",
                command: "adapter",
                args: [],
                env: {},
              },
            },
          },
        }),
      );
      await tick();
      expect(output.find((r) => r.id === 1)?.result?.usage).toMatchObject({
        status: "error",
        message: expect.stringContaining(missing),
      });
      expect(output.find((r) => r.id === 2)?.result?.usage).toEqual({
        status: "not_installed",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
