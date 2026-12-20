import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BinaryWriter } from "@bufbuild/protobuf/wire";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Adapter, formatQuotaError } from "../../src/acp/adapter";
import type { AcpClient } from "../../src/acp/client";
import * as processUtils from "../../src/agy/process";
import { conversationDbPath } from "../../src/conversation/database";
import { newSession } from "../../src/types/session";

describe("formatQuotaError", () => {
  test("formats the message, Error ID, and refresh time like the IDE", () => {
    const now = new Date(2026, 8, 16, 16, 41, 44).getTime();
    const text = formatQuotaError(
      {
        message: "",
        detail:
          "API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 7m11s.",
        stackTrace: "",
        id: "error-id-1",
      },
      now,
    );
    const refresh = new Date(2026, 8, 16, 16, 48, 55).toLocaleString("en-US");
    expect(text).toBe(
      "Individual quota reached. Please upgrade your subscription to increase your limits.\n\n" +
        "Error ID: error-id-1\n\n" +
        `Your plan's baseline quota will refresh on ${refresh}.`,
    );
  });
});

describe("formatQuotaError reset times", () => {
  const now = new Date(2026, 8, 16, 16, 41, 44).getTime();
  const format = (tail: string) =>
    formatQuotaError(
      {
        message: "",
        detail: `API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual quota reached. ${tail}`,
        stackTrace: "",
      },
      now,
    );

  test("counts days in the reset time", () => {
    const refresh = new Date(2026, 8, 17, 18, 44, 44).toLocaleString("en-US");
    expect(format("Resets in 1d2h3m.")).toBe(
      `Individual quota reached.\n\nYour plan's baseline quota will refresh on ${refresh}.`,
    );
  });

  test("keeps a reset time it cannot parse", () => {
    expect(format("Resets in about a week.")).toBe(
      "Individual quota reached. Resets in about a week.",
    );
  });
});

describe("Adapter", () => {
  test("cancel should handle non-existent session gracefully", () => {
    const adapter = new Adapter({
      workingDir: process.cwd(),
      binary: "agy",
      conversationsDir: "/tmp",
      skipNarration: false,
    });
    adapter.cancel("non-existent");
    expect(true).toBe(true);
  });

  test("runPrompt handles async ENOENT spawn failure cleanly without unhandled errors", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-enoent-test-"));
    try {
      const adapter = new Adapter({
        workingDir: tempDir,
        binary: path.join(tempDir, "missing-agy-binary"),
        conversationsDir: tempDir,
        skipNarration: false,
      });
      const client = { update: async () => {} } as unknown as AcpClient;
      const outcome = await adapter.runPrompt(
        "s-missing",
        newSession(tempDir),
        "hello",
        client,
      );
      expect(outcome.error).toMatch(/failed to run agy:.*ENOENT/i);
      expect(outcome.hadUpdates).toBe(false);
      expect(adapter.hasActiveRun("s-missing")).toBe(false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("Adapter quota handling", () => {
  let tempDir: string;
  let killed: boolean;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-quota-test-"));
    killed = false;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function mockAgy(errorText: string, exitAfterMs?: number) {
    vi.spyOn(processUtils, "spawnAgy").mockImplementation(() => {
      const sqlite = new DatabaseSync(conversationDbPath(tempDir, "conv"));
      sqlite.exec(
        "CREATE TABLE steps (idx INTEGER, step_type INTEGER, status INTEGER, step_payload BLOB, error_details BLOB, permissions BLOB, task_details BLOB)",
      );
      const writer = new BinaryWriter();
      writer.tag(24, 2).fork().tag(3, 2).fork();
      writer.tag(2, 2).string(errorText);
      writer.join().join();
      sqlite
        .prepare(
          "INSERT INTO steps (idx, step_type, status, step_payload) VALUES (0, 17, 3, ?)",
        )
        .run(writer.finish());
      sqlite.close();

      let exit: (code: number) => void = () => {};
      const exited = new Promise<number>((r) => {
        exit = r;
      });
      if (exitAfterMs !== undefined) setTimeout(() => exit(0), exitAfterMs);
      return {
        stderr: null,
        exited,
        kill: () => {
          killed = true;
          exit(130);
          return true;
        },
      };
    });
  }

  function runPrompt() {
    const adapter = new Adapter({
      workingDir: tempDir,
      binary: "agy",
      conversationsDir: tempDir,
      skipNarration: false,
    });
    const client = { update: async () => {} } as unknown as AcpClient;
    return adapter.runPrompt("s1", newSession(tempDir), "hi", client);
  }

  test("stops agy and returns the quota message on a usage-limit 429", async () => {
    mockAgy(
      "API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 7m11s.",
    );
    const outcome = await runPrompt();

    expect(killed).toBe(true);
    expect(outcome.error?.startsWith("Individual quota reached.")).toBe(true);
    expect(outcome.error).toContain("baseline quota will refresh on");
  });

  test("lets agy retry a per-minute rate limit", async () => {
    mockAgy(
      "API error (attempt 1): RESOURCE_EXHAUSTED (code 429): Rate limit exceeded. Resets in 20s.",
      300,
    );
    const outcome = await runPrompt();

    expect(killed).toBe(false);
    expect(outcome.error).toBeUndefined();
  });
});
