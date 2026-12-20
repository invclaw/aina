import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as processUtils from "../../src/agy/process";

const ndJsonStreamMock = vi.hoisted(() => vi.fn());
const agentMock = vi.hoisted(() => vi.fn());

vi.mock("@agentclientprotocol/sdk", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@agentclientprotocol/sdk")>();
  return {
    ...actual,
    ndJsonStream: ndJsonStreamMock,
    agent: agentMock,
  };
});

import { runAcp } from "../../src/acp/server";

describe("runAcp", () => {
  const originalAgyBin = process.env.AGY_BIN;
  const tempDirs: string[] = [];

  afterEach(() => {
    if (originalAgyBin === undefined) {
      delete process.env.AGY_BIN;
    } else {
      process.env.AGY_BIN = originalAgyBin;
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    ndJsonStreamMock.mockReset();
    agentMock.mockReset();
    vi.restoreAllMocks();
  });

  test("maps process.stdin and custom process.stdout writable to ndJsonStream without hanging on close", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-server-test-"));
    tempDirs.push(dir);
    const fakeAgy = path.join(
      dir,
      process.platform === "win32" ? "agy.cmd" : "agy",
    );
    fs.writeFileSync(fakeAgy, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    process.env.AGY_BIN = fakeAgy;

    let ndJsonStreamArgs: unknown[] = [];

    ndJsonStreamMock.mockImplementation((...args: unknown[]) => {
      ndJsonStreamArgs = args;
      return "mocked_stream";
    });

    const agentBuilder = {
      onRequest: () => agentBuilder,
      onNotification: () => agentBuilder,
      connect: (_stream: unknown) => {
        return { closed: Promise.resolve() };
      },
    };
    agentMock.mockReturnValue(agentBuilder);
    vi.spyOn(processUtils, "discoverModels").mockResolvedValue([]);

    const fakeReadable = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.close();
      },
    });
    const toWebSpy = vi
      .spyOn(Readable, "toWeb")
      .mockReturnValue(fakeReadable as never);

    const writtenChunks: Uint8Array[] = [];
    const stdoutWriteSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(((
        chunk: Uint8Array | string,
        cb?: (error?: Error | null) => void,
      ) => {
        writtenChunks.push(
          typeof chunk === "string" ? Buffer.from(chunk) : chunk,
        );
        if (typeof cb === "function") cb(null);
        return true;
      }) as typeof process.stdout.write);

    runAcp();

    expect(toWebSpy).toHaveBeenCalledWith(process.stdin);
    expect(ndJsonStreamArgs.length).toBe(2);
    expect(ndJsonStreamArgs[1]).toBe(fakeReadable);

    const customWritable = ndJsonStreamArgs[0] as WritableStream<Uint8Array>;
    expect(customWritable).toBeInstanceOf(WritableStream);

    const writer = customWritable.getWriter();
    await writer.write(new Uint8Array([1, 2, 3]));
    expect(stdoutWriteSpy).toHaveBeenCalledTimes(1);
    expect(writtenChunks).toEqual([new Uint8Array([1, 2, 3])]);

    await writer.close();
  });
});
