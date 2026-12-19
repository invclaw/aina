import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const uncertain =
  "Scheduling status unknown. Check BB Automations before retrying.";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function timerRequest(event: unknown) {
  if (
    !record(event) ||
    event.tool_name !== "schedule" ||
    !record(event.tool_input)
  )
    return null;
  const { DurationSeconds, Prompt, CronExpression, TimerCondition } =
    event.tool_input;
  if (
    typeof Prompt !== "string" ||
    !Prompt.trim() ||
    CronExpression ||
    (TimerCondition && TimerCondition !== "never")
  )
    return null;
  if (
    typeof DurationSeconds !== "number" &&
    typeof DurationSeconds !== "string"
  )
    return null;
  if (!/^[1-9]\d*$/.test(String(DurationSeconds))) return null;
  const callId =
    typeof event.tool_use_id === "string" ? event.tool_use_id : undefined;
  return { prompt: Prompt, delay: `${DurationSeconds}s`, callId };
}

async function createTimer(
  command: string[],
  threadId: string,
): Promise<string> {
  const child = Bun.spawn(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 8000,
  });
  const [status, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]).catch(() => [null, ""] as const);
  const created = parse(stdout);
  if (
    status === 0 &&
    record(created) &&
    typeof created.id === "string" &&
    created.id
  ) {
    return `BB Automation ${created.id} scheduled for thread ${threadId}. Do not schedule it again.`;
  }
  if (
    record(created) &&
    record(created.error) &&
    typeof created.error.message === "string"
  ) {
    return `Scheduling unavailable. ${created.error.message.slice(0, 512)}`;
  }
  return uncertain;
}

async function schedule(input: string): Promise<string> {
  const { BB_CLI, BB_THREAD_ID, BB_PROJECT_ID, BB_THREAD_STORAGE } =
    process.env;
  if (!BB_CLI || !BB_THREAD_ID || !BB_PROJECT_ID) {
    return "Scheduling unavailable. Missing BB CLI, project or originating thread.";
  }
  const timer = timerRequest(parse(input));
  if (!timer)
    return 'Use BB Automations for other schedules with --project "$BB_PROJECT_ID" --target-thread "$BB_THREAD_ID". No timer was created.';
  let receipt: string | undefined;
  if (timer.callId && BB_THREAD_STORAGE) {
    const dir = join(BB_THREAD_STORAGE, "antigravity-timers");
    const key = createHash("sha256").update(timer.callId).digest("hex");
    receipt = join(dir, key);
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(receipt, uncertain, { flag: "wx" });
    } catch (error) {
      if (record(error) && error.code === "EEXIST")
        return (await readFile(receipt, "utf8")) || uncertain;
      return "Scheduling unavailable. Cannot record the timer in BB thread storage.";
    }
  }
  const reason = await createTimer(
    [
      BB_CLI,
      "automation",
      "create",
      "--project",
      BB_PROJECT_ID,
      "--target-thread",
      BB_THREAD_ID,
      "--name",
      "Antigravity follow-up",
      "--in",
      timer.delay,
      "--prompt",
      timer.prompt,
      "--json",
    ],
    BB_THREAD_ID,
  ).catch(() => "Scheduling unavailable. Could not start the BB CLI.");
  if (receipt) await writeFile(receipt, reason);
  return reason;
}

const input = await Bun.stdin.text();
if (process.env.AGY_ACP_USE_BB_AUTOMATIONS === "1") {
  const reason = await schedule(input).catch(() => uncertain);
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
} else {
  process.stdout.write("{}\n");
}
