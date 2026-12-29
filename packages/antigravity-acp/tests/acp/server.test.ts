import { fakeAgy } from "../agy-test-support";
import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable, Writable } from "node:stream";
import { client, methods, ndJsonStream } from "@agentclientprotocol/sdk";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildAntigravityAcp } from "../../scripts/build.mjs";

describe("runAcp over real stdio", () => {
  let proc: ChildProcess;
  let connection: ReturnType<ReturnType<typeof client>["connect"]>;
  let stateDir: string;

  beforeAll(async () => {
    stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-server-test-"));
    const built = await buildAntigravityAcp({
      outDir: path.join(stateDir, "dist"),
    });
    const binary = await fakeAgy(stateDir);
    proc = spawn(process.execPath, [built.entry], {
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        ...process.env,
        AGY_BIN: binary,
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
    await connection?.close();
    proc?.kill();
    if (stateDir) fs.rmSync(stateDir, { recursive: true, force: true });
  });

  test("serves an ACP initialize round trip", async () => {
    const result = await connection.agent.request(methods.agent.initialize, {
      protocolVersion: 1,
      clientInfo: { name: "server-test", version: "1.0.0" },
    });
    expect(result).toMatchObject({
      agentInfo: { name: "Antigravity" },
    });
  });
});
