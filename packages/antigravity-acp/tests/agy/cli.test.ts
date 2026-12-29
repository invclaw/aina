import { fakeAgy } from "../agy-test-support";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  AGY_FULL_SUPPORT_BASELINE,
  formatAgyLoginCommand,
  meetsAgyBaseline,
  parseAgyVersion,
  probeAgyCapabilities,
  probeAgyCli,
  resolveAgyCli,
} from "../../src/agy/cli";
import { hookVersion } from "../../src/agy/hooks";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutable(filePath: string, body: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { mode: 0o755 });
  return filePath;
}

function fakeAgyScript(opts: {
  version: string;
  acpFork?: "default" | "checkpoint" | "checkpoint_false" | "none" | "fail";
  acpVersion?: string;
  models?: string[];
  modelsFail?: boolean;
  hooks?: "enabled" | "disabled" | "missing" | "fail" | "invalid_json";
  hookPath?: string;
  logFile?: string;
  envLogFile?: string;
}): string {
  const acpFork = opts.acpFork ?? "default";
  const acpVersion = opts.acpVersion ?? opts.version;
  const models = opts.models ?? ["gemini-3.6-flash-medium Gemini 3.6 Flash"];
  const hooks = opts.hooks ?? "enabled";
  const hookPath = opts.hookPath ?? "/tmp/hook";
  const logLine = opts.logFile
    ? `printf '%s|%s|%s\\n' "$0" "$HOME" "$*" >> ${JSON.stringify(opts.logFile)}`
    : "";
  const envLogLine = opts.envLogFile
    ? `printf '%s|%s|%s|%s\\n' "$HOME" "$AGY_BIN" "$ELECTRON_RUN_AS_NODE" "$BB_AGY_NODE" >> ${JSON.stringify(opts.envLogFile)}`
    : "";

  const acpHandler =
    acpFork === "fail"
      ? "exit 1"
      : acpFork === "none"
        ? `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{}}}}\\n' ${JSON.stringify(acpVersion)}`
        : acpFork === "checkpoint"
          ? `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{"_meta":{"cursor-acp/checkpoint":true}}}}}}\\n' ${JSON.stringify(acpVersion)}`
          : acpFork === "checkpoint_false"
            ? `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{"_meta":{"cursor-acp/checkpoint":false}}}}}}\\n' ${JSON.stringify(acpVersion)}`
            : `read -r _line; printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server","version":"%s"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n' ${JSON.stringify(acpVersion)}`;

  const modelsHandler = opts.modelsFail
    ? `echo "Not logged in" >&2; exit 1`
    : `printf '%s\\n' ${models.map((m) => JSON.stringify(m)).join(" ")}`;

  const hookHandler =
    hooks === "fail"
      ? `echo "plugin subsystem error" >&2; exit 1`
      : hooks === "invalid_json"
        ? `echo "not-json"`
        : hooks === "missing"
          ? `echo '[]'`
          : `printf '[{"name":"agy-acp-steer","enabled":%s,"path":"%s","hooks":["agy-acp-steer"]}]\\n' ${hooks === "enabled" ? "true" : "false"} ${JSON.stringify(hookPath)}`;

  return `#!/bin/sh
${logLine}
${envLogLine}
case "$1 $2" in
  "--version ") echo ${JSON.stringify(opts.version)};;
  "models ") ${modelsHandler};;
  "plugin list") ${hookHandler};;
  "acp ") ${acpHandler};;
  *) exit 1;;
esac
`;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("AGY version parsing and baseline comparison", () => {
  test("parses semver strings without a version whitelist", () => {
    expect(AGY_FULL_SUPPORT_BASELINE).toBe("1.5.28");
    expect(parseAgyVersion("1.5.28\n")?.normalized).toBe("1.5.28");
    expect(parseAgyVersion("agy version v1.6.1 (abc123)")?.normalized).toBe(
      "1.6.1",
    );
    expect(parseAgyVersion("2.0.0-rc.1")?.normalized).toBe("2.0.0-rc.1");
    expect(parseAgyVersion("unknown")).toBeNull();

    expect(meetsAgyBaseline("1.5.27")).toBe(false);
    expect(meetsAgyBaseline("1.5.28-beta.1")).toBe(false);
    expect(meetsAgyBaseline("1.5.28")).toBe(true);
    expect(meetsAgyBaseline("1.5.29")).toBe(true);
    expect(meetsAgyBaseline("1.6.1")).toBe(true);
    expect(meetsAgyBaseline("1.6.0-rc.1")).toBe(true);
    expect(meetsAgyBaseline("2.0.0")).toBe(true);
    expect(meetsAgyBaseline("9.99.0")).toBe(true);
    expect(meetsAgyBaseline("unknown")).toBe(false);
  });

  test("a spawned agy sees the scoped execution environment", async () => {
    const dir = makeTempDir("agy-env-");
    const home = path.join(dir, "home");
    fs.mkdirSync(home, { recursive: true });
    const envLogFile = path.join(dir, "env.log");
    const binary = await fakeAgy(dir, envLogFile);

    await probeAgyCli({
      env: {
        HOME: home,
        PATH: "/usr/bin:/bin",
        AGY_BIN: binary,
        ELECTRON_RUN_AS_NODE: "1",
      },
    });

    const rows = fs
      .readFileSync(envLogFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("|"));
    expect(rows.length).toBeGreaterThan(0);
    for (const [seenHome, seenAgyBin, electron, bbNode] of rows) {
      expect(seenHome).toBe(home);
      expect(seenAgyBin).toBe(binary);
      expect(electron).toBe(process.platform === "win32" ? "1" : "");
      expect(bbNode).toBe("");
    }
  });

  test.skipIf(process.platform === "win32")(
    "win32 execution keeps ELECTRON_RUN_AS_NODE for the spawned agy",
    async () => {
      const dir = makeTempDir("agy-win-env-");
      const home = path.join(dir, "home");
      fs.mkdirSync(home, { recursive: true });
      const envLogFile = path.join(dir, "env.log");
      const binary = writeExecutable(
        path.join(dir, "agy"),
        fakeAgyScript({ version: "1.6.1", envLogFile }),
      );
      const platform = vi
        .spyOn(process, "platform", "get")
        .mockReturnValue("win32");
      try {
        await probeAgyCli({
          env: {
            HOME: home,
            PATH: "/usr/bin:/bin",
            AGY_BIN: binary,
            ELECTRON_RUN_AS_NODE: "1",
          },
        });
      } finally {
        platform.mockRestore();
      }

      const rows = fs
        .readFileSync(envLogFile, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("|"));
      expect(rows.length).toBeGreaterThan(0);
      for (const [, , electron] of rows) {
        expect(electron).toBe("1");
      }
    },
  );
});

describe.skipIf(process.platform === "win32")("AGY CLI resolution", () => {
  test("resolves an explicit executable before PATH", () => {
    const dir = makeTempDir("agy-resolve-");
    const explicit = writeExecutable(
      path.join(dir, "explicit/agy"),
      "#!/bin/sh\n",
    );
    const pathDir = path.join(dir, "path-bin");
    writeExecutable(path.join(pathDir, "agy"), "#!/bin/sh\n");

    const resolved = resolveAgyCli({
      env: { AGY_BIN: explicit, PATH: pathDir },
    });

    expect(resolved).toEqual({
      ok: true,
      path: explicit,
      source: "explicit",
      configuredPath: explicit,
    });
  });

  test("resolves from execution host PATH when no explicit executable is set", () => {
    const dir = makeTempDir("agy-path-");
    const first = path.join(dir, "first");
    const second = path.join(dir, "second");
    fs.mkdirSync(first, { recursive: true });
    fs.writeFileSync(path.join(first, "agy"), "#!/bin/sh\n", { mode: 0o644 });
    const real = writeExecutable(path.join(second, "agy"), "#!/bin/sh\n");

    const resolved = resolveAgyCli({
      env: { PATH: `${first}:${second}` },
    });

    expect(resolved).toEqual({
      ok: true,
      path: real,
      source: "path",
      configuredPath: null,
    });
  });

  test("reports invalid explicit paths clearly without falling back to PATH", () => {
    const dir = makeTempDir("agy-invalid-");
    const pathDir = path.join(dir, "path-bin");
    writeExecutable(path.join(pathDir, "agy"), "#!/bin/sh\n");

    const missingPath = path.join(dir, "does-not-exist");
    const missing = resolveAgyCli({
      env: { AGY_BIN: missingPath, PATH: pathDir },
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.kind).toBe("invalid_explicit");
      expect(missing.reason).toBe("not_found");
      expect(missing.configuredPath).toBe(missingPath);
      expect(missing.message).toContain(missingPath);
    }

    const dirTarget = path.join(dir, "a-directory");
    fs.mkdirSync(dirTarget);
    const isDir = resolveAgyCli({
      env: { AGY_BIN: dirTarget, PATH: pathDir },
    });
    expect(isDir.ok).toBe(false);
    if (!isDir.ok) {
      expect(isDir.kind).toBe("invalid_explicit");
      expect(isDir.reason).toBe("not_file");
      expect(isDir.message).toContain(dirTarget);
    }

    const nonExec = path.join(dir, "not-exec");
    fs.writeFileSync(nonExec, "#!/bin/sh\n", { mode: 0o644 });
    const notExec = resolveAgyCli({
      env: { AGY_BIN: nonExec, PATH: pathDir },
    });
    expect(notExec.ok).toBe(false);
    if (!notExec.ok) {
      expect(notExec.kind).toBe("invalid_explicit");
      expect(notExec.reason).toBe("not_executable");
      expect(notExec.message).toContain(nonExec);
    }

    const missingBare = resolveAgyCli({
      env: { AGY_BIN: "agy-missing-custom", PATH: pathDir },
    });
    expect(missingBare.ok).toBe(false);
    if (!missingBare.ok) {
      expect(missingBare.kind).toBe("invalid_explicit");
      expect(missingBare.reason).toBe("not_found");
      expect(missingBare.message).toContain("agy-missing-custom");
    }
  });

  test("reports missing installation when neither explicit nor PATH provides agy", () => {
    const dir = makeTempDir("agy-missing-");
    const resolved = resolveAgyCli({ env: { PATH: dir } });
    expect(resolved.ok).toBe(false);
    if (!resolved.ok) {
      expect(resolved.kind).toBe("not_installed");
      expect(resolved.reason).toBe("not_on_path");
      expect(resolved.message).toContain("PATH");
    }
  });

  test("formats login command for the exact resolved binary", () => {
    expect(formatAgyLoginCommand("/usr/local/bin/agy")).toBe(
      "/usr/local/bin/agy login",
    );
    expect(formatAgyLoginCommand("/opt/my agy/bin/agy")).toBe(
      "'/opt/my agy/bin/agy' login",
    );
  });
});

describe.skipIf(process.platform === "win32")(
  "real AGY capability probing, replacement and upgrades",
  () => {
    test("uses one resolved binary and account env across version, models, acp fork and hook probes", async () => {
      const dir = makeTempDir("agy-probe-");
      const logFile = path.join(dir, "invocations.log");
      const home = path.join(dir, "account-home");
      fs.mkdirSync(home, { recursive: true });
      const binary = writeExecutable(
        path.join(dir, "agy"),
        fakeAgyScript({ version: "1.6.1", logFile }),
      );

      const diag = await probeAgyCli({
        env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: binary },
      });

      expect(diag.status).toBe("ready");
      expect(diag.statusMessage).toBeNull();
      expect(diag.executablePath).toBe(binary);
      expect(diag.executableSource).toBe("explicit");
      expect(diag.installedVersion).toBe("1.6.1");
      expect(diag.baselineVersion).toBe("1.5.28");
      expect(diag.meetsBaseline).toBe(true);
      expect(diag.outdated).toBe(false);
      expect(diag.loginCommand).toBe(`${binary} login`);
      expect(diag.capabilities.chat.available).toBe(true);
      expect(diag.capabilities.tipFork.available).toBe(true);
      expect(diag.capabilities.checkpointFork.available).toBe(true);
      expect(diag.capabilities.steering.available).toBe(true);
      expect(diag.capabilities.scheduling.available).toBe(true);

      const lines = fs
        .readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((line) => line.split("|"));
      expect(lines.length).toBeGreaterThanOrEqual(4);
      for (const [invokedPath, invokedHome] of lines) {
        expect(invokedPath).toBe(binary);
        expect(invokedHome).toBe(home);
      }
      const cmds = lines.map((parts) => parts[2]);
      expect(cmds).toContain("--version");
      expect(cmds).toContain("models");
      expect(cmds).toContain("acp");
      expect(cmds).toContain("plugin list --json");
    });

    test("probes real ACP fork support instead of blindly trusting version numbers", async () => {
      const dir = makeTempDir("agy-real-probe-");
      const noForkBin = writeExecutable(
        path.join(dir, "agy-no-fork"),
        fakeAgyScript({ version: "2.0.0", acpFork: "none" }),
      );
      const noForkCaps = await probeAgyCapabilities(noForkBin, {
        env: { HOME: dir, PATH: "/usr/bin:/bin" },
      });
      expect(noForkCaps.meetsBaseline).toBe(true);
      expect(noForkCaps.forkProbe.acpReachable).toBe(true);
      expect(noForkCaps.forkProbe.supported).toBe(false);
      expect(noForkCaps.forkProbe.checkpointSupported).toBe(false);

      const acpFailBin = writeExecutable(
        path.join(dir, "agy-acp-fail"),
        fakeAgyScript({ version: "1.5.28", acpFork: "fail" }),
      );
      const acpFailCaps = await probeAgyCapabilities(acpFailBin, {
        env: { HOME: dir, PATH: "/usr/bin:/bin" },
      });
      expect(acpFailCaps.forkProbe.acpReachable).toBe(false);
      expect(acpFailCaps.forkProbe.supported).toBe(false);
      expect(acpFailCaps.forkProbe.checkpointSupported).toBe(false);

      const noAcpVersionBin = writeExecutable(
        path.join(dir, "agy-no-acp-version"),
        `#!/bin/sh
case "$1 $2" in
  "--version ") echo 1.5.28;;
  "plugin list") echo '[]';;
  "acp ")
    read -r _line
    printf '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1,"agentInfo":{"name":"Antigravity ACP Server"},"agentCapabilities":{"sessionCapabilities":{"fork":{}}}}}\\n';;
  *) exit 1;;
esac
`,
      );
      const noAcpVersionCaps = await probeAgyCapabilities(noAcpVersionBin, {
        env: { HOME: dir, PATH: "/usr/bin:/bin" },
      });
      expect(noAcpVersionCaps.forkProbe.supported).toBe(true);
      expect(noAcpVersionCaps.forkProbe.checkpointSupported).toBe(false);
    });

    test("missing bundled hooks override a healthy installed registration", async () => {
      const dir = makeTempDir("agy-missing-hooks-");
      const home = path.join(dir, "home");
      fs.mkdirSync(home, { recursive: true });
      const binary = writeExecutable(
        path.join(dir, "agy"),
        fakeAgyScript({ version: "1.6.1", hooks: "enabled" }),
      );

      const diag = await probeAgyCli({
        env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: binary },
        hookBundleDir: path.join(dir, "missing-bundle"),
        repairHooks: false,
        adapterVersion: "1.2.0",
      });

      expect(diag.adapter.available).toBe(false);
      expect(diag.adapter.reason).toContain("hook directory is missing");
      expect(diag.capabilities.chat.available).toBe(true);
      expect(diag.capabilities.steering.available).toBe(false);
      expect(diag.capabilities.scheduling.available).toBe(false);
      expect(diag.capabilities.steering.reason).toContain(
        "hook directory is missing",
      );
    });

    test.each([
      ["missing bb-version", false],
      ["hash mismatch", true],
    ])(
      "damaged bundled hooks (%s) disable steering with a healthy installed registration",
      async (_label, includeVersion) => {
        const dir = makeTempDir("agy-damaged-hooks-");
        const home = path.join(dir, "home");
        fs.mkdirSync(home, { recursive: true });
        const binary = writeExecutable(
          path.join(dir, "agy"),
          fakeAgyScript({ version: "1.6.1", hooks: "enabled" }),
        );
        const bundle = path.join(dir, "bundle");
        fs.mkdirSync(bundle);
        for (const file of [
          "hooks.json",
          "plugin.json",
          "steer-hook.mjs",
          "schedule-hook.mjs",
        ]) {
          fs.writeFileSync(path.join(bundle, file), `content:${file}`);
        }
        if (includeVersion) {
          fs.writeFileSync(
            path.join(bundle, "bb-version"),
            hookVersion(bundle),
          );
          fs.appendFileSync(path.join(bundle, "steer-hook.mjs"), "tampered");
        }

        const diag = await probeAgyCli({
          env: { HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: binary },
          hookBundleDir: bundle,
          repairHooks: false,
        });

        expect(diag.adapter.available).toBe(false);
        expect(diag.capabilities.chat.available).toBe(true);
        expect(diag.capabilities.steering.available).toBe(false);
        expect(diag.capabilities.scheduling.available).toBe(false);
        expect(diag.adapter.reason).toMatch(
          includeVersion ? /damaged/u : /bb-version/u,
        );
      },
    );

    test("reflects in-place upgrade from 1.5.24 to 1.5.28 and replacement with 2.0.0 without a whitelist", async () => {
      const dir = makeTempDir("agy-upgrade-");
      const binary = path.join(dir, "agy");
      const env = { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: binary };

      writeExecutable(binary, fakeAgyScript({ version: "1.5.24" }));
      const oldDiag = await probeAgyCli({ env });
      expect(oldDiag.status).toBe("ready");
      expect(oldDiag.installedVersion).toBe("1.5.24");
      expect(oldDiag.meetsBaseline).toBe(false);
      expect(oldDiag.outdated).toBe(true);
      expect(oldDiag.capabilities.chat.available).toBe(true);
      expect(oldDiag.capabilities.tipFork.available).toBe(true);
      expect(oldDiag.capabilities.checkpointFork.available).toBe(false);
      expect(oldDiag.statusMessage).toContain("1.5.28");

      writeExecutable(binary, fakeAgyScript({ version: "1.5.28" }));
      const baselineDiag = await probeAgyCli({ env });
      expect(baselineDiag.status).toBe("ready");
      expect(baselineDiag.installedVersion).toBe("1.5.28");
      expect(baselineDiag.meetsBaseline).toBe(true);
      expect(baselineDiag.outdated).toBe(false);
      expect(baselineDiag.capabilities.checkpointFork.available).toBe(true);
      expect(baselineDiag.statusMessage).toBeNull();

      const newer = writeExecutable(
        path.join(dir, "agy-2.1.0"),
        fakeAgyScript({ version: "2.1.0" }),
      );
      const replacedDiag = await probeAgyCli({
        env: { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: newer },
      });
      expect(replacedDiag.status).toBe("ready");
      expect(replacedDiag.executablePath).toBe(newer);
      expect(replacedDiag.installedVersion).toBe("2.1.0");
      expect(replacedDiag.meetsBaseline).toBe(true);
      expect(replacedDiag.capabilities.checkpointFork.available).toBe(true);
      expect(replacedDiag.statusMessage).toBeNull();
    });

    test("reports unauthenticated CLI with the resolved login command", async () => {
      const dir = makeTempDir("agy-unauth-");
      const binary = writeExecutable(
        path.join(dir, "custom agy"),
        fakeAgyScript({ version: "1.5.28", modelsFail: true }),
      );
      const diag = await probeAgyCli({
        env: { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: binary },
      });
      expect(diag.status).toBe("unauthenticated");
      expect(diag.installedVersion).toBe("1.5.28");
      expect(diag.loginCommand).toBe(`'${binary}' login`);
      expect(diag.statusMessage).toContain(`'${binary}' login`);
    });

    test("honors explicit cursor-acp/checkpoint=false even on version >= 1.5.28 while keeping tip forks and hooks working", async () => {
      const dir = makeTempDir("agy-explicit-false-");
      const binary = writeExecutable(
        path.join(dir, "agy"),
        fakeAgyScript({
          version: "1.6.1",
          acpFork: "checkpoint_false",
          hooks: "enabled",
        }),
      );
      const diag = await probeAgyCli({
        env: { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: binary },
      });
      expect(diag.status).toBe("ready");
      expect(diag.capabilities.chat.available).toBe(true);
      expect(diag.capabilities.tipFork.available).toBe(true);
      expect(diag.capabilities.checkpointFork.available).toBe(false);
      expect(diag.capabilities.checkpointFork.reason).toContain("1.6.1");
      expect(diag.capabilities.checkpointFork.reason).toContain(
        "historical checkpoint forks are unavailable",
      );
      expect(diag.capabilities.checkpointFork.reason).not.toContain(
        "upgrade agy to 1.5.28",
      );
      expect(diag.capabilities.steering.available).toBe(true);
      expect(diag.capabilities.scheduling.available).toBe(true);
      expect(diag.statusMessage).toContain(
        "historical checkpoint forks are unavailable",
      );
    });

    test("probes checkpoint support independently when hooks fail, are missing, or are disabled", async () => {
      const dir = makeTempDir("agy-indep-hooks-");
      for (const hooks of [
        "missing",
        "disabled",
        "fail",
        "invalid_json",
      ] as const) {
        const binary = writeExecutable(
          path.join(dir, `agy-${hooks}`),
          fakeAgyScript({ version: "1.5.28", hooks }),
        );
        const diag = await probeAgyCli({
          env: { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: binary },
        });
        expect(diag.status).toBe("ready");
        expect(diag.capabilities.chat.available).toBe(true);
        expect(diag.capabilities.tipFork.available).toBe(true);
        expect(diag.capabilities.checkpointFork.available).toBe(true);
        expect(diag.capabilities.checkpointFork.reason).toBeNull();
        expect(diag.capabilities.steering.available).toBe(false);
        expect(diag.capabilities.scheduling.available).toBe(false);
      }

      const noForkWithHooks = writeExecutable(
        path.join(dir, "agy-no-fork"),
        fakeAgyScript({ version: "1.5.22", acpFork: "none", hooks: "enabled" }),
      );
      const noForkDiag = await probeAgyCli({
        env: { HOME: dir, PATH: "/usr/bin:/bin", AGY_BIN: noForkWithHooks },
      });
      expect(noForkDiag.status).toBe("ready");
      expect(noForkDiag.capabilities.chat.available).toBe(true);
      expect(noForkDiag.capabilities.tipFork.available).toBe(false);
      expect(noForkDiag.capabilities.checkpointFork.available).toBe(false);
      expect(noForkDiag.capabilities.checkpointFork.reason).toContain("1.5.28");
      expect(noForkDiag.capabilities.steering.available).toBe(true);
      expect(noForkDiag.capabilities.scheduling.available).toBe(true);
      expect(noForkDiag.statusMessage).toContain("1.5.28");
    });
  },
);
