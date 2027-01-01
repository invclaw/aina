import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { experimental_runSessionImportConformance } from "@get-bb/plugin-sdk/provider-bridge/testing";
import acpHostEntry from "./host.js";
import {
  listAcpSessions,
  listAcpSessionSources,
  readAcpSessionTranscript,
} from "./native-session-import.js";

function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let n = BigInt(value);
  do {
    let byte = Number(n & 127n);
    n >>= 7n;
    if (n > 0n) byte |= 128;
    bytes.push(byte);
  } while (n > 0n);
  return Buffer.from(bytes);
}

function encodeBytesField(fieldNumber: number, payload: Buffer): Buffer {
  return Buffer.concat([
    encodeVarint((fieldNumber << 3) | 2),
    encodeVarint(payload.length),
    payload,
  ]);
}

function encodeStringField(fieldNumber: number, text: string): Buffer {
  return encodeBytesField(fieldNumber, Buffer.from(text, "utf8"));
}

function encodeVarintField(fieldNumber: number, value: number): Buffer {
  return Buffer.concat([
    encodeVarint((fieldNumber << 3) | 0),
    encodeVarint(value),
  ]);
}

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

describe("acp native session import (cursor & codebuddy)", () => {
  let root: string;
  let cursorDir: string;
  let codebuddyDir: string;
  let projectDir: string;

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "bb-acp-import-"));
    cursorDir = path.join(root, ".cursor");
    codebuddyDir = path.join(root, ".codebuddy");
    projectDir = path.join(root, "repo-acp");
    mkdirSync(path.join(cursorDir, "acp-sessions"), { recursive: true });
    mkdirSync(path.join(codebuddyDir, "projects", "repo-acp"), {
      recursive: true,
    });
    mkdirSync(path.join(codebuddyDir, "blobs"), { recursive: true });
    mkdirSync(projectDir, { recursive: true });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("returns unsupported for unrelated ACP providers", async () => {
    const sources = await listAcpSessionSources({
      providerId: "acp-grok",
      env: {},
    });
    expect(sources).toEqual({ supported: false, sources: [] });
  });

  it("lists and decodes Cursor acp-sessions store.db protobuf conversations", async () => {
    const emptyId = "00000000-0000-4000-8000-000000000001";
    mkdirSync(path.join(cursorDir, "acp-sessions", emptyId), {
      recursive: true,
    });
    writeFileSync(
      path.join(cursorDir, "acp-sessions", emptyId, "meta.json"),
      JSON.stringify({ schemaVersion: 1, cwd: projectDir }),
    );

    const sessionId = "11111111-1111-4111-8111-111111111111";
    const sessionDir = path.join(cursorDir, "acp-sessions", sessionId);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "meta.json"),
      JSON.stringify({ schemaVersion: 1, cwd: projectDir }),
    );

    const blobs = new Map<string, Buffer>();
    const putBlob = (data: Buffer): Buffer => {
      const id = sha256Hex(data);
      blobs.set(id, data);
      return Buffer.from(id, "hex");
    };

    const userBlob = putBlob(
      Buffer.concat([
        encodeStringField(1, "Fix the linter warning"),
        encodeStringField(2, "user_msg_1"),
        encodeVarintField(25, 1775000000000),
      ]),
    );
    const thinkingStep = putBlob(
      encodeBytesField(3, encodeStringField(1, "Checking the rule")),
    );
    const toolBody = Buffer.concat([
      encodeBytesField(1, encodeStringField(1, "src/index.ts")),
      encodeBytesField(2, encodeBytesField(1, Buffer.from("ok"))),
      encodeStringField(3, "const x = 1;"),
    ]);
    const toolCall = Buffer.concat([
      encodeBytesField(8, toolBody),
      encodeStringField(57, "tool_read_1"),
    ]);
    const toolStep = putBlob(encodeBytesField(2, toolCall));
    const assistantStep = putBlob(
      encodeBytesField(1, encodeStringField(1, "Fixed the warning.")),
    );
    const agentTurn = Buffer.concat([
      encodeBytesField(1, userBlob),
      encodeBytesField(2, thinkingStep),
      encodeBytesField(2, toolStep),
      encodeBytesField(2, assistantStep),
      encodeStringField(3, "turn_cursor_1"),
    ]);
    const turnBlob = putBlob(encodeBytesField(1, agentTurn));
    const rootBlob = putBlob(encodeBytesField(8, turnBlob));
    const latestRootBlobId = rootBlob.toString("hex");

    const db = new DatabaseSync(path.join(sessionDir, "store.db"));
    db.exec(
      "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB NOT NULL);",
    );
    const metaPayload = Buffer.from(
      JSON.stringify({
        agentId: sessionId,
        latestRootBlobId,
        name: "Lint Fix Session",
        createdAt: 1775000000000,
      }),
      "utf8",
    ).toString("hex");
    db.prepare("INSERT INTO meta (key, value) VALUES ('0', ?)").run(
      metaPayload,
    );
    const insertBlob = db.prepare("INSERT INTO blobs (id, data) VALUES (?, ?)");
    for (const [id, data] of blobs) {
      insertBlob.run(id, data);
    }
    db.close();

    const env = { CURSOR_CONFIG_DIR: cursorDir };
    const sources = await listAcpSessionSources({
      providerId: "acp-cursor-sdk",
      env,
    });
    expect(sources.supported).toBe(true);
    expect(sources.sources).toHaveLength(1);

    const listed = await listAcpSessions({
      providerId: "acp-cursor-sdk",
      env,
    });
    expect(listed.available).toBe(true);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]).toMatchObject({
      sessionId,
      cwd: projectDir,
      title: "Lint Fix Session",
    });

    const transcript = await readAcpSessionTranscript({
      providerId: "acp-cursor-sdk",
      env,
      sessionId,
      cwd: projectDir,
    });
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.status).toBe("completed");
    expect(transcript.turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "user_msg_1",
        content: [{ type: "text", text: "Fix the linter warning" }],
      },
      {
        type: "reasoning",
        id: thinkingStep.toString("hex"),
        summary: [],
        content: ["Checking the rule"],
      },
      {
        type: "toolCall",
        id: "tool_read_1",
        server: "cursor",
        tool: "read",
        arguments: { input: "src/index.ts" },
        status: "completed",
        result: { content: [{ type: "text", text: "const x = 1;" }] },
      },
      {
        type: "agentMessage",
        id: assistantStep.toString("hex"),
        text: "Fixed the warning.",
      },
    ]);

    vi.stubEnv("CURSOR_CONFIG_DIR", cursorDir);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: acpHostEntry,
      providerId: "acp-cursor-sdk",
      expectedSessionId: sessionId,
      storeRootDir: cursorDir,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });

  it("lists and reads CodeBuddy CLI JSONL sessions with SHA-256 verified image blobs and branch rewind", async () => {
    const sessionId = "22222222-2222-4222-8222-222222222222";
    const imgBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const imgHash = sha256Hex(imgBytes);
    writeFileSync(path.join(codebuddyDir, "blobs", `${imgHash}.png`), imgBytes);

    const rows = [
      {
        type: "session-meta",
        sessionId,
        cwd: projectDir,
        timestamp: "2026-04-02T08:00:00.000Z",
      },
      {
        type: "message",
        id: "cb_1",
        parentId: null,
        role: "user",
        cwd: projectDir,
        timestamp: "2026-04-02T08:00:01.000Z",
        content: [
          { type: "input_text", text: "Review this screenshot" },
          {
            type: "image_blob_ref",
            blob_id: imgHash,
            mime: "image/png",
            blob_path: `${imgHash}.png`,
          },
        ],
      },
      {
        type: "message",
        id: "cb_rewound",
        parentId: "cb_1",
        role: "assistant",
        content: [{ type: "output_text", text: "Rewound branch" }],
      },
      {
        type: "function_call",
        id: "cb_2",
        parentId: "cb_1",
        call_id: "fc_1",
        name: "search_files",
        arguments: '{"pattern":"*.ts"}',
      },
      {
        type: "function_call_output",
        id: "cb_3",
        parentId: "cb_2",
        call_id: "fc_1",
        output: "src/app.ts",
      },
      {
        type: "message",
        id: "cb_4",
        parentId: "cb_3",
        role: "assistant",
        content: [{ type: "output_text", text: "Looks good!" }],
      },
      {
        type: "custom-title",
        customTitle: "Screenshot Review",
      },
    ];
    writeFileSync(
      path.join(codebuddyDir, "projects", "repo-acp", `${sessionId}.jsonl`),
      `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`,
    );

    const env = { CODEBUDDY_CONFIG_DIR: codebuddyDir };
    const sources = await listAcpSessionSources({
      providerId: "acp-codebuddy-code",
      env,
    });
    expect(sources.supported).toBe(true);
    expect(sources.sources).toHaveLength(1);

    const listed = await listAcpSessions({
      providerId: "acp-codebuddy-code",
      env,
    });
    expect(listed.available).toBe(true);
    expect(listed.sessions).toHaveLength(1);
    expect(listed.sessions[0]).toMatchObject({
      sessionId,
      cwd: projectDir,
      title: "Screenshot Review",
    });

    const transcript = await readAcpSessionTranscript({
      providerId: "acp-codebuddy-code",
      env,
      sessionId,
      cwd: projectDir,
    });
    expect(transcript.turns).toHaveLength(1);
    expect(transcript.turns[0]?.items).toEqual([
      {
        type: "userMessage",
        id: "cb_1",
        content: [
          { type: "text", text: "Review this screenshot" },
          {
            type: "image",
            url: `data:image/png;base64,${imgBytes.toString("base64")}`,
          },
        ],
      },
      {
        type: "toolCall",
        id: "fc_1",
        server: "codebuddy",
        tool: "search_files",
        arguments: { pattern: "*.ts" },
        status: "completed",
        result: { content: [{ type: "text", text: "src/app.ts" }] },
      },
      {
        type: "agentMessage",
        id: "cb_4:0",
        text: "Looks good!",
      },
    ]);

    vi.stubEnv("CODEBUDDY_CONFIG_DIR", codebuddyDir);
    const conformance = await experimental_runSessionImportConformance({
      hostEntry: acpHostEntry,
      providerId: "acp-codebuddy-code",
      expectedSessionId: sessionId,
      storeRootDir: codebuddyDir,
    });
    expect(conformance.results).toEqual(
      conformance.results.map((entry) => ({ id: entry.id, status: "pass" })),
    );
    expect(conformance.passed).toBe(true);
  });
});
