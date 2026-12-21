import { resolveAgyCli } from "./src/agy/cli.ts";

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
