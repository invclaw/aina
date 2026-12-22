import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveAntigravitySessionAppDataDirArgs } from "./antigravity-session-store.js";

const SESSION_A = "60b2f40e-fdd6-47df-af09-e25b84d36b91";
const SESSION_B = "3759de08-7b1a-4d6a-bb30-f223177a4acb";

describe("resolveAntigravitySessionAppDataDirArgs", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs
        .splice(0)
        .map((dir) => rm(dir, { recursive: true, force: true })),
    );
  });

  async function createGeminiRoot(): Promise<{
    homeDir: string;
    geminiRoot: string;
  }> {
    const homeDir = await mkdtemp(path.join(os.tmpdir(), "bb-agy-store-"));
    tempDirs.push(homeDir);
    const geminiRoot = path.join(homeDir, ".gemini");
    await mkdir(geminiRoot, { recursive: true });
    return { homeDir, geminiRoot };
  }

  async function writeConvDb(
    geminiRoot: string,
    store: string,
    sessionId: string,
    mtimeSec: number,
    walMtimeSec?: number,
  ): Promise<void> {
    const convDir = path.join(geminiRoot, store, "conversations");
    await mkdir(convDir, { recursive: true });
    const dbPath = path.join(convDir, `${sessionId}.db`);
    await writeFile(dbPath, "sqlite-placeholder", "utf8");
    await utimes(dbPath, mtimeSec, mtimeSec);
    if (walMtimeSec !== undefined) {
      const walPath = `${dbPath}-wal`;
      await writeFile(walPath, "wal-placeholder", "utf8");
      await utimes(walPath, walMtimeSec, walMtimeSec);
    }
  }

  it("returns no extra flags when sessionId is absent, invalid, or only in default antigravity-cli", async () => {
    const { homeDir, geminiRoot } = await createGeminiRoot();
    await writeConvDb(geminiRoot, "antigravity-cli", SESSION_A, 1_700_000_000);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: undefined,
      }),
    ).toEqual([]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: "../escape",
      }),
    ).toEqual([]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: SESSION_A,
      }),
    ).toEqual([]);
  });

  it("passes --app-data-dir for sessions stored in Antigravity Desktop or IDE", async () => {
    const { homeDir, geminiRoot } = await createGeminiRoot();
    await writeConvDb(geminiRoot, "antigravity", SESSION_A, 1_700_000_100);
    await writeConvDb(geminiRoot, "antigravity-ide", SESSION_B, 1_700_000_100);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: SESSION_A,
      }),
    ).toEqual(["--app-data-dir", "antigravity"]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: SESSION_B,
      }),
    ).toEqual(["--app-data-dir", "antigravity-ide"]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: [],
        env: { HOME: homeDir },
        sessionId: `native:${SESSION_A}`,
      }),
    ).toEqual(["--app-data-dir", "antigravity"]);
  });

  it("chooses the freshest store when the same session exists in multiple stores, accounting for WAL updates", async () => {
    const { homeDir, geminiRoot } = await createGeminiRoot();
    await writeConvDb(geminiRoot, "antigravity-ide", SESSION_A, 1_700_000_200);
    await writeConvDb(
      geminiRoot,
      "antigravity",
      SESSION_A,
      1_700_000_100,
      1_700_000_500,
    );

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir },
        sessionId: SESSION_A,
      }),
    ).toEqual(["--app-data-dir", "antigravity"]);
  });

  it("respects explicit --app-data-dir flags and custom GEMINI_DIR / --gemini-dir roots", async () => {
    const { homeDir } = await createGeminiRoot();
    const customRoot = path.join(homeDir, "custom-gemini");
    await writeConvDb(customRoot, "antigravity", SESSION_A, 1_700_000_100);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp", "--app-data-dir", "antigravity-cli"],
        env: { HOME: homeDir, GEMINI_DIR: customRoot },
        sessionId: SESSION_A,
      }),
    ).toEqual([]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp", "--app_data_dir=antigravity-cli"],
        env: { HOME: homeDir, GEMINI_DIR: customRoot },
        sessionId: SESSION_A,
      }),
    ).toEqual([]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp"],
        env: { HOME: homeDir, GEMINI_DIR: customRoot },
        sessionId: SESSION_A,
      }),
    ).toEqual(["--app-data-dir", "antigravity"]);

    expect(
      await resolveAntigravitySessionAppDataDirArgs({
        launchArgs: ["acp", `--gemini-dir=${customRoot}`],
        env: { HOME: homeDir },
        sessionId: SESSION_A,
      }),
    ).toEqual(["--app-data-dir", "antigravity"]);
  });
});
