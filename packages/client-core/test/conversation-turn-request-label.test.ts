import { expect, it } from "vitest";
import { turnRequestLabel } from "../src/timeline/conversation-turn-request-label.js";

it("distinguishes receipts, queued prompts and ambiguous delivery", () => {
  const steer = { kind: "steer", isGrouped: false } as const;
  expect(turnRequestLabel({ ...steer, status: "pending" })).toBe(
    "Steer pending",
  );
  expect(
    turnRequestLabel({ ...steer, status: "accepted", delivery: "steer" }),
  ).toBe("Steer");
  expect(
    turnRequestLabel({ ...steer, status: "accepted", delivery: "queued" }),
  ).toBe("Queued");
  expect(turnRequestLabel({ ...steer, status: "rejected" })).toBe(
    "Steer failed",
  );
  expect(turnRequestLabel({ ...steer, status: "unconfirmed" })).toBe(
    "Delivery unknown",
  );
});
