import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { buildAntigravityAcp } from "../../scripts/build.mjs";

let buildDir: string;
let scheduleHook: string;
let steerHook: string;

beforeAll(async () => {
  buildDir = mkdtempSync(join(tmpdir(), "agy-hooks-compile-"));
  const { pluginDir } = await buildAntigravityAcp({ outDir: buildDir });
  scheduleHook = join(pluginDir, "schedule-hook.mjs");
  steerHook = join(pluginDir, "steer-hook.mjs");
});

afterAll(() => {
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

test.skipIf(process.platform === "win32")(
  "routes a timer through BB Automations using only the launch thread",
  () => {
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
        spawnSync(process.execPath, [scheduleHook], {
          env: {
            BB_THREAD_STORAGE: dir,
            BB_CLI: cli,
            AGY_ACP_USE_BB_AUTOMATIONS: "1",
            BB_THREAD_ID: "thr_origin",
            BB_PROJECT_ID: "proj_one",
          },
          input: JSON.stringify({
            tool_name: "schedule",
            tool_use_id: "call-123",
            tool_input: {
              DurationSeconds: "30",
              Prompt: prompt,
              targetThreadId: "thr_other",
            },
          }),
          encoding: "utf8",
        });
      for (const result of [invoke(), invoke()]) {
        expect(result.status).toBe(0);
        expect(JSON.parse(result.stdout)).toMatchObject({
          decision: "deny",
          reason: expect.stringContaining("auto_timer"),
        });
      }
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
  },
);

test.skipIf(process.platform === "win32")(
  "routes a timer from AGY's native PreToolUse toolCall envelope",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "agy-schedule-native-"));
    try {
      const cli = join(dir, "bb");
      writeFileSync(
        cli,
        `#!/bin/sh
printf '%s\\0' "$@" >> "$0.args"
echo '{"id":"auto_native"}'
`,
        { mode: 0o755 },
      );
      const result = spawnSync(process.execPath, [scheduleHook], {
        env: {
          BB_CLI: cli,
          AGY_ACP_USE_BB_AUTOMATIONS: "1",
          BB_THREAD_ID: "thr_origin",
          BB_PROJECT_ID: "proj_one",
        },
        input: JSON.stringify({
          hookEventName: "PreToolUse",
          toolCall: {
            name: "schedule",
            id: "call-native",
            args: { DurationSeconds: 45, Prompt: "Follow up" },
          },
        }),
        encoding: "utf8",
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        decision: "deny",
        reason: expect.stringContaining("auto_native"),
      });
      expect(readFileSync(`${cli}.args`, "utf8")).toContain("45s");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("reports unavailable when the BB CLI cannot start and suppresses the native timer", () => {
  const result = spawnSync(process.execPath, [scheduleHook], {
    env: {
      BB_CLI: "/missing/bb",
      AGY_ACP_USE_BB_AUTOMATIONS: "1",
      BB_THREAD_ID: "thr_origin",
      BB_PROJECT_ID: "proj_one",
    },
    input: JSON.stringify({
      tool_name: "schedule",
      tool_input: { DurationSeconds: 30, Prompt: "Follow up" },
    }),
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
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
    const result = spawnSync(process.execPath, [scheduleHook], {
      env: { AGY_ACP_USE_BB_AUTOMATIONS: bbAutomations },
      input: "{}",
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).decision).toBe(expectedDecision);
  },
);

test("compiled steer and schedule hooks stay inert when invoked directly without BB env", () => {
  for (const args of [
    [steerHook, "pre"],
    [steerHook, "post"],
    [scheduleHook],
  ]) {
    const result = spawnSync(process.execPath, args, {
      env: { PATH: "/usr/bin:/bin" },
      input: JSON.stringify({ conversationId: "c1", initialNumSteps: 0 }),
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({});
  }
});
