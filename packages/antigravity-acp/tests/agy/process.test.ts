import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  discoverModels,
  extraArgsFromEnv,
  normalizeExitCode,
  runNonInteractivePrompt,
  spawnAgyAcp,
} from "../../src/agy/process";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("agy/process.ts", () => {
  afterEach(() => {
    delete process.env.AGY_EXTRA_ARGS;
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("normalizeExitCode()", () => {
    it("returns numeric exit codes directly and maps signals to 128 + signum", () => {
      expect(normalizeExitCode(0, null)).toBe(0);
      expect(normalizeExitCode(7, null)).toBe(7);
      expect(normalizeExitCode(null, "SIGINT")).toBe(
        128 + os.constants.signals.SIGINT,
      );
      expect(normalizeExitCode(null, null)).toBe(1);
    });
  });

  describe.skipIf(process.platform === "win32")("discoverModels()", () => {
    it("should return model ids on success (exit code 0)", async () => {
      const dir = makeTempDir("agy-proc-models-");
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
[ "$1" = "models" ] || exit 2
printf 'model-1\\nmodel-2\\n  model-3  \\n\\n'
`,
        { mode: 0o755 },
      );

      const models = await discoverModels(binary);
      expect(models).toEqual([
        { value: "model-1", name: "model-1" },
        { value: "model-2", name: "model-2" },
        { value: "model-3", name: "model-3" },
      ]);
    });

    it("should return empty array on non-zero exit code", async () => {
      const dir = makeTempDir("agy-proc-fail-");
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
printf 'model-1\\nmodel-2\\n'
exit 1
`,
        { mode: 0o755 },
      );

      const models = await discoverModels(binary);
      expect(models).toEqual([]);
    });

    it("should return empty array when binary does not exist (ENOENT)", async () => {
      const dir = makeTempDir("agy-proc-missing-");
      const models = await discoverModels(path.join(dir, "nonexistent-agy"));
      expect(models).toEqual([]);
    });
  });

  describe.skipIf(process.platform === "win32")("spawnAgyAcp()", () => {
    it("spawns `acp` with extraArgs and reports exit code cleanly", async () => {
      const dir = makeTempDir("agy-spawn-acp-");
      const argsFile = path.join(dir, "args.txt");
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
printf '%s\\n' "$@" > ${JSON.stringify(argsFile)}
exit 0
`,
        { mode: 0o755 },
      );
      const proc = spawnAgyAcp(binary, dir, { PATH: "/usr/bin:/bin" }, [
        "--dangerously-skip-permissions",
      ]);
      expect(await proc.exited).toBe(0);
      expect(fs.readFileSync(argsFile, "utf8").trim().split("\n")).toEqual([
        "acp",
        "--dangerously-skip-permissions",
      ]);
    });

    it("surfaces async ENOENT through spawnFailed without throwing synchronously", async () => {
      const dir = makeTempDir("agy-spawn-acp-enoent-");
      const proc = spawnAgyAcp(path.join(dir, "missing-agy"), dir, {});
      await expect(proc.spawnFailed).rejects.toThrow(/ENOENT/);
      expect(proc.getSpawnError()?.message).toMatch(/ENOENT/);
    });
  });

  describe.skipIf(process.platform === "win32")(
    "runNonInteractivePrompt()",
    () => {
      it("returns trimmed stdout on exit 0 and empty string on failure", async () => {
        const dir = makeTempDir("agy-prompt-nonint-");
        const binary = path.join(dir, "agy");
        fs.writeFileSync(
          binary,
          `#!/bin/sh
[ "$1" = "-p" ] && printf '  usage ok: %s  \\n' "$2"
`,
          { mode: 0o755 },
        );
        expect(await runNonInteractivePrompt(binary, "/usage", dir)).toBe(
          "usage ok: /usage",
        );
        expect(
          await runNonInteractivePrompt(
            path.join(dir, "missing"),
            "/usage",
            dir,
          ),
        ).toBe("");
      });
    },
  );

  describe("extraArgsFromEnv()", () => {
    it("should return empty array if env is not set", () => {
      expect(extraArgsFromEnv()).toEqual([]);
    });

    it("should securely split shell variables with irregular spacing", () => {
      process.env.AGY_EXTRA_ARGS = "  --foo   bar   --baz\t qux \n ";
      expect(extraArgsFromEnv()).toEqual(["--foo", "bar", "--baz", "qux"]);
    });
  });
});
