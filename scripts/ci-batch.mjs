import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import {
  SchedulerStateError,
  batch,
  nightlySlot,
  prepare,
} from "./ci-schedule.mjs";

const { protocol, state, mode, sha, result } = JSON.parse(process.argv[2]);
if (protocol !== 1)
  throw new Error("Unsupported scheduler protocol " + protocol);

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const slot = nightlySlot(new Date());
const response = { protocol, ok: false };
try {
  response.ok = !batch({
    state,
    git,
    head: () => sha,
    prepare,
    manual: mode === "incremental",
    night:
      mode === "incremental"
        ? null
        : mode === "full"
          ? { ...slot, manual: true, day: "manual-" + Date.now() }
          : slot,
  });
} catch (error) {
  console.error(error);
  if (!error.recorded) {
    response.failure = {
      phase: error instanceof SchedulerStateError ? "state" : "scheduler-entry",
      kind: "setup-failed",
    };
    response.error = error.message;
  }
}
writeFileSync(result, JSON.stringify(response));
if (!response.ok) process.exitCode = 1;
