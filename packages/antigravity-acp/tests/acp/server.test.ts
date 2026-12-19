import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as sdk from "@agentclientprotocol/sdk";
import { runAcp } from "../../src/acp/server";
import * as processUtils from "../../src/agy/process";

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
    mock.restore();
  });

  test("should map Bun.stdin and Bun.stdout to ndJsonStream", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-server-test-"));
    tempDirs.push(dir);
    const fakeAgy = path.join(
      dir,
      process.platform === "win32" ? "agy.cmd" : "agy",
    );
    fs.writeFileSync(fakeAgy, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    process.env.AGY_BIN = fakeAgy;

    let ndJsonStreamArgs: any[] = [];

    spyOn(sdk, "ndJsonStream").mockImplementation(((...args: any[]) => {
      ndJsonStreamArgs = args;
      return "mocked_stream" as any;
    }) as any);

    const agentBuilder = {
      onRequest: () => agentBuilder,
      onNotification: () => agentBuilder,
      connect: (_stream: any) => {
        return { closed: Promise.resolve() };
      },
    };
    spyOn(sdk, "agent").mockReturnValue(agentBuilder as any);

    spyOn(processUtils, "discoverModels").mockResolvedValue([]);

    let writerWritten = false;
    let writerClosed = false;
    const mockWriter = {
      write: () => {
        writerWritten = true;
      },
      flush: () => {},
      end: () => {
        writerClosed = true;
      },
    };

    const stdinSpy = spyOn(Bun.stdin, "stream").mockReturnValue(
      "mocked_stdin_stream" as any,
    );
    const stdoutSpy = spyOn(Bun.stdout, "writer").mockReturnValue(
      mockWriter as any,
    );

    runAcp();

    expect(stdinSpy).toHaveBeenCalled();
    expect(stdoutSpy).toHaveBeenCalled();

    expect(ndJsonStreamArgs.length).toBe(2);
    expect(ndJsonStreamArgs[1]).toBe("mocked_stdin_stream");

    const customWritable = ndJsonStreamArgs[0] as WritableStream;
    expect(customWritable).toBeInstanceOf(WritableStream);

    const writer = customWritable.getWriter();
    await writer.write(new Uint8Array([1, 2, 3]));
    expect(writerWritten).toBe(true);

    await writer.close();
    expect(writerClosed).toBe(true);
  });
});
