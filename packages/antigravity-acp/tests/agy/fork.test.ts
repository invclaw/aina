import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import { Adapter } from "../../src/acp/adapter";
import {
  forkCapability,
  forkLastStep,
  parseAgyCheckpoint,
  supportsTurnFork,
  turnCheckpoint,
} from "../../src/agy/fork";

function writeFakeAgyForkCli(
  dir: string,
  opts: {
    version?: string | null;
    forkCap?: unknown;
    logFile: string;
    forkedSessionId?: string;
  },
): string {
  const binary = join(dir, "agy");
  const script = join(dir, "agy-fork-fake.mjs");
  const initResult = {
    protocolVersion: 1,
    agentInfo: {
      name: "Antigravity ACP Server",
      ...(opts.version ? { version: opts.version } : {}),
    },
    agentCapabilities: {
      sessionCapabilities:
        opts.forkCap === undefined ? {} : { fork: opts.forkCap },
    },
  };
  const forkedId = opts.forkedSessionId ?? "forked-conv-1";
  writeFileSync(
    script,
    `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const logFile = ${JSON.stringify(opts.logFile)};
const initResult = ${JSON.stringify(initResult)};
const forkedId = ${JSON.stringify(forkedId)};

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const msg = JSON.parse(line);
  appendFileSync(logFile, JSON.stringify({ method: msg.method, params: msg.params }) + "\\n");
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: initResult }) + "\\n");
  } else if (msg.method === "session/fork") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: forkedId } }) + "\\n");
  }
}
`,
  );
  writeFileSync(
    binary,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(script)} "$@"\n`,
    { mode: 0o755 },
  );
  return binary;
}

const noopClient = { update: async () => {} };

test("checkpoints use the final assistant step in the requested turn only", () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-fork-"));
  try {
    const db = new DatabaseSync(join(dir, "test.db"));
    db.exec(
      "CREATE TABLE steps(idx INTEGER PRIMARY KEY, step_type INTEGER); INSERT INTO steps VALUES (0,14),(1,15),(2,23),(3,14),(4,15),(5,15),(6,23)",
    );
    db.close();
    expect(turnCheckpoint(dir, "test", -1, 2)).toBe("step-1");
    expect(turnCheckpoint(dir, "test", -1, 3)).toBeUndefined();
    expect(turnCheckpoint(dir, "test", 2, 6)).toBe("step-5");
    expect(turnCheckpoint(dir, "test", 5, 6)).toBeUndefined();
    expect(forkLastStep(dir, "test")).toBe(6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rejects malformed checkpoints instead of forking the tip", () => {
  expect(() => parseAgyCheckpoint("bad")).toThrow("Invalid AGY checkpoint");
});

test("does not advertise historical forks for older AGY releases", () => {
  expect(supportsTurnFork("1.5.27")).toBe(false);
  expect(supportsTurnFork("1.5.28\n")).toBe(true);
  expect(supportsTurnFork("unknown")).toBe(false);
});

test("older ACP servers only report native tip forks", () => {
  expect(forkCapability("1.5.22")).toBeUndefined();
  expect(forkCapability("1.5.23")).toEqual({});
  expect(forkCapability("1.5.28")).toEqual({
    _meta: { "cursor-acp/checkpoint": true },
  });
});

test.skipIf(process.platform === "win32")(
  "refuses historical checkpoint forks without calling session/fork on old CLI or missing checkpoint capability",
  async () => {
    const cases = [
      {
        name: "old CLI 1.5.24",
        version: "1.5.24",
        forkCap: {},
        expectedError: /1\.5\.28/,
      },
      {
        name: "explicit checkpoint=false on 1.6.1",
        version: "1.6.1",
        forkCap: { _meta: { "cursor-acp/checkpoint": false } },
        expectedError: /historical checkpoint forks are unavailable/,
      },
      {
        name: "missing fork capability on old CLI",
        version: "1.5.22",
        forkCap: undefined,
        expectedError: /1\.5\.28/,
      },
      {
        name: "missing fork capability on 1.6.1",
        version: "1.6.1",
        forkCap: undefined,
        expectedError: /did not advertise ACP session\/fork support/,
      },
      {
        name: "missing ACP version",
        version: null,
        forkCap: {},
        expectedError: /1\.5\.28/,
      },
    ];
    for (const tc of cases) {
      const dir = mkdtempSync(join(tmpdir(), "agy-fork-refuse-"));
      const logFile = join(dir, "rpc.jsonl");
      const binary = writeFakeAgyForkCli(dir, {
        version: tc.version,
        forkCap: tc.forkCap,
        logFile,
      });
      const adapter = new Adapter({
        binary,
        conversationsDir: dir,
        workingDir: dir,
        env: { HOME: dir, PATH: process.env.PATH },
      });
      try {
        await expect(
          adapter.forkSession(
            "source-conv",
            { cwd: dir, checkpoint: parseAgyCheckpoint("step-1") },
            noopClient,
          ),
        ).rejects.toThrow(tc.expectedError);
        const calls = existsSync(logFile)
          ? readFileSync(logFile, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line))
          : [];
        expect(calls.some((call) => call.method === "session/fork")).toBe(
          false,
        );
      } finally {
        adapter.dispose();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  },
);

test.skipIf(process.platform === "win32")(
  "preserves tip fork on old CLI 1.5.24 and translates checkpoint to jetbrains.air.fork.messageId on 1.5.28+",
  async () => {
    const oldDir = mkdtempSync(join(tmpdir(), "agy-fork-old-"));
    const modernDir = mkdtempSync(join(tmpdir(), "agy-fork-modern-"));
    const oldLog = join(oldDir, "old.jsonl");
    const oldBin = writeFakeAgyForkCli(oldDir, {
      version: "1.5.24",
      forkCap: {},
      logFile: oldLog,
      forkedSessionId: "tip-fork-1",
    });
    const oldAdapter = new Adapter({
      binary: oldBin,
      conversationsDir: oldDir,
      workingDir: oldDir,
      env: { HOME: oldDir, PATH: process.env.PATH },
    });

    const modernLog = join(modernDir, "modern.jsonl");
    const modernBin = writeFakeAgyForkCli(modernDir, {
      version: "1.6.1",
      forkCap: {},
      logFile: modernLog,
      forkedSessionId: "checkpoint-fork-1",
    });
    const modernAdapter = new Adapter({
      binary: modernBin,
      conversationsDir: modernDir,
      workingDir: modernDir,
      env: { HOME: modernDir, PATH: process.env.PATH },
    });

    try {
      const tip = await oldAdapter.forkSession(
        "source-conv",
        { cwd: oldDir },
        noopClient,
      );
      expect(tip.agySessionId).toBe("tip-fork-1");
      const oldCalls = readFileSync(oldLog, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const tipCall = oldCalls.find((call) => call.method === "session/fork");
      expect(tipCall?.params?._meta).toBeUndefined();

      const checkpointed = await modernAdapter.forkSession(
        "source-conv",
        { cwd: modernDir, checkpoint: parseAgyCheckpoint("step-1") },
        noopClient,
      );
      expect(checkpointed.agySessionId).toBe("checkpoint-fork-1");
      const modernCalls = readFileSync(modernLog, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const cpCall = modernCalls.find((call) => call.method === "session/fork");
      expect(cpCall?.params?._meta).toEqual({
        jetbrains: { air: { fork: { messageId: "step-1" } } },
      });
    } finally {
      oldAdapter.dispose();
      modernAdapter.dispose();
      rmSync(oldDir, { recursive: true, force: true });
      rmSync(modernDir, { recursive: true, force: true });
    }
  },
);
