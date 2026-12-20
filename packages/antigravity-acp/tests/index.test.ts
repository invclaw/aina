import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildAntigravityAcp } from "../scripts/build.mjs";

describe("Root index.ts (CLI args & main logic)", () => {
  let workDir: string;
  let entryPath: string;

  beforeAll(async () => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-index-test-"));
    const built = await buildAntigravityAcp({ outDir: workDir });
    entryPath = built.entry;
  });

  afterAll(() => {
    if (workDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });

  test("should exit with 0 and print version for -v flag", () => {
    const res = spawnSync(process.execPath, [entryPath, "-v"], {
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("should exit with 0 and print version for --version flag", () => {
    const res = spawnSync(process.execPath, [entryPath, "--version"], {
      encoding: "utf8",
    });
    expect(res.status).toBe(0);
    expect(res.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("does not perform any private CLI download on startup", () => {
    const preload = path.join(workDir, "no-fetch-preload.mjs");
    fs.writeFileSync(
      preload,
      `globalThis.fetch = () => { console.error("UNEXPECTED_FETCH"); throw new Error("unexpected fetch"); };`,
    );
    const res = spawnSync(
      process.execPath,
      ["--import", preload, entryPath, "--version"],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: "/nonexistent" },
      },
    );
    expect(res.status).toBe(0);
    expect(res.stderr).not.toContain("UNEXPECTED_FETCH");
  });

  test("exits with status 1 and logs fatal error when AGY CLI is missing", () => {
    const res = spawnSync(process.execPath, [entryPath], {
      encoding: "utf8",
      env: {
        HOME: workDir,
        PATH: "/nonexistent",
      },
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/Official agy CLI was not found on PATH/i);
  });
});
