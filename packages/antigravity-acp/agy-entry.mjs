import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pkg from "./package.json" with { type: "json" };
import { probeAgyCli, resolveAgyCli } from "./src/agy/cli.ts";

function baselinePeer() {
  if (process.env.AGY_ACP_BASELINE_PEER)
    return process.env.AGY_ACP_BASELINE_PEER;
  const stateDir =
    process.env.AGY_ACP_STATE_DIR ??
    (process.env.HOME ? join(process.env.HOME, ".agy-acp") : null);
  if (stateDir === null) return null;
  const file = join(stateDir, "baseline-peer");
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8").trim() || null;
}

const baseline = baselinePeer();
if (baseline !== null) {
  await import(pathToFileURL(baseline).href);
  process.exit(0);
}

const action = process.argv[2];
const diagnosticActions = new Set(["status", "redetect", "repair"]);

if (diagnosticActions.has(action)) {
  const entry = fileURLToPath(import.meta.url);
  const diagnostic = await probeAgyCli({
    hookBundleDir: join(dirname(entry), "plugin"),
    repairHooks: action === "repair",
    env: process.env,
    hookRuntime: {
      execPath: process.execPath,
    },
    adapterVersion: pkg.version,
    adapterEntry: entry,
  });
  process.stdout.write(`${JSON.stringify(diagnostic)}\n`);
  process.exit(0);
}

const isVersionFlag =
  process.argv.includes("--version") || process.argv.includes("-v");

if (!isVersionFlag) {
  const resolution = resolveAgyCli({ env: process.env });
  if (!resolution.ok) {
    throw new Error(resolution.message);
  }
  process.env.AGY_BIN = resolution.path;
}

await import("./index.ts");
