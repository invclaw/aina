import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execve } from "node:process";
import {
  buildAgyExecutionEnv,
  probeAgyCli,
  resolveAgyCli,
} from "../../../packages/antigravity-acp/src/agy/cli.ts";

const root = import.meta.dirname;
const adapter = join(root, "antigravity-acp");
const plugin = join(adapter, "plugin");
const action = process.argv[2];

function runWith(binary, env, ...args) {
  return execFileSync(binary, args, {
    env,
    timeout: 8000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function installedHook(binary, env) {
  const entries = JSON.parse(runWith(binary, env, "plugin", "list", "--json"));
  if (!Array.isArray(entries)) throw new Error("Invalid AGY plugin list");
  const match = entries.find((entry) => entry?.name === "agy-acp-steer");
  if (
    match &&
    (typeof match.enabled !== "boolean" ||
      typeof match.path !== "string" ||
      !match.path ||
      !Array.isArray(match.hooks))
  )
    throw new Error("Invalid AGY plugin");
  return match;
}

function verifyBundledHook(entry) {
  if (!existsSync(plugin)) return { ok: true };
  if (!entry.path) {
    return {
      ok: false,
      reason:
        "Steer or scheduling unavailable. Enable agy-acp-steer and run bb-agy repair.",
    };
  }
  try {
    const matches = ["hooks.json", "steer-hook.ts", "schedule-hook.ts"].every(
      (file) =>
        readFileSync(join(entry.path, file)).equals(
          readFileSync(join(plugin, file)),
        ),
    );
    return matches
      ? { ok: true }
      : {
          ok: false,
          reason:
            "Steer or scheduling unavailable. Enable agy-acp-steer and run bb-agy repair.",
        };
  } catch {
    return {
      ok: false,
      reason:
        "Steer or scheduling unavailable. Enable agy-acp-steer and run bb-agy repair.",
    };
  }
}

function ensureHook(binary, env, forceRepair) {
  try {
    let existing = installedHook(binary, env);
    if (existing?.enabled === false) return false;
    if (existsSync(plugin)) {
      const owned = existing?.path && join(existing.path, "bb-version");
      const stale =
        owned &&
        existsSync(owned) &&
        readFileSync(owned, "utf8") !==
          readFileSync(join(plugin, "bb-version"), "utf8");
      if (!existing || stale || forceRepair) {
        runWith(binary, env, "plugin", "install", plugin);
        existing = installedHook(binary, env);
      }
    }
    return Boolean(
      existing?.enabled &&
      existing.hooks?.includes("agy-acp-steer") &&
      verifyBundledHook(existing).ok,
    );
  } catch {
    return false;
  }
}

async function runStatusOrRepair() {
  const resolved = resolveAgyCli({ env: process.env });
  if (!resolved.ok) {
    return probeAgyCli({ env: process.env });
  }
  const execEnv = buildAgyExecutionEnv(process.env, resolved.path);
  ensureHook(resolved.path, execEnv, action === "repair");
  return probeAgyCli({
    env: process.env,
    verifyHook: verifyBundledHook,
  });
}

if (action === "status" || action === "repair") {
  console.log(JSON.stringify(await runStatusOrRepair()));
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
} else if (action === "--version" || action === "-v") {
  const bun = join(root, "bun");
  execve(bun, [bun, join(adapter, "agy-entry.mjs"), ...process.argv.slice(2)], {
    ...process.env,
    BB_AGY_BUN: bun,
  });
} else {
  const resolved = resolveAgyCli({ env: process.env });
  if (!resolved.ok) {
    process.stderr.write(`${resolved.message}\n`);
    process.exit(1);
  }
  const bun = join(root, "bun");
  const execEnv = buildAgyExecutionEnv(process.env, resolved.path, {
    BB_AGY_BUN: bun,
  });
  if (!ensureHook(resolved.path, execEnv, false)) {
    execEnv.AGY_ACP_DISABLE_STEER = "1";
  }
  execve(
    bun,
    [bun, join(adapter, "agy-entry.mjs"), ...process.argv.slice(2)],
    execEnv,
  );
}
