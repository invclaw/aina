import { fakeAgy } from "./agy-test-support";
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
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
      ["--import", pathToFileURL(preload).href, entryPath, "--version"],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: "/nonexistent" },
      },
    );
    expect(res.status).toBe(0);
    expect(res.stderr).not.toContain("UNEXPECTED_FETCH");
  });

  test("runs the deterministic baseline peer through the adapter entry", () => {
    const peer = path.join(workDir, "baseline-peer.mjs");
    fs.writeFileSync(peer, 'process.stdout.write("BASELINE_PEER\\n");\n');
    const res = spawnSync(process.execPath, [entryPath], {
      encoding: "utf8",
      env: { ...process.env, AGY_ACP_BASELINE_PEER: peer },
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("BASELINE_PEER");
  });

  test("ignores stray baseline markers in the user state directory", () => {
    const stateDir = path.join(workDir, "stray-state");
    fs.mkdirSync(stateDir, { recursive: true });
    const marker = path.join(stateDir, "peer-ran");
    const peer = path.join(stateDir, "stray-peer.mjs");
    fs.writeFileSync(
      peer,
      `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`,
    );
    fs.writeFileSync(path.join(stateDir, "baseline-peer"), `${peer}\n`);
    fs.writeFileSync(
      path.join(stateDir, ".env"),
      `AGY_ACP_BASELINE_PEER=${peer}\n`,
    );
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: workDir,
      AGY_ACP_STATE_DIR: stateDir,
      PATH: "/nonexistent",
    };
    delete env.AGY_ACP_BASELINE_PEER;

    for (const action of ["--version", "status", "repair", "redetect"]) {
      const res = spawnSync(process.execPath, [entryPath, action], {
        encoding: "utf8",
        env,
      });
      expect(res.status, `${action}: ${res.stderr}`).toBe(0);
      expect(fs.existsSync(marker), action).toBe(false);
      expect(res.stdout).not.toContain("peer-ran");
    }
  });

  test("logs unhandled rejections from the running entrypoint", async () => {
    const binDir = path.join(workDir, "bin");
    fs.mkdirSync(binDir, { recursive: true });
    const binary = await fakeAgy(binDir);
    const preload = path.join(workDir, "reject-preload.mjs");
    fs.writeFileSync(
      preload,
      'setTimeout(() => { Promise.reject(new Error("baseline rejection")); }, 2_000);\n',
    );
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--import", pathToFileURL(preload).href, "index.ts"],
      {
        cwd: path.resolve(import.meta.dirname, ".."),
        env: {
          HOME: workDir,
          PATH: binDir,
          AGY_BIN: binary,
        },
        stdio: ["pipe", "ignore", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const closed = new Promise((done) => child.once("close", done));
    const deadline = Date.now() + 12_000;
    while (
      !stderr.includes("[agy-acp] unhandled rejection:") &&
      child.exitCode === null &&
      Date.now() < deadline
    ) {
      await new Promise((done) => setTimeout(done, 50));
    }
    if (child.exitCode === null) child.kill("SIGTERM");
    await Promise.race([
      closed,
      new Promise((done) => setTimeout(done, 2_000)),
    ]);
    expect(stderr).toContain("[agy-acp] unhandled rejection:");
    expect(stderr).toContain("baseline rejection");
  }, 20_000);

  test("exits with status 1 and logs fatal error when the entrypoint throws", () => {
    const res = spawnSync(process.execPath, ["--import", "tsx", "index.ts"], {
      cwd: path.resolve(import.meta.dirname, ".."),
      encoding: "utf8",
      env: {
        HOME: workDir,
        PATH: "/nonexistent",
      },
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("[agy-acp] fatal:");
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
