import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable, Writable } from "node:stream";
import { client, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildAntigravityAcp } from "../scripts/build.mjs";

describe("ACP Server E2E", () => {
  let proc: ChildProcess;
  let connection: any;
  let stateDir: string;

  beforeAll(async () => {
    stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-e2e-state-"));
    const built = await buildAntigravityAcp({
      outDir: path.join(stateDir, "dist"),
    });
    const fakeAgy = path.join(
      stateDir,
      process.platform === "win32" ? "agy.cmd" : "agy",
    );
    fs.writeFileSync(
      fakeAgy,
      process.platform === "win32"
        ? "@echo 1.5.28\r\n"
        : '#!/bin/sh\ncase "$1" in\n  --version) echo 1.5.28;;\n  models) echo "model-1 Model 1";;\n  plugin) echo "[]";;\n  *) exit 1;;\nesac\n',
      { mode: 0o755 },
    );
    proc = spawn(process.execPath, [built.entry], {
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        ...process.env,
        AGY_BIN: fakeAgy,
        AGY_ACP_STATE_DIR: stateDir,
      },
    });

    const stream = ndJsonStream(
      Writable.toWeb(proc.stdin!) as WritableStream<Uint8Array>,
      Readable.toWeb(proc.stdout!) as unknown as ReadableStream<Uint8Array>,
    );
    connection = client().connect(stream);
  });

  afterAll(async () => {
    if (connection) {
      await connection.close();
    }
    if (proc) {
      proc.kill();
    }
    if (stateDir) {
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  test("should initialize successfully", async () => {
    const res = await connection.agent.request(methods.agent.initialize, {
      protocolVersion: 1,
      clientInfo: { name: "test-client", version: "1.0.0" },
    });
    expect(res).toBeDefined();
    expect((res as any).agentInfo.version).toBeDefined();
  });

  test("should list resources", async () => {
    const res = await connection.connection.sendRequest("resources/list", {});
    expect(res).toBeDefined();
  });

  test("should list prompts", async () => {
    const res = await connection.connection.sendRequest("prompts/list", {});
    expect(res).toBeDefined();
  });

  test("should list tools", async () => {
    const res = await connection.connection.sendRequest("tools/list", {});
    expect(res).toBeDefined();
  });

  test("should create and list sessions", async () => {
    const newRes = (await connection.agent.request(methods.agent.session.new, {
      cwd: process.cwd(),
      mcpServers: [],
    })) as any;
    expect(newRes).toBeDefined();
    expect(newRes.sessionId).toBeDefined();

    await connection.agent.request(methods.agent.session.setConfigOption, {
      sessionId: newRes.sessionId,
      configId: "mode",
      value: "plan",
    });

    const listRes = (await connection.agent.request(
      methods.agent.session.list,
      {},
    )) as any;
    expect(listRes).toBeDefined();
    expect(listRes.sessions).toBeDefined();
    expect(Array.isArray(listRes.sessions)).toBe(true);

    const sessionExists = listRes.sessions.find(
      (s: any) => s.sessionId === newRes.sessionId,
    );
    expect(sessionExists).toBeDefined();

    await connection.agent.request(methods.agent.session.delete, {
      sessionId: newRes.sessionId,
    });
    const postDeleteRes = (await connection.agent.request(
      methods.agent.session.list,
      {},
    )) as any;
    expect(
      postDeleteRes.sessions.find((s: any) => s.sessionId === newRes.sessionId),
    ).toBeUndefined();
  });
});
