import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_runSessionImportConformance } from "@get-bb/plugin-sdk/provider-bridge/testing";
import antigravityHostEntry from "../host.js";
import {
  listAntigravitySessions,
  listAntigravitySessionSources,
  readAntigravitySessionTranscript,
} from "./native-session-import.js";

describe("antigravity native session import", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "bb-agy-import-"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("discovers, deduplicates, lists, and reads Antigravity conversations across CLI and App stores", async () => {
    const geminiDir = path.join(root, ".gemini");
    const appDir = path.join(geminiDir, "antigravity");
    const cliDir = path.join(geminiDir, "antigravity-cli");
    const projectDir = path.join(root, "work", "agy-repo");
    const attachmentPath = path.join(root, "shot.png");
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(attachmentPath, Buffer.from([1, 2, 3]));

    const cliSessionId = "11111111-1111-4111-8111-111111111111";
    const appSessionId = "22222222-2222-4222-8222-222222222222";
    const subagentId = "33333333-3333-4333-8333-333333333333";

    const writeTranscript = (
      storeDir: string,
      id: string,
      lines: unknown[],
    ) => {
      const logDir = path.join(
        storeDir,
        "brain",
        id,
        ".system_generated",
        "logs",
      );
      mkdirSync(logDir, { recursive: true });
      writeFileSync(
        path.join(logDir, "transcript.jsonl"),
        `${lines.map((row) => JSON.stringify(row)).join("\n")}\n`,
      );
    };

    writeTranscript(cliDir, cliSessionId, [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-04-02T10:00:00Z",
        content:
          "<USER_REQUEST>\nCheck git status\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nIgnored\n</ADDITIONAL_METADATA>",
        media: [{ mime_type: "image/png", uri: attachmentPath }],
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-04-02T10:00:02Z",
        thinking: "Let me inspect git status and read README.",
        tool_calls: [
          { name: "update_focus", args: { focus: '"Checking repo"' } },
          {
            name: "run_command",
            args: { CommandLine: '"git status -s"' },
          },
          {
            name: "read_file",
            args: { Path: `\"${path.join(projectDir, "README.md")}\"` },
          },
        ],
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-04-02T10:00:02Z",
        content: "OK",
      },
      {
        step_index: 3,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-04-02T10:00:03Z",
        content:
          "Created At: 2026-04-02T10:00:02Z\nCompleted At: 2026-04-02T10:00:03Z\nCommand exited with code 0.\n\nCommand output:\n M src/index.ts\n",
      },
      {
        step_index: 4,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-04-02T10:00:04Z",
        content:
          "Created At: 2026-04-02T10:00:03Z\nCompleted At: 2026-04-02T10:00:04Z\n# Demo README",
      },
      {
        step_index: 5,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-04-02T10:00:05Z",
        content: "There is one modified file: src/index.ts.",
      },
    ]);

    writeTranscript(appDir, appSessionId, [
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-04-03T12:00:00Z",
        content:
          "<USER_REQUEST>\nGeneral chat without workspace\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-04-03T12:00:02Z",
        content: "Sure!",
      },
    ]);

    writeTranscript(appDir, subagentId, [
      {
        step_index: 0,
        source: "SYSTEM",
        type: "SYSTEM_MESSAGE",
        status: "DONE",
        created_at: "2026-04-03T12:00:01Z",
        content: "Subagent task",
      },
    ]);

    const createSummariesDb = (
      storeDir: string,
      rows: Array<{
        id: string;
        title: string;
        preview: string;
        steps: number;
        modified: string;
        uris: string;
        parent: string;
        appDataDir: string;
      }>,
    ) => {
      mkdirSync(storeDir, { recursive: true });
      const db = new DatabaseSync(
        path.join(storeDir, "conversation_summaries.db"),
      );
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          step_count INTEGER NOT NULL DEFAULT 0,
          last_modified_time TEXT NOT NULL DEFAULT '',
          last_user_input_time TEXT NOT NULL DEFAULT '',
          workspace_uris TEXT NOT NULL DEFAULT '',
          parent_conversation_id TEXT NOT NULL DEFAULT '',
          app_data_dir TEXT NOT NULL DEFAULT ''
        );
      `);
      const insert = db.prepare(
        "INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      );
      for (const row of rows) {
        insert.run(
          row.id,
          row.title,
          row.preview,
          row.steps,
          row.modified,
          row.modified,
          row.uris,
          row.parent,
          row.appDataDir,
        );
      }
      db.close();
    };

    const projectUri = JSON.stringify([pathToFileURL(projectDir).href]);
    createSummariesDb(cliDir, [
      {
        id: cliSessionId,
        title: "Git Status Check",
        preview: "Check git status",
        steps: 6,
        modified: "2026-04-02 10:00:05+00:00",
        uris: projectUri,
        parent: "",
        appDataDir: "antigravity-cli",
      },
    ]);
    createSummariesDb(appDir, [
      {
        id: cliSessionId,
        title: "",
        preview: "Check git status",
        steps: 6,
        modified: "2026-04-02 10:00:05+00:00",
        uris: projectUri,
        parent: "",
        appDataDir: "antigravity-cli",
      },
      {
        id: appSessionId,
        title: "General Chat",
        preview: "General chat without workspace",
        steps: 2,
        modified: "2026-04-03 12:00:02+00:00",
        uris: "",
        parent: "",
        appDataDir: "antigravity",
      },
      {
        id: subagentId,
        title: "Internal Subagent",
        preview: "Subagent",
        steps: 1,
        modified: "2026-04-03 12:00:01+00:00",
        uris: "",
        parent: appSessionId,
        appDataDir: "antigravity",
      },
    ]);

    const env = { GEMINI_DIR: geminiDir };
    const sources = await listAntigravitySessionSources({
      env,
      homeDir: root,
    });
    expect(sources.supported).toBe(true);
    expect(sources.sources).toHaveLength(1);
    expect(sources.watchTargets?.map((target) => target.rootPath)).toEqual([
      path.join(geminiDir, "antigravity-cli", "brain"),
      path.join(geminiDir, "antigravity", "brain"),
    ]);
    expect(sources.watchTargets?.[0]?.ignoredPaths).toContain("**/scratch/**");

    const listed = await listAntigravitySessions({
      env,
      homeDir: root,
    });
    expect(listed.available).toBe(true);
    expect(listed.sessions).toHaveLength(2);
    expect(listed.sessions[0]).toMatchObject({
      sessionId: `native:${appSessionId}`,
      cwd: root,
      title: "General Chat",
      nativeProject: {
        id: "antigravity:no-workspace",
        name: "No workspace",
      },
    });
    expect(listed.sessions[1]).toMatchObject({
      sessionId: `native:${cliSessionId}`,
      cwd: projectDir,
      title: "Git Status Check",
      nativeProject: null,
    });

    const transcript = await readAntigravitySessionTranscript({
      env,
      homeDir: root,
      sessionId: `native:${cliSessionId}`,
      cwd: projectDir,
    });
    expect(transcript.sessionId).toBe(`native:${cliSessionId}`);
    const bareTranscript = await readAntigravitySessionTranscript({
      env,
      homeDir: root,
      sessionId: cliSessionId,
      cwd: projectDir,
    });
    expect(bareTranscript.sessionId).toBe(cliSessionId);
    expect(transcript.title).toBe("Git Status Check");
    expect(transcript.cwd).toBe(projectDir);
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "turn_1:user:0",
        content: [
          { type: "text", text: "Check git status" },
          { type: "localImage", path: attachmentPath },
        ],
      },
      {
        type: "reasoning",
        id: "turn_1:reasoning:1",
        summary: [],
        content: ["Let me inspect git status and read README."],
      },
      {
        type: "commandExecution",
        id: "turn_1:cmd:2",
        command: "git status -s",
        cwd: projectDir,
        status: "completed",
        exitCode: 0,
        durationMs: 1000,
        aggregatedOutput: " M src/index.ts",
      },
      {
        type: "toolCall",
        id: "turn_1:tool:3",
        tool: "read_file",
        arguments: { Path: path.join(projectDir, "README.md") },
        status: "completed",
        durationMs: 1000,
        result: "# Demo README",
      },
      {
        type: "agentMessage",
        id: "turn_1:agent:4",
        text: "There is one modified file: src/index.ts.",
      },
    ]);

    vi.stubEnv("GEMINI_DIR", geminiDir);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: antigravityHostEntry,
      providerId: "acp-agy",
      expectedSessionId: `native:${cliSessionId}`,
      expectedSessionIds: [`native:${appSessionId}`, `native:${cliSessionId}`],
      storeRootDir: geminiDir,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });
});
