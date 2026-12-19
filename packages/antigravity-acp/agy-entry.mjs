import { execFile } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  buildAgyExecutionEnv,
  parseAgyModelsOutput,
  resolveAgyAccountPaths,
  resolveAgyCli,
} from "./src/agy/cli.ts";

const isVersionFlag =
  process.argv.includes("--version") || process.argv.includes("-v");

if (!isVersionFlag) {
  const resolution = resolveAgyCli({ env: process.env });
  if (!resolution.ok) {
    throw new Error(resolution.message);
  }

  const execEnv = buildAgyExecutionEnv(process.env, resolution.path);
  process.env.AGY_BIN = resolution.path;

  const { stateDir: state } = resolveAgyAccountPaths(execEnv);
  const cache = join(state, "models.json");
  let populated = false;
  try {
    const models = JSON.parse(await readFile(cache, "utf8"));
    populated = Array.isArray(models) && models.length > 0;
  } catch {}

  if (!populated) {
    const { stdout } = await promisify(execFile)(resolution.path, ["models"], {
      env: execEnv,
      timeout: 8000,
      maxBuffer: 128 * 1024,
    });
    const models = parseAgyModelsOutput(stdout);
    if (!models.length)
      throw new Error("agy did not return a usable model catalog");
    await mkdir(state, { recursive: true, mode: 0o700 });
    const temporary = join(state, `.models-bb-${process.pid}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(models), { mode: 0o600 });
      await rename(temporary, cache);
    } finally {
      await rm(temporary, { force: true });
    }
  }
}

process.env.AGY_ACP_USE_BB_AUTOMATIONS = "1";
await import("./index.ts");
