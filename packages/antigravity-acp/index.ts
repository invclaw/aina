#!/usr/bin/env node

import pkg from "./package.json";
import { runAcp } from "./src/acp/server";

async function main(): Promise<void> {
  if (process.argv.includes("--version") || process.argv.includes("-v")) {
    process.stdout.write(`${pkg.version}\n`);
    process.exit(0);
  }

  console.log = console.error;
  console.info = console.error;
  console.warn = console.error;
  console.debug = console.error;

  process.on("unhandledRejection", (reason) => {
    console.error("[agy-acp] unhandled rejection:", reason);
  });

  const { connection } = runAcp();

  const shutdown = () => process.exit(0);
  connection.closed.then(shutdown).catch(shutdown);
  process.on("SIGINT", shutdown);
  if (process.platform !== "win32") {
    process.on("SIGTERM", shutdown);
  }
}

main().catch((err: Error) => {
  process.stderr.write(`[agy-acp] fatal: ${err.message}\n`);
  process.exit(1);
});
