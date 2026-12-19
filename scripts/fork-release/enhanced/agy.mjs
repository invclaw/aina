import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execve } from "node:process";

const root = import.meta.dirname;
const adapter = join(root, "antigravity-acp");
const plugin = join(adapter, "plugin");
const binary = process.env.AGY_BIN || "agy";
const action = process.argv[2];
const run = (...args) =>
  execFileSync(binary, args, {
    timeout: 8000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function installedHook() {
  const entries = JSON.parse(run("plugin", "list", "--json"));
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

function ensureHook() {
  try {
    let existing = installedHook();
    if (existing?.enabled === false) return false;
    const owned = existing?.path && join(existing.path, "bb-version");
    const stale =
      owned &&
      existsSync(owned) &&
      readFileSync(owned, "utf8") !==
        readFileSync(join(plugin, "bb-version"), "utf8");
    if (!existing || stale || action === "repair") {
      run("plugin", "install", plugin);
      existing = installedHook();
    }
    return (
      existing?.enabled &&
      existing.hooks?.includes("agy-acp-steer") &&
      ["hooks.json", "steer-hook.ts", "schedule-hook.ts"].every((file) =>
        readFileSync(join(existing.path, file)).equals(
          readFileSync(join(plugin, file)),
        ),
      )
    );
  } catch {
    return false;
  }
}

function status() {
  let installedVersion;
  try {
    installedVersion = run("--version");
  } catch (error) {
    return {
      status: error.code === "ENOENT" ? "not_installed" : "unknown",
      statusMessage: "Install the official agy CLI and run agy login.",
    };
  }
  const messages = [];
  const [major, minor, patch] = installedVersion.split(".").map(Number);
  if (!(
    major > 1 ||
    (major === 1 && (minor > 5 || (minor === 5 && patch >= 28)))
  )) {
    messages.push("Upgrade agy to 1.5.28 or newer for historical forks.");
  }
  if (!ensureHook())
    messages.push(
      "Steer or scheduling unavailable. Enable agy-acp-steer and run bb-agy repair.",
    );
  try {
    if (!run("models")) throw new Error("No models");
  } catch {
    return {
      status: "unauthenticated",
      installedVersion,
      statusMessage: "Run agy login, then retry.",
    };
  }
  return {
    status: "ready",
    installedVersion,
    statusMessage: messages.join(" ") || null,
  };
}

if (action === "status" || action === "repair") {
  console.log(JSON.stringify(status()));
} else if (action === "usage") {
  const { readAgyUsage } = await import("./usage.mjs");
  console.log(JSON.stringify(await readAgyUsage(binary)));
} else {
  const bun = join(root, "bun");
  const env = {
    ...process.env,
    AGY_SKIP_DOWNLOAD: "1",
    AGY_BIN: binary,
    BB_AGY_BUN: bun,
    PATH: root + ":" + process.env.PATH,
  };
  if (action !== "--version" && !ensureHook()) env.AGY_ACP_DISABLE_STEER = "1";
  execve(
    bun,
    [bun, join(adapter, "agy-entry.mjs"), ...process.argv.slice(2)],
    env,
  );
}
