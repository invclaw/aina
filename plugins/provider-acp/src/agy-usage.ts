import { experimental_spawnHostProcess as spawn } from "@get-bb/plugin-sdk/process";
import { homedir } from "node:os";
import { stripVTControlCharacters } from "node:util";
import {
  providerUsageResultSchema,
  withoutBridgeRuntimeEnv,
  type ProviderUsageResult,
} from "@get-bb/plugin-sdk/provider-bridge";
import { z } from "zod";

export function usageError(message: string): ProviderUsageResult {
  return {
    supported: true,
    usage: { status: "error", message, planLabel: null, accountEmail: null },
  };
}
export interface QueryOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  cwd?: string;
  env?: Record<string, string>;
}

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

const structuredUsageResponseSchema = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({
      groups: z
        .array(
          z.object({
            name: z.string().min(1),
            buckets: z
              .array(
                z.object({
                  name: z.string().min(1),
                  window: z.string().min(1),
                  remaining_fraction: z.number().min(0).max(1),
                  reset_time: z.iso
                    .datetime({ offset: true })
                    .nullish()
                    .transform((time) =>
                      time && Date.parse(time) > 0 ? time : null,
                    ),
                }),
              )
              .min(1),
          }),
        )
        .min(1),
    }),
  }),
});

function normalizeAgyMetricLabel(metric: string): string | null {
  const normalized = metric.toLowerCase();
  if (normalized === "weekly limit remaining") return "Weekly limit";
  if (
    normalized === "five hour limit remaining" ||
    normalized === "5-hour limit remaining"
  )
    return "5-hour limit";
  if (normalized === "daily limit remaining") return "Daily limit";
  return null;
}

function parseStrictIsoReset(value: string): string | null {
  const match = ISO_TIMESTAMP_RE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return null;
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  )
    return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function normalizeStructuredAgyUsage(raw: string): ProviderUsageResult | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = structuredUsageResponseSchema.safeParse(decoded);
  if (!parsed.success) return null;
  return providerUsageResultSchema.parse({
    supported: true,
    usage: {
      status: "ok",
      accountKey: null,
      accountEmail: null,
      planLabel: null,
      windows: parsed.data.command.data.groups.flatMap((group) =>
        group.buckets.map((bucket) => ({
          label: `${group.name}: ${bucket.name.replace(/\s+remaining$/iu, "")}`,
          model: group.name.replace(/\s+models$/iu, ""),
          kind:
            bucket.window === "5h"
              ? ("five-hour" as const)
              : bucket.window === "weekly"
                ? ("weekly" as const)
                : ("custom" as const),
          usedPercent:
            Math.round((1 - bucket.remaining_fraction) * 10_000) / 100,
          resetsAt: bucket.reset_time,
        })),
      ),
    },
  });
}

export function normalizeAgyUsage(raw: string): ProviderUsageResult {
  const text = stripVTControlCharacters(raw).replace(/^[\r\n]+|[\r\n]+$/g, "");
  if (/please sign in|not logged in|not logged into|please log in/i.test(text))
    return { supported: true, usage: { status: "unauthenticated" } };
  if (/(?:token|session).{0,30}expired/i.test(text))
    return { supported: true, usage: { status: "expired" } };
  const windows = [];
  let seenQuotaRow = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || !line.includes("\t")) continue;
    seenQuotaRow = true;
    const cols = line.split("\t").map((value) => value.trim());
    const [group, metric, remaining, reset] = cols;
    const windowLabel = metric ? normalizeAgyMetricLabel(metric) : null;
    const isDisabled = remaining?.toLowerCase() === "disabled";
    if (
      cols.length !== 4 ||
      !group ||
      !windowLabel ||
      !remaining ||
      (isDisabled
        ? reset !== ""
        : !/^\d+(?:\.\d+)?%$/.test(remaining) ||
          (reset !== "" && !ISO_TIMESTAMP_RE.test(reset)))
    ) {
      return usageError(
        "AGY returned an unrecognized /usage format; no quota estimate was made.",
      );
    }
    if (isDisabled) continue;
    const percent = Number(remaining.slice(0, -1));
    const resetsAt = reset === "" ? null : parseStrictIsoReset(reset);
    if (percent > 100 || (reset !== "" && resetsAt === null)) {
      return usageError(
        "AGY returned invalid quota values or a reset timestamp.",
      );
    }
    windows.push({
      label: `${group}: ${windowLabel}`,
      usedPercent: Number((100 - percent).toFixed(10)),
      resetsAt,
    });
  }
  if (!seenQuotaRow)
    return usageError(
      "AGY returned an unrecognized /usage format; no quota estimate was made.",
    );
  if (!windows.length)
    return usageError("AGY reported no active quota windows.");
  return {
    supported: true,
    usage: { status: "ok", accountEmail: null, planLabel: null, windows },
  };
}

interface RawCommandRun {
  kind: "exited" | "not_installed" | "error";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  errorMessage?: string;
}

function runUsageCommand(
  command: string,
  args: string[],
  options: QueryOptions,
): Promise<RawCommandRun> {
  if (options.signal?.aborted) {
    return Promise.resolve({
      kind: "error",
      exitCode: null,
      stdout: "",
      stderr: "",
      errorMessage: "Account limits query cancelled.",
    });
  }
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? homedir(),
      env: withoutBridgeRuntimeEnv({ ...process.env, ...options.env }),
      stdio: ["pipe", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let outcome: RawCommandRun | undefined;
    let closed = false;
    let stopping: ReturnType<typeof setTimeout> | undefined;
    const kill = (signal: NodeJS.Signals) => {
      try {
        if (process.platform !== "win32" && child.pid)
          process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        return;
      }
    };
    const finish = (next: RawCommandRun) => {
      if (outcome || closed) return;
      outcome = next;
      child.stdin.end();
      stopping = setTimeout(() => {
        kill("SIGTERM");
        stopping = setTimeout(() => kill("SIGKILL"), 1000);
      }, 1000);
    };
    const timer = setTimeout(
      () =>
        finish({
          kind: "error",
          exitCode: null,
          stdout: "",
          stderr: "",
          errorMessage: "Account limits query timed out.",
        }),
      options.timeoutMs ?? 20000,
    );
    const abort = () =>
      finish({
        kind: "error",
        exitCode: null,
        stdout: "",
        stderr: "",
        errorMessage: "Account limits query cancelled.",
      });
    options.signal?.addEventListener("abort", abort, { once: true });
    child.stdin.on("error", () =>
      finish({
        kind: "error",
        exitCode: null,
        stdout: "",
        stderr: "",
        errorMessage: "Account limits process closed its input.",
      }),
    );
    child.on("error", (error) =>
      finish(
        "code" in error && error.code === "ENOENT"
          ? { kind: "not_installed", exitCode: null, stdout: "", stderr: "" }
          : {
              kind: "error",
              exitCode: null,
              stdout: "",
              stderr: "",
              errorMessage: "Could not start account limits query.",
            },
      ),
    );
    let stdout = "";
    let stderr = "";
    child.stdin.end();
    child.stdout.on("data", (chunk) => {
      if (stdout.length <= 128 * 1024) stdout += chunk.toString();
      if (stdout.length > 128 * 1024)
        finish({
          kind: "error",
          exitCode: null,
          stdout,
          stderr,
          errorMessage: "AGY usage output exceeded the size limit.",
        });
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length <= 16 * 1024) stderr += chunk.toString();
    });
    child.on("close", () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(stopping);
      options.signal?.removeEventListener("abort", abort);
      resolve(
        outcome ?? {
          kind: "exited",
          exitCode: child.exitCode,
          stdout,
          stderr,
        },
      );
    });
  });
}

export async function readAgyUsage(
  command: string,
  options: QueryOptions = {},
): Promise<ProviderUsageResult> {
  if (options.signal?.aborted)
    return usageError("Account limits query cancelled.");

  const structuredRun = await runUsageCommand(
    command,
    ["usage", "--json"],
    options,
  );
  if (structuredRun.kind === "not_installed") {
    return providerUsageResultSchema.parse({
      supported: true,
      usage: { status: "not_installed" },
    });
  }
  if (structuredRun.kind === "error") {
    return providerUsageResultSchema.parse(
      usageError(
        structuredRun.errorMessage ?? "Could not start account limits query.",
      ),
    );
  }
  if (structuredRun.exitCode === 0) {
    const parsed = normalizeStructuredAgyUsage(structuredRun.stdout);
    if (parsed !== null) return parsed;
  }
  if (
    /please sign in|not logged in|not logged into|please log in/i.test(
      structuredRun.stderr,
    )
  ) {
    return providerUsageResultSchema.parse({
      supported: true,
      usage: { status: "unauthenticated" },
    });
  }
  if (/(?:token|session).{0,30}expired/i.test(structuredRun.stderr)) {
    return providerUsageResultSchema.parse({
      supported: true,
      usage: { status: "expired" },
    });
  }

  const fallbackRun = await runUsageCommand(
    command,
    ["--print", "/usage"],
    options,
  );
  if (fallbackRun.kind === "not_installed") {
    return providerUsageResultSchema.parse({
      supported: true,
      usage: { status: "not_installed" },
    });
  }
  if (fallbackRun.kind === "error") {
    return providerUsageResultSchema.parse(
      usageError(
        fallbackRun.errorMessage ?? "Could not start account limits query.",
      ),
    );
  }
  return providerUsageResultSchema.parse(
    fallbackRun.exitCode === 0
      ? normalizeAgyUsage(fallbackRun.stdout)
      : usageError("AGY account limits command failed; check the CLI login."),
  );
}
