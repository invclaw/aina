import { describe, expect, it } from "vitest";
import { canForkToNewWorkspace } from "./fork.js";

describe("fork-to-new-workspace message action", () => {
  it("requires a completed assistant turn, a composer and a forkable thread", () => {
    const reply = {
      role: "assistant",
      experimental_turnCompleted: true,
    } as const;
    expect(canForkToNewWorkspace(reply, true, true)).toBe(true);
    expect(canForkToNewWorkspace(reply, false, true)).toBe(false);
    expect(canForkToNewWorkspace(reply, true, false)).toBe(false);
    expect(
      canForkToNewWorkspace(
        { ...reply, experimental_turnCompleted: false },
        true,
        true,
      ),
    ).toBe(false);
    expect(
      canForkToNewWorkspace(
        { role: "user", experimental_turnCompleted: null },
        true,
        true,
      ),
    ).toBe(false);
  });
});
