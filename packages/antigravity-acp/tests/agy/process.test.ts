import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { text as readStreamText } from "node:stream/consumers";
import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_PROMPT_ARG_LENGTH,
  buildAgyArgs,
  discoverModels,
  extraArgsFromEnv,
  normalizeExitCode,
  preparePromptArg,
  runNonInteractivePrompt,
  spawnAgy,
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

  describe("buildAgyArgs()", () => {
    it("should build basic args with default accept-edits mode", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "-p",
        "hello",
      ]);
    });

    it("should add additionalDirs", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        additionalDirs: ["/dir1", "/dir2"],
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--add-dir",
        "/dir1",
        "--add-dir",
        "/dir2",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "-p",
        "hello",
      ]);
    });

    it("should add extraArgs at the end to allow overriding preceding flags", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        extraArgs: ["--foo", "bar"],
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "--foo",
        "bar",
        "-p",
        "hello",
      ]);
    });

    it("should allow extraArgs to override print-timeout or other options", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        extraArgs: ["--print-timeout", "10m"],
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "--print-timeout",
        "10m",
        "-p",
        "hello",
      ]);
    });

    it("should add conversationId and modelId", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: "conv-1",
        modelId: "model-1",
        permissionMode: null,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--conversation",
        "conv-1",
        "--model",
        "model-1",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "-p",
        "hello",
      ]);
    });

    it("should set --mode plan when permissionMode is plan", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: "plan",
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--mode",
        "plan",
        "--dangerously-skip-permissions",
        "--print-timeout",
        "0",
        "-p",
        "hello",
      ]);
    });

    it("should add --sandbox when sandbox is true", () => {
      const args = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: null,
        sandbox: true,
        prompt: "hello",
      });
      expect(args).toEqual([
        "--add-dir",
        "/cwd",
        "--mode",
        "accept-edits",
        "--dangerously-skip-permissions",
        "--sandbox",
        "--print-timeout",
        "0",
        "-p",
        "hello",
      ]);
    });

    it("should omit --sandbox when sandbox is false or omitted", () => {
      const argsFalse = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: null,
        sandbox: false,
        prompt: "hello",
      });
      expect(argsFalse).not.toContain("--sandbox");

      const argsOmitted = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(argsOmitted).not.toContain("--sandbox");
    });

    it("should always skip permissions regardless of mode", () => {
      const argsPlan = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: "plan",
        prompt: "hello",
      });
      expect(argsPlan).toContain("--dangerously-skip-permissions");

      const argsDefault = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: "default",
        prompt: "hello",
      });
      expect(argsDefault).toContain("--dangerously-skip-permissions");

      const argsNullMode = buildAgyArgs({
        workingDir: "/cwd",
        conversationId: null,
        modelId: null,
        permissionMode: null,
        prompt: "hello",
      });
      expect(argsNullMode).toContain("--dangerously-skip-permissions");
    });
  });

  describe.skipIf(process.platform === "win32")("spawnAgy()", () => {
    it("captures stderr, runs in requested cwd, and passes explicit env without leaking host env", async () => {
      const dir = makeTempDir("agy-spawn-test-");
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
printf 'cwd=%s|args=%s|home=%s|leak=%s' "$(pwd)" "$*" "$HOME" "$HOST_ONLY_LEAK_CHECK" >&2
`,
        { mode: 0o755 },
      );

      process.env.HOST_ONLY_LEAK_CHECK = "leaked";
      try {
        const child = spawnAgy(binary, ["-p", "hi"], dir, {
          HOME: "/isolated/home",
          AGY_BIN: binary,
          PATH: "/usr/bin:/bin",
        });
        const stderr = child.stderr ? await readStreamText(child.stderr) : "";
        expect(await child.exited).toBe(0);
        expect(stderr).toBe(
          `cwd=${fs.realpathSync(dir)}|args=-p hi|home=/isolated/home|leak=`,
        );
      } finally {
        delete process.env.HOST_ONLY_LEAK_CHECK;
      }
    });

    it("normalizes SIGINT termination to 130", async () => {
      const dir = makeTempDir("agy-signal-test-");
      const binary = path.join(dir, "agy");
      fs.writeFileSync(
        binary,
        `#!/bin/sh
echo ready >&2
exec ${JSON.stringify(process.execPath)} -e "setInterval(() => {}, 1000)"
`,
        { mode: 0o755 },
      );

      const child = spawnAgy(binary, [], dir);
      await new Promise<void>((resolve) => {
        child.stderr?.once("data", () => resolve());
      });
      child.kill("SIGINT");
      expect(await child.exited).toBe(128 + os.constants.signals.SIGINT);
    });

    it("rejects exited on async ENOENT without emitting unhandled error", async () => {
      const dir = makeTempDir("agy-spawn-enoent-");
      const child = spawnAgy(path.join(dir, "does-not-exist"), [], dir);
      await expect(child.exited).rejects.toThrow(/ENOENT/);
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

  describe("preparePromptArg()", () => {
    it("should keep normal prompts unchanged", () => {
      const res = preparePromptArg("short prompt");
      expect(res.promptArg).toBe("short prompt");
      expect(res.tempFilePath).toBeUndefined();
    });

    it("should offload oversized prompts to a temporary file", () => {
      const huge = "A".repeat(MAX_PROMPT_ARG_LENGTH + 100);
      const res = preparePromptArg(huge, "test-session");
      expect(res.tempFilePath).toBeDefined();
      expect(res.promptArg).toContain("Please read the prompt and context in");
      expect(res.promptArg).toContain(res.tempFilePath!);

      const content = fs.readFileSync(res.tempFilePath!, "utf-8");
      expect(content).toBe(huge);

      fs.unlinkSync(res.tempFilePath!);
    });
  });
});
