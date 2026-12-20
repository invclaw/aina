import { join } from "node:path";
import { execve } from "node:process";
import {
  buildAgyExecutionEnv,
  probeAgyCli,
  resolveAgyCli,
} from "../../../packages/antigravity-acp/src/agy/cli.ts";

const root = import.meta.dirname;
const adapter = join(root, "antigravity-acp");
const action = process.argv[2];

if (action === "status" || action === "redetect" || action === "repair") {
  const diagnostic = await probeAgyCli({
    hookBundleDir: join(adapter, "plugin"),
    repairHooks: action === "repair",
  });
  console.log(JSON.stringify(diagnostic));
} else if (action === "usage") {
  const resolved = resolveAgyCli({ env: process.env });
  if (!resolved.ok) {
    const payload =
      resolved.kind === "invalid_explicit"
        ? {
            supported: true,
            usage: {
              status: "error",
              message: resolved.message,
              planLabel: null,
              accountEmail: null,
            },
          }
        : { supported: true, usage: { status: "not_installed" } };
    console.log(JSON.stringify(payload));
  } else {
    const { readAgyUsage } = await import("./usage.mjs");
    const execEnv = buildAgyExecutionEnv(process.env, resolved.path);
    console.log(
      JSON.stringify(await readAgyUsage(resolved.path, { env: execEnv })),
    );
  }
} else if (action === "login") {
  const resolved = resolveAgyCli({ env: process.env });
  if (!resolved.ok) {
    process.stderr.write(`${resolved.message}\n`);
    process.exit(1);
  }
  const execEnv = buildAgyExecutionEnv(process.env, resolved.path);
  execve(
    resolved.path,
    [resolved.path, "login", ...process.argv.slice(3)],
    execEnv,
  );
} else {
  const bun = join(root, "bun");
  const args = [bun, join(adapter, "agy-entry.mjs"), ...process.argv.slice(2)];
  if (action === "--version" || action === "-v") execve(bun, args, process.env);
  const resolved = resolveAgyCli({ env: process.env });
  if (!resolved.ok) {
    process.stderr.write(`${resolved.message}\n`);
    process.exit(1);
  }
  execve(bun, args, buildAgyExecutionEnv(process.env, resolved.path));
}
