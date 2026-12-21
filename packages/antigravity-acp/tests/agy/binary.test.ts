import { afterEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as binaryModule from "../../src/agy/binary";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExec(filePath: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return filePath;
}

describe("agy binary resolution", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("removes private downloadedAgyPath export", () => {
    expect("downloadedAgyPath" in binaryModule).toBe(false);
  });

  test.skipIf(process.platform === "win32")(
    "resolves explicit AGY_BIN before PATH and ignores any private bin/agy copy",
    () => {
      const dir = makeTempDir("agy-binary-");
      const explicit = writeExec(path.join(dir, "explicit/agy"));
      const pathBin = path.join(dir, "path");
      writeExec(path.join(pathBin, "agy"));

      process.env.AGY_BIN = explicit;
      process.env.PATH = pathBin;

      expect(binaryModule.resolveAgyBinary()).toBe(explicit);
    },
  );

  test.skipIf(process.platform === "win32")(
    "resolves from PATH when AGY_BIN is unset",
    () => {
      const dir = makeTempDir("agy-binary-path-");
      const pathBin = path.join(dir, "path");
      const onPath = writeExec(path.join(pathBin, "agy"));

      delete process.env.AGY_BIN;
      process.env.PATH = pathBin;

      expect(binaryModule.resolveAgyBinary()).toBe(onPath);
    },
  );

  test.skipIf(process.platform === "win32")(
    "throws clearly when explicit AGY_BIN is invalid instead of falling back to PATH",
    () => {
      const dir = makeTempDir("agy-binary-invalid-");
      const pathBin = path.join(dir, "path");
      writeExec(path.join(pathBin, "agy"));

      const missing = path.join(dir, "missing-agy");
      process.env.AGY_BIN = missing;
      process.env.PATH = pathBin;

      expect(() => binaryModule.resolveAgyBinary()).toThrow(missing);
    },
  );

  test.skipIf(process.platform === "win32")(
    "throws clearly when agy is missing from PATH and AGY_BIN is unset",
    () => {
      const dir = makeTempDir("agy-binary-missing-path-");
      delete process.env.AGY_BIN;
      process.env.PATH = dir;

      expect(() => binaryModule.resolveAgyBinary()).toThrow(/PATH/);
    },
  );
});
