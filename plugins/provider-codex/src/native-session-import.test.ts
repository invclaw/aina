import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_runSessionImportConformance } from "@get-bb/plugin-sdk/provider-bridge/testing";
import codexHostEntry from "./host.js";
import {
  discoverCodexSessionSources,
  listCodexSessions,
  readCodexSessionHistory,
} from "./native-session-import.js";

describe("codex native session import", () => {
  let root: string;
  let homeDir: string;
  let codexHome: string;
  let extraCodexHome: string;
  let projectDir: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "bb-codex-import-")));
    homeDir = path.join(root, "home");
    codexHome = path.join(homeDir, ".codex");
    extraCodexHome = path.join(homeDir, ".codex-work");
    projectDir = path.join(root, "repo-alpha");
    mkdirSync(path.join(codexHome, "sessions", "2026", "04"), {
      recursive: true,
    });
    mkdirSync(path.join(extraCodexHome, "sessions"), { recursive: true });
    mkdirSync(projectDir, { recursive: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  function createStateDb(dir: string): DatabaseSync {
    const db = new DatabaseSync(path.join(dir, "state_5.sqlite"));
    db.exec(`
      CREATE TABLE threads (
        id TEXT PRIMARY KEY,
        rollout_path TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        source TEXT NOT NULL,
        cwd TEXT NOT NULL,
        title TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        memory_mode TEXT NOT NULL DEFAULT 'enabled'
      );
    `);
    return db;
  }

  it("discovers default and sibling codex homes", async () => {
    writeFileSync(path.join(codexHome, "session_index.jsonl"), "");
    writeFileSync(path.join(extraCodexHome, "history.jsonl"), "");

    const result = await discoverCodexSessionSources(codexHome, homeDir);

    expect(result.supported).toBe(true);
    expect(result.sources.map((s) => s.path)).toEqual([
      codexHome,
      extraCodexHome,
    ]);
    expect(result.sources[0]?.configured).toBe(true);
    expect(result.sources[0]?.hasNames).toBe(true);
    expect(result.sources[1]?.configured).toBe(false);
  });

  it("lists active and archived threads, filters subagents, and enriches titles and project groups", async () => {
    const activeRollout = path.join(
      codexHome,
      "sessions",
      "2026",
      "04",
      "rollout-active.jsonl",
    );
    const archivedRollout = path.join(
      codexHome,
      "sessions",
      "2026",
      "04",
      "rollout-archived.jsonl",
    );
    writeFileSync(activeRollout, "");
    writeFileSync(archivedRollout, "");

    writeFileSync(
      path.join(codexHome, "session_index.jsonl"),
      `${JSON.stringify({ id: "019a0000-0000-7000-8000-000000000001", thread_name: "Renamed Thread" })}\n`,
    );
    writeFileSync(
      path.join(codexHome, ".codex-global-state.json"),
      JSON.stringify({
        "project-order": ["proj-other", "proj-alpha"],
        "local-projects": {
          "proj-alpha": {
            id: "proj-alpha",
            name: "Alpha Workspace",
            rootPaths: [projectDir],
          },
        },
      }),
    );

    const db = createStateDb(codexHome);
    const insert = db.prepare(
      "INSERT INTO threads (id, rollout_path, created_at, updated_at, source, cwd, title, archived, memory_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    insert.run(
      "019a0000-0000-7000-8000-000000000001",
      activeRollout,
      1770000000,
      1770001000,
      "cli",
      projectDir,
      "Original Title",
      0,
      "enabled",
    );
    insert.run(
      "019a0000-0000-7000-8000-000000000002",
      activeRollout,
      1770000000,
      1770002000,
      JSON.stringify({ subagent: "worker" }),
      projectDir,
      "Subagent Thread",
      0,
      "enabled",
    );
    insert.run(
      "019a0000-0000-7000-8000-000000000003",
      archivedRollout,
      1770000000,
      1770003000,
      "vscode",
      projectDir,
      "Archived Conversation",
      1,
      "enabled",
    );
    db.close();

    const combined = await listCodexSessions({
      home: codexHome,
    });
    expect(combined.available).toBe(true);
    expect(combined.sessions.map((entry) => entry.sessionId)).toEqual([
      "019a0000-0000-7000-8000-000000000003",
      "019a0000-0000-7000-8000-000000000001",
    ]);
    expect(combined.sessions[1]).toMatchObject({
      sessionId: "019a0000-0000-7000-8000-000000000001",
      cwd: projectDir,
      title: "Renamed Thread",
      nativeProject: {
        id: "proj-alpha",
        name: "Alpha Workspace",
        position: 1,
      },
    });
  });

  it("reads zstd-compressed rollout transcripts with turns, commands, reasoning, and rollbacks", async () => {
    const sessionId = "019a0000-0000-7000-8000-000000000099";
    const rolloutPath = path.join(
      codexHome,
      "sessions",
      "2026",
      "04",
      `rollout-${sessionId}.jsonl.zst`,
    );

    const records = [
      {
        timestamp: "2026-04-01T10:00:00.000Z",
        type: "session_meta",
        payload: { id: sessionId, cwd: projectDir },
      },
      {
        timestamp: "2026-04-01T10:00:01.000Z",
        type: "event_msg",
        payload: { type: "task_started", turn_id: "turn_1" },
      },
      {
        timestamp: "2026-04-01T10:00:02.000Z",
        type: "event_msg",
        payload: { type: "user_message", message: "Inspect repo status" },
      },
      {
        timestamp: "2026-04-01T10:00:03.000Z",
        type: "event_msg",
        payload: {
          type: "item_completed",
          turn_id: "turn_1",
          item: {
            id: "cmd_1",
            type: "CommandExecution",
            command: "git status",
            cwd: projectDir,
            status: "completed",
            aggregated_output: "On branch main",
            exit_code: 0,
            duration: { secs: 1, nanos: 250_000_000 },
          },
        },
      },
      {
        timestamp: "2026-04-01T10:00:04.000Z",
        type: "event_msg",
        payload: { type: "agent_reasoning", text: "Branch is clean." },
      },
      {
        timestamp: "2026-04-01T10:00:05.000Z",
        type: "event_msg",
        payload: { type: "agent_message", message: "Everything is clean." },
      },
      {
        timestamp: "2026-04-01T10:00:06.000Z",
        type: "event_msg",
        payload: { type: "task_complete", turn_id: "turn_1" },
      },
      {
        timestamp: "2026-04-01T10:01:00.000Z",
        type: "event_msg",
        payload: { type: "task_started", turn_id: "turn_2" },
      },
      {
        timestamp: "2026-04-01T10:01:01.000Z",
        type: "event_msg",
        payload: { type: "user_message", message: "Oops undo this" },
      },
      {
        timestamp: "2026-04-01T10:01:02.000Z",
        type: "event_msg",
        payload: { type: "thread_rolled_back", num_turns: 1 },
      },
    ];

    const compressed = zstdCompressSync(
      Buffer.from(`${records.map((r) => JSON.stringify(r)).join("\n")}\n`),
    );
    writeFileSync(rolloutPath, compressed);

    const db = createStateDb(codexHome);
    db.prepare(
      "INSERT INTO threads (id, rollout_path, created_at, updated_at, source, cwd, title, archived, memory_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      sessionId,
      rolloutPath,
      1775037600,
      1775037662,
      "cli",
      projectDir,
      "Repo inspection",
      0,
      "enabled",
    );
    db.close();

    const transcript = await readCodexSessionHistory({
      home: codexHome,
      sessionId,
      cwd: projectDir,
    });

    expect(transcript.sessionId).toBe(sessionId);
    expect(transcript.cwd).toBe(projectDir);
    expect(transcript.title).toBe("Repo inspection");
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.status).toBe("completed");
    expect(transcript.turns[0]?.items.map((item) => item.type)).toEqual([
      "userMessage",
      "commandExecution",
      "reasoning",
      "agentMessage",
    ]);
    expect(transcript.turns[0]?.items[1]).toMatchObject({
      type: "commandExecution",
      command: "git status",
      exitCode: 0,
      durationMs: 1250,
    });

    vi.stubEnv("CODEX_HOME", codexHome);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: codexHostEntry,
      providerId: "codex",
      expectedSessionId: sessionId,
      storeRootDir: codexHome,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });
});
