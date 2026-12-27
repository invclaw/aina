import fs from "node:fs/promises";
import path from "node:path";
import os, { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  importClaudeCredentials,
  importCodexCredentials,
  parseCodexCredentials,
} from "./credentials.js";

function token(payload: object): string {
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
}

const temporaryDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    temporaryDirs
      .splice(0)
      .map((dir) => fs.rm(dir, { recursive: true, force: true })),
  );
});

describe("Codex credential import", () => {
  it("reads a linked auth file without changing the link or source", async () => {
    const dir = await fs.mkdtemp(path.join(tmpdir(), "bb-pool-credentials-"));
    temporaryDirs.push(dir);
    const source = path.join(dir, "disk-auth.json");
    const link = path.join(dir, "auth.json");
    const raw = JSON.stringify({
      tokens: {
        access_token: token({ exp: 2_000_000_000 }),
        refresh_token: "linked-refresh",
        account_id: "linked-account",
      },
    });
    await fs.writeFile(source, raw);
    await fs.symlink(source, link);
    expect(await importCodexCredentials(link)).toMatchObject({
      accountId: "linked-account",
      refreshToken: "linked-refresh",
    });
    vi.spyOn(os, "homedir").mockReturnValue(dir);
    expect(await importCodexCredentials("~/auth.json")).toMatchObject({
      accountId: "linked-account",
      refreshToken: "linked-refresh",
    });
    expect(await fs.readlink(link)).toBe(source);
    expect(await fs.readFile(source, "utf8")).toBe(raw);
  });

  it("rejects relative paths rather than resolving against the server working directory", async () => {
    await expect(importCodexCredentials("auth.json")).rejects.toThrow(
      "absolute path or start with ~/",
    );
  });

  it("reports missing, broken-link, and invalid files without exposing their contents", async () => {
    const dir = await fs.mkdtemp(path.join(tmpdir(), "bb-pool-credentials-"));
    temporaryDirs.push(dir);
    const missing = path.join(dir, "missing.json");
    const broken = path.join(dir, "broken.json");
    const invalid = path.join(dir, "invalid.json");
    await fs.symlink(missing, broken);
    await fs.writeFile(
      invalid,
      '{"tokens":{"access_token":"private-token","refresh_token":42}}',
    );
    for (const file of [missing, broken, invalid]) {
      await expect(importCodexCredentials(file)).rejects.toThrow(
        "Codex OAuth credentials were not found or usable at the specified auth file on the aina server host.",
      );
    }
  });
  it("reads account identity, email, token material, and access expiry", () => {
    const expiresAtSeconds = 2_000_000_000;
    expect(
      parseCodexCredentials(
        JSON.stringify({
          tokens: {
            access_token: token({ exp: expiresAtSeconds }),
            refresh_token: "refresh-token",
            account_id: "account-123",
            id_token: token({
              "https://api.openai.com/profile": { email: "codex@example.com" },
            }),
          },
          last_refresh: "2026-09-04T00:00:00Z",
        }),
      ),
    ).toEqual({
      accessToken: token({ exp: expiresAtSeconds }),
      refreshToken: "refresh-token",
      idToken: token({
        "https://api.openai.com/profile": { email: "codex@example.com" },
      }),
      accountId: "account-123",
      email: "codex@example.com",
      expiresAt: expiresAtSeconds * 1_000,
    });
  });

  it("rejects credentials that cannot identify the ChatGPT account", () => {
    expect(() =>
      parseCodexCredentials(
        JSON.stringify({
          tokens: {
            access_token: token({ exp: 2_000_000_000 }),
            refresh_token: "refresh-token",
          },
        }),
      ),
    ).toThrow("ChatGPT account id");
  });
});

const execHostFile = vi.hoisted(() => vi.fn());
vi.mock("@get-bb/plugin-sdk/process", () => ({
  experimental_execHostFile: execHostFile,
}));

describe("Claude credential import", () => {
  const platform = process.platform;
  const credentials = (accessToken: string) =>
    JSON.stringify({ claudeAiOauth: { accessToken, refreshToken: "refresh" } });

  beforeEach(async () => {
    const home = await fs.mkdtemp(path.join(tmpdir(), "bb-pool-claude-"));
    temporaryDirs.push(home);
    await fs.mkdir(path.join(home, ".claude"));
    await fs.writeFile(
      path.join(home, ".claude", ".credentials.json"),
      credentials("file"),
    );
    vi.spyOn(os, "homedir").mockReturnValue(home);
    Object.defineProperty(process, "platform", { value: "darwin" });
  });

  afterEach(() => {
    Object.defineProperty(process, "platform", { value: platform });
    vi.restoreAllMocks();
    execHostFile.mockReset();
  });

  it("prefers the user's Keychain credentials over the file", async () => {
    execHostFile.mockResolvedValueOnce({ stdout: credentials("keychain") });
    expect(await importClaudeCredentials()).toMatchObject({
      accessToken: "keychain",
    });
  });

  it("retries without the username after a non-zero exit", async () => {
    execHostFile
      .mockRejectedValueOnce(
        Object.assign(new Error("not found"), { code: 44 }),
      )
      .mockResolvedValueOnce({
        stdout: Buffer.from(credentials("service")).toString("hex"),
      });
    expect(await importClaudeCredentials()).toMatchObject({
      accessToken: "service",
    });
    expect(execHostFile).toHaveBeenNthCalledWith(
      1,
      "security",
      [
        "find-generic-password",
        "-s",
        "Claude Code-credentials",
        "-a",
        os.userInfo().username,
        "-w",
      ],
      { timeout: 10_000 },
    );
    expect(execHostFile).toHaveBeenNthCalledWith(
      2,
      "security",
      ["find-generic-password", "-s", "Claude Code-credentials", "-w"],
      { timeout: 10_000 },
    );
  });

  it.each([
    ["missing binary", { code: "ENOENT" }],
    ["timeout", { killed: true, signal: "SIGTERM" }],
  ] as const)(
    "falls back to the file on Keychain %s",
    async (reason, details) => {
      execHostFile.mockRejectedValue(Object.assign(new Error(reason), details));
      expect(await importClaudeCredentials()).toMatchObject({
        accessToken: "file",
      });
      expect(execHostFile).toHaveBeenCalledTimes(2);
    },
  );
});
