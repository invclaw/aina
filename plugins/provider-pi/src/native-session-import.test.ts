import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_runSessionImportConformance } from "@get-bb/plugin-sdk/provider-bridge/testing";
import piHostEntry from "./host.js";
import {
  listPiSessions,
  listPiSessionSources,
  readPiSessionTranscript,
} from "./native-session-import.js";

describe("pi native session import", () => {
  let root: string;
  let agentDir: string;
  let sessionsDir: string;
  let projectDir: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "bb-pi-import-"));
    agentDir = path.join(root, ".pi", "agent");
    sessionsDir = path.join(agentDir, "sessions");
    projectDir = path.join(root, "repo-pi");
    mkdirSync(path.join(sessionsDir, "--repo-pi--"), { recursive: true });
    mkdirSync(projectDir, { recursive: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("lists non-empty sessions, ignores empty discovery sessions, and reconstructs active branches", async () => {
    const emptyId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    writeFileSync(
      path.join(sessionsDir, "--repo-pi--", `2026-04-01_${emptyId}.jsonl`),
      `${JSON.stringify({ type: "session", version: 3, id: emptyId, cwd: projectDir, timestamp: "2026-04-01T00:00:00.000Z" })}\n`,
    );

    const activeId = "12345678-1234-4123-8123-123456789abc";
    const lines = [
      {
        type: "session",
        version: 3,
        id: activeId,
        cwd: projectDir,
        timestamp: "2026-04-01T10:00:00.000Z",
      },
      {
        type: "message",
        id: "m1",
        parentId: null,
        timestamp: "2026-04-01T10:00:01.000Z",
        message: { role: "user", content: "Run tests" },
      },
      {
        type: "message",
        id: "m_abandoned",
        parentId: "m1",
        timestamp: "2026-04-01T10:00:02.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Abandoned branch reply" }],
        },
      },
      {
        type: "message",
        id: "m2",
        parentId: "m1",
        timestamp: "2026-04-01T10:00:03.000Z",
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Running vitest" },
            {
              type: "toolCall",
              id: "call_1",
              name: "bash",
              arguments: { command: "pnpm test" },
            },
          ],
        },
      },
      {
        type: "message",
        id: "m3",
        parentId: "m2",
        timestamp: "2026-04-01T10:00:04.000Z",
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          isError: false,
          content: [{ type: "text", text: "All tests passed" }],
        },
      },
      {
        type: "message",
        id: "m4",
        parentId: "m3",
        timestamp: "2026-04-01T10:00:05.000Z",
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Tests are green." }],
        },
      },
      {
        type: "session_info",
        id: "info_1",
        parentId: "m4",
        name: "Test Suite Run",
      },
    ];
    writeFileSync(
      path.join(sessionsDir, "--repo-pi--", `2026-04-01_${activeId}.jsonl`),
      `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`,
    );

    const sources = await listPiSessionSources({
      env: { PI_CODING_AGENT_DIR: agentDir },
    });
    expect(sources.supported).toBe(true);
    expect(sources.sources).toHaveLength(1);

    const listed = await listPiSessions({
      env: { PI_CODING_AGENT_DIR: agentDir },
    });
    expect(listed.available).toBe(true);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]).toMatchObject({
      sessionId: activeId,
      cwd: projectDir,
      title: "Test Suite Run",
    });

    const transcript = await readPiSessionTranscript({
      env: { PI_CODING_AGENT_DIR: agentDir },
      sessionId: activeId,
      cwd: projectDir,
    });
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "m1",
        content: [{ type: "text", text: "Run tests" }],
      },
      {
        type: "reasoning",
        id: "m2:0",
        summary: [],
        content: ["Running vitest"],
      },
      {
        type: "toolCall",
        id: "call_1",
        server: "pi",
        tool: "bash",
        arguments: { command: "pnpm test" },
        status: "completed",
        result: { content: [{ type: "text", text: "All tests passed" }] },
      },
      {
        type: "agentMessage",
        id: "m4:0",
        text: "Tests are green.",
      },
    ]);

    vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: piHostEntry,
      providerId: "pi",
      expectedSessionId: activeId,
      storeRootDir: agentDir,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });
});
