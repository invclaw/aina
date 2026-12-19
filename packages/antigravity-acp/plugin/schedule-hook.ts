function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function schedule(input: string): Promise<string> {
  const { BB_CLI, BB_THREAD_ID, BB_PROJECT_ID } = process.env;
  if (!BB_CLI || !BB_THREAD_ID || !BB_PROJECT_ID) {
    return "Scheduling unavailable. Missing BB CLI, project or originating thread.";
  }
  const event = parse(input);
  if (
    !record(event) ||
    event.tool_name !== "schedule" ||
    !record(event.tool_input)
  ) {
    return "Scheduling unavailable. Invalid schedule hook input.";
  }
  const { DurationSeconds, Prompt, CronExpression, TimerCondition } =
    event.tool_input;
  if (
    typeof Prompt !== "string" ||
    !Prompt.trim() ||
    CronExpression ||
    (TimerCondition && TimerCondition !== "never") ||
    (typeof DurationSeconds !== "number" &&
      typeof DurationSeconds !== "string") ||
    !/^[1-9]\d*$/.test(String(DurationSeconds))
  ) {
    return 'Use BB Automations for other schedules with --project "$BB_PROJECT_ID" --target-thread "$BB_THREAD_ID". No timer was created.';
  }
  let child;
  try {
    child = Bun.spawn(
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
        `${DurationSeconds}s`,
        "--prompt",
        Prompt,
        "--json",
      ],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: 8000,
      },
    );
  } catch {
    return "Scheduling unavailable. Could not start the BB CLI.";
  }
  const [status, stdout] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
  ]);
  const created = parse(stdout);
  if (status === 0 && record(created) && typeof created.id === "string") {
    return `BB Automation ${created.id} scheduled for thread ${BB_THREAD_ID}. Do not schedule it again.`;
  }
  if (
    record(created) &&
    record(created.error) &&
    typeof created.error.message === "string"
  ) {
    return `Scheduling unavailable. ${created.error.message.slice(0, 512)}`;
  }
  return "Scheduling status unknown. Check BB Automations before retrying.";
}

const input = await Bun.stdin.text();
if (process.env.AGY_ACP_USE_BB_AUTOMATIONS === "1") {
  let reason: string;
  try {
    reason = await schedule(input);
  } catch {
    reason = "Scheduling status unknown. Check BB Automations before retrying.";
  }
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
} else {
  process.stdout.write("{}\n");
}
