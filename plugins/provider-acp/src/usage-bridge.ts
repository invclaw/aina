import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  bridgeRequestEnvelopeSchema,
  createBridgeIo,
  experimental_defineProviderBridge,
  providerMaintenanceParamsSchema,
  type ProviderBridgeEntry,
  type ProviderUsageResult,
} from "@get-bb/plugin-sdk/provider-bridge";
import { experimental_acpLaunchSpecSchema } from "@get-bb/plugin-sdk/provider-bridge/acp";
import { readAgyUsage, usageError, type QueryOptions } from "./agy-usage.js";

function isPathLike(value: string): boolean {
  if (value.includes("/")) return true;
  if (
    process.platform === "win32" &&
    (value.includes("\\") || /^[A-Za-z]:/.test(value))
  ) {
    return true;
  }
  return (
    value === "." ||
    value === ".." ||
    value === "~" ||
    value.startsWith("./") ||
    value.startsWith("../") ||
    value.startsWith("~/")
  );
}

function checkExecutable(
  candidate: string,
): "ok" | "not_found" | "not_file" | "not_executable" {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(candidate);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "EACCES" ? "not_executable" : "not_found";
  }
  if (!stat.isFile()) return "not_file";
  if (process.platform !== "win32") {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
    } catch {
      return "not_executable";
    }
  }
  return "ok";
}

function findOnPath(
  command: string,
  env: Record<string, string | undefined>,
): string | null {
  const pathEnv = env.PATH ?? env.Path ?? "";
  const delimiter = process.platform === "win32" ? ";" : ":";
  const dirs = pathEnv.split(delimiter).filter((dir) => dir.length > 0);
  const candidates =
    process.platform === "win32" && !path.extname(command)
      ? [
          command,
          ...(env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
            .split(";")
            .filter(Boolean)
            .map((ext) => `${command}${ext.toLowerCase()}`),
        ]
      : [command];
  for (const dir of dirs) {
    for (const name of candidates) {
      const fullPath = path.join(dir, name);
      if (checkExecutable(fullPath) === "ok") return path.resolve(fullPath);
    }
  }
  return null;
}

function resolveConfiguredAgy(
  env: Record<string, string | undefined>,
  cwd: string | undefined,
): { ok: true; command: string } | { ok: false; result: ProviderUsageResult } {
  const configured = env.AGY_BIN?.trim() || null;
  if (configured !== null) {
    if (isPathLike(configured)) {
      const home = env.HOME || env.USERPROFILE || os.homedir();
      const expanded =
        configured === "~"
          ? home
          : configured.startsWith("~/")
            ? path.join(home, configured.slice(2))
            : configured;
      const candidate = path.resolve(cwd ?? process.cwd(), expanded);
      const check = checkExecutable(candidate);
      if (check === "ok") return { ok: true, command: candidate };
      const detail =
        check === "not_file"
          ? `Configured AGY executable is not a file: ${configured}.`
          : check === "not_executable"
            ? `Configured AGY executable is not executable: ${configured}.`
            : `Configured AGY executable does not exist: ${configured}.`;
      return { ok: false, result: usageError(detail) };
    }
    const found = findOnPath(configured, env);
    if (found) return { ok: true, command: found };
    return {
      ok: false,
      result: usageError(
        `Configured AGY executable "${configured}" was not found on PATH.`,
      ),
    };
  }
  const found = findOnPath("agy", env);
  if (found) return { ok: true, command: found };
  return {
    ok: false,
    result: { supported: true, usage: { status: "not_installed" } },
  };
}

export function withAgyUsage(
  delegate: ProviderBridgeEntry,
  read: (
    command: string,
    options: QueryOptions,
  ) => Promise<ProviderUsageResult> = readAgyUsage,
  write?: (line: string) => void,
): ProviderBridgeEntry {
  const io = createBridgeIo({ write });
  const controller = new AbortController();
  const pending = new Map<string, Promise<ProviderUsageResult>>();
  let closing = false;
  const close = (handler = delegate.onClose) => {
    if (closing) return;
    closing = true;
    controller.abort();
    void Promise.allSettled(pending.values()).then(() => handler?.());
  };
  return experimental_defineProviderBridge({
    ...delegate,
    handleLine(line) {
      let raw: unknown;
      try {
        raw = JSON.parse(line);
      } catch {
        delegate.handleLine(line);
        return;
      }
      const request = bridgeRequestEnvelopeSchema.safeParse(raw);
      if (!request.success || request.data.method !== "provider/usage") {
        delegate.handleLine(line);
        return;
      }
      const params = providerMaintenanceParamsSchema.safeParse(
        request.data.params,
      );
      if (
        !params.success ||
        params.data.providerOptions?.acpDialect !== "agy"
      ) {
        delegate.handleLine(line);
        return;
      }
      const launch = experimental_acpLaunchSpecSchema.safeParse(
        params.data.providerOptions?.acpLaunchSpec,
      );
      if (!launch.success) {
        io.sendError(
          request.data.id,
          -32602,
          "Invalid AGY launch configuration.",
        );
        return;
      }
      const env = { ...params.data.envVars, ...launch.data.env };
      const cwd = params.data.cwd ?? launch.data.cwd;
      let command: string;
      if (read === readAgyUsage) {
        const mergedEnv: Record<string, string | undefined> = {
          ...process.env,
          ...env,
        };
        const resolved = resolveConfiguredAgy(mergedEnv, cwd);
        if (!resolved.ok) {
          io.sendResult(request.data.id, resolved.result);
          return;
        }
        command = resolved.command;
      } else {
        command = env.AGY_BIN?.trim() || process.env.AGY_BIN?.trim() || "agy";
      }
      const options = {
        signal: controller.signal,
        cwd,
        env,
      };
      const key = JSON.stringify([command, options.cwd, options.env]);
      let query = pending.get(key);
      if (!query) {
        query = Promise.resolve()
          .then(() => read(command, options))
          .catch(() => usageError("AGY usage could not be collected."));
        pending.set(key, query);
        void query.finally(() => pending.delete(key));
      }
      void query.then((result) => io.sendResult(request.data.id, result));
    },
    onClose() {
      close();
    },
    onSigterm() {
      close(delegate.onSigterm ?? delegate.onClose);
    },
    onSigint() {
      close(delegate.onSigint ?? delegate.onClose);
    },
  });
}
