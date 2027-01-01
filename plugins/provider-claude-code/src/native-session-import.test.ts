import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SessionMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_runSessionImportConformance } from "@get-bb/plugin-sdk/provider-bridge/testing";
import claudeHostEntry from "./host.js";
import {
  listClaudeSessions,
  listClaudeSessionSources,
  projectClaudeSessionMessages,
  readClaudeSessionTranscript,
} from "./native-session-import.js";

describe("claude code native session import", () => {
  let root: string;
  let configDir: string;
  let projectDir: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "bb-claude-import-"));
    configDir = path.join(root, ".claude");
    projectDir = path.join(root, "workspace-app");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(projectDir, { recursive: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("projects user, assistant, thinking, tool calls, and filters subagent rows", () => {
    const rows: SessionMessage[] = [
      {
        type: "user",
        uuid: "u_1",
        session_id: "sess_1",
        parent_tool_use_id: null,
        parent_agent_id: null,
        message: {
          role: "user",
          content: [
            { type: "text", text: "Check package.json" },
            {
              type: "image",
              source: {
                type: "base64",
                media_type: "image/png",
                data: "iVBORw0KGgo=",
              },
            },
          ],
        },
      },
      {
        type: "assistant",
        uuid: "sub_1",
        session_id: "sess_1",
        parent_tool_use_id: "tool_parent",
        parent_agent_id: null,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Ignored subagent message" }],
        },
      },
      {
        type: "assistant",
        uuid: "a_1",
        session_id: "sess_1",
        parent_tool_use_id: null,
        parent_agent_id: null,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "Need to inspect package.json" },
            {
              type: "tool_use",
              id: "tu_1",
              name: "Read",
              input: { file_path: "package.json" },
            },
          ],
        },
      },
      {
        type: "user",
        uuid: "tr_1",
        session_id: "sess_1",
        parent_tool_use_id: null,
        parent_agent_id: null,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "tu_1",
              content: '{"name":"demo"}',
              is_error: false,
            },
          ],
        },
      },
      {
        type: "assistant",
        uuid: "a_2",
        session_id: "sess_1",
        parent_tool_use_id: null,
        parent_agent_id: null,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "The package is named demo." }],
        },
      },
    ];

    const turns = projectClaudeSessionMessages(rows);
    expect(turns).toHaveLength(1);
    expect(turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "u_1",
        content: [
          { type: "text", text: "Check package.json" },
          { type: "image", url: "data:image/png;base64,iVBORw0KGgo=" },
        ],
      },
      {
        type: "reasoning",
        id: "a_1:0",
        summary: [],
        content: ["Need to inspect package.json"],
      },
      {
        type: "toolCall",
        id: "tu_1",
        server: "claude-code",
        tool: "Read",
        arguments: { file_path: "package.json" },
        status: "completed",
        result: { content: [{ type: "text", text: '{"name":"demo"}' }] },
      },
      {
        type: "agentMessage",
        id: "a_2:0",
        text: "The package is named demo.",
      },
    ]);
  });

  it("discovers, lists, and reads a real Claude JSONL session from CLAUDE_CONFIG_DIR", async () => {
    const sessionId = "11111111-2222-4333-8444-555555555555";
    const encodedProject = projectDir.replace(/[^A-Za-z0-9]/g, "-");
    const projectStoreDir = path.join(configDir, "projects", encodedProject);
    mkdirSync(projectStoreDir, { recursive: true });

    const lines = [
      {
        type: "user",
        uuid: "00000000-0000-4000-8000-000000000001",
        parentUuid: null,
        sessionId,
        cwd: projectDir,
        timestamp: "2026-04-01T12:00:00.000Z",
        isSidechain: false,
        message: { role: "user", content: "Hello Claude" },
      },
      {
        type: "assistant",
        uuid: "00000000-0000-4000-8000-000000000002",
        parentUuid: "00000000-0000-4000-8000-000000000001",
        sessionId,
        cwd: projectDir,
        timestamp: "2026-04-01T12:00:02.000Z",
        isSidechain: false,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "Hi there!" }],
        },
      },
    ];
    writeFileSync(
      path.join(projectStoreDir, `${sessionId}.jsonl`),
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    );

    const sources = await listClaudeSessionSources({
      env: { CLAUDE_CONFIG_DIR: configDir },
    });
    expect(sources.supported).toBe(true);
    expect(sources.sources).toHaveLength(1);
    expect(sources.sources[0]?.path).toBe(configDir);

    const listed = await listClaudeSessions({
      env: { CLAUDE_CONFIG_DIR: configDir },
    });
    expect(listed.available).toBe(true);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]).toMatchObject({
      sessionId,
      cwd: projectDir,
      title: "Hello Claude",
    });

    const transcript = await readClaudeSessionTranscript({
      env: { CLAUDE_CONFIG_DIR: configDir },
      sessionId,
      cwd: projectDir,
    });
    expect(transcript.sessionId).toBe(sessionId);
    expect(transcript.cwd).toBe(projectDir);
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "00000000-0000-4000-8000-000000000001",
        content: [{ type: "text", text: "Hello Claude" }],
      },
      {
        type: "agentMessage",
        id: "00000000-0000-4000-8000-000000000002:0",
        text: "Hi there!",
      },
    ]);

    vi.stubEnv("CLAUDE_CONFIG_DIR", configDir);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: claudeHostEntry,
      providerId: "claude-code",
      expectedSessionId: sessionId,
      storeRootDir: configDir,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });
});
