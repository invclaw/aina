import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export const MAX_PROMPT_ARG_LENGTH = 64 * 1024;
export const STEER_PLUGIN_NAME = "agy-acp-steer";

export function preparePromptArg(
  prompt: string,
  sessionId?: string,
): { promptArg: string; tempFilePath?: string } {
  if (prompt.length <= MAX_PROMPT_ARG_LENGTH) {
    return { promptArg: prompt };
  }
  const tempDir = os.tmpdir();
  const filename = `agy-prompt-${sessionId ?? "turn"}-${Date.now()}.md`;
  const tempFilePath = path.join(tempDir, filename);
  fs.writeFileSync(tempFilePath, prompt, "utf-8");
  const promptArg = `Please read the prompt and context in ${tempFilePath} using view_file and follow the instructions in it.`;
  return { promptArg, tempFilePath };
}

export interface DiscoveredModel {
  value: string;
  name: string;
}

export async function discoverModels(
  binary: string,
): Promise<DiscoveredModel[]> {
  try {
    const proc = Bun.spawn([binary, "models"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (exitCode !== 0) return [];
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => {
        const parts = line.split(/\s+/);
        const value = parts[0] ?? "";
        const name = parts.length > 1 ? parts.slice(1).join(" ") : value;
        return { value, name };
      })
      .filter(
        (model) =>
          model.value.length > 0 && /^[a-z0-9][a-z0-9._-]+$/i.test(model.value),
      );
  } catch {
    return [];
  }
}

export interface AgyArgsOptions {
  workingDir: string;
  additionalDirs?: string[];
  conversationId: string | null;
  modelId: string | null;
  permissionMode: string | null;
  sandbox?: boolean;
  prompt: string;
  extraArgs?: string[];
}

export function buildAgyArgs(opts: AgyArgsOptions): string[] {
  const args = ["--add-dir", opts.workingDir];
  for (const dir of opts.additionalDirs ?? []) {
    args.push("--add-dir", dir);
  }
  if (opts.conversationId) args.push("--conversation", opts.conversationId);
  if (opts.modelId) args.push("--model", opts.modelId);
  if (opts.permissionMode === "plan") {
    args.push("--mode", "plan");
  } else {
    args.push("--mode", "accept-edits");
  }
  args.push("--dangerously-skip-permissions");
  if (opts.sandbox) {
    args.push("--sandbox");
  }
  args.push("--print-timeout", "0");
  if (opts.extraArgs?.length) args.push(...opts.extraArgs);
  args.push("-p", opts.prompt);
  return args;
}

export function spawnAgy(
  binary: string,
  args: string[],
  cwd: string,
  env?: Record<string, string>,
): Bun.Subprocess<"ignore", "ignore", "pipe"> {
  return Bun.spawn([binary, ...args], {
    cwd,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    env: env ? { ...process.env, ...env } : undefined,
  });
}

export async function detectSteerPlugin(binary: string): Promise<boolean> {
  if (process.env.AGY_ACP_DISABLE_STEER === "1") return false;
  try {
    const proc = Bun.spawn([binary, "plugin", "list", "--json"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (exitCode !== 0) return false;
    const plugins = JSON.parse(text) as Array<{
      name?: unknown;
      enabled?: unknown;
      hooks?: unknown;
    }>;
    return plugins.some(
      (plugin) =>
        plugin.name === STEER_PLUGIN_NAME &&
        plugin.enabled !== false &&
        Array.isArray(plugin.hooks) &&
        plugin.hooks.includes(STEER_PLUGIN_NAME),
    );
  } catch {
    return false;
  }
}

export function extraArgsFromEnv(): string[] {
  const raw = process.env.AGY_EXTRA_ARGS;
  return raw ? raw.split(/\s+/).filter((s) => s.length > 0) : [];
}

export async function runNonInteractivePrompt(
  binary: string,
  prompt: string,
  cwd?: string,
): Promise<string> {
  try {
    const proc = Bun.spawn([binary, "-p", prompt], {
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const text = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (exitCode !== 0) return "";
    return text.trim();
  } catch {
    return "";
  }
}
