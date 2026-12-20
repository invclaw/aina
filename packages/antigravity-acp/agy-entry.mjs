import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "./package.json" with { type: "json" };
import { probeAgyCli, resolveAgyCli } from "./src/agy/cli.ts";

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
      isElectron: Boolean(process.versions.electron),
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
