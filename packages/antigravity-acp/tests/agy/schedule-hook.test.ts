import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const hook = fileURLToPath(
  new URL("../../plugin/schedule-hook.ts", import.meta.url),
);

test("routes a timer through BB Automations using only the launch thread", () => {
  const dir = mkdtempSync(join(tmpdir(), "agy-schedule-"));
  try {
    const cli = join(dir, "bb");
    writeFileSync(
      cli,
      `#!/bin/sh
printf '%s\\0' "$@" >> "$0.args"
echo '{"id":"auto_timer"}'
`,
      { mode: 0o755 },
    );
    const prompt = "Check 'deployment'\n$(echo status)";
    const invoke = () =>
      Bun.spawnSync([process.execPath, hook], {
        env: {
          BB_THREAD_STORAGE: dir,
          BB_CLI: cli,
          AGY_ACP_USE_BB_AUTOMATIONS: "1",
          BB_THREAD_ID: "thr_origin",
          BB_PROJECT_ID: "proj_one",
        },
        stdin: Buffer.from(
          JSON.stringify({
            tool_name: "schedule",
            tool_use_id: "call-123",
            tool_input: {
              DurationSeconds: "30",
              Prompt: prompt,
              targetThreadId: "thr_other",
            },
          }),
        ),
      });
    for (const result of [invoke(), invoke()])
      expect(JSON.parse(result.stdout.toString())).toMatchObject({
        decision: "deny",
        reason: expect.stringContaining("auto_timer"),
      });
    expect(readFileSync(`${cli}.args`, "utf8").split("\0")).toEqual([
      "automation",
      "create",
      "--project",
      "proj_one",
      "--target-thread",
      "thr_origin",
      "--name",
      "Antigravity follow-up",
      "--in",
      "30s",
      "--prompt",
      prompt,
      "--json",
      "",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reports unavailable when the BB CLI cannot start and suppresses the native timer", () => {
  const result = Bun.spawnSync([process.execPath, hook], {
    env: {
      BB_CLI: "/missing/bb",
      AGY_ACP_USE_BB_AUTOMATIONS: "1",
      BB_THREAD_ID: "thr_origin",
      BB_PROJECT_ID: "proj_one",
    },
    stdin: Buffer.from(
      JSON.stringify({
        tool_name: "schedule",
        tool_input: { DurationSeconds: 30, Prompt: "Follow up" },
      }),
    ),
  });
  expect(JSON.parse(result.stdout.toString())).toMatchObject({
    decision: "deny",
    reason: expect.stringContaining("Scheduling unavailable"),
  });
});

test.each([
  { bbAutomations: "1", expectedDecision: "deny" },
  { bbAutomations: "", expectedDecision: undefined },
])(
  "redirects native scheduling according to the launcher setting",
  ({ bbAutomations, expectedDecision }) => {
    const result = Bun.spawnSync([process.execPath, hook], {
      env: { AGY_ACP_USE_BB_AUTOMATIONS: bbAutomations },
      stdin: Buffer.from("{}"),
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString()).decision).toBe(
      expectedDecision,
    );
  },
);
