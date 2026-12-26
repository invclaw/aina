import assert from "node:assert/strict";
import test from "node:test";
import { buildResourceBudget, resourceBudget } from "./resource-runtime.mjs";

const GiB = 1024 ** 3;

function selected(overrides = {}) {
  return {
    cpuQuotaPercent: 800,
    memoryHighBytes: 7 * GiB,
    memoryMaxBytes: 8 * GiB,
    workers: 2,
    tasksMax: 1024,
    memorySwapMaxBytes: 0,
    reserveBytes: 2 * GiB,
    ...overrides,
  };
}

await test("a frozen queue budget validates without re-detecting resources", () => {
  const budget = buildResourceBudget("verification", selected(), 2);
  const inherited = resourceBudget("verification", JSON.stringify(budget));
  assert.deepEqual(inherited.selected, selected());
  assert.equal(inherited.workerCapacity, 3);
  assert.equal(
    inherited.vitestWorkers,
    process.env.VITEST_MAX_WORKERS === "1" ? 1 : 2,
  );
});

await test("stale policies, worker increases and package upgrades are rejected", () => {
  const budget = buildResourceBudget("verification", selected(), 2);
  assert.throws(
    () =>
      resourceBudget(
        "verification",
        JSON.stringify({ ...budget, policy: "sha256:stale" }),
      ),
    /stale resource budget/u,
  );
  assert.throws(
    () =>
      resourceBudget(
        "verification",
        JSON.stringify({
          ...budget,
          workerCapacity: 9,
          vitestWorkers: 9,
        }),
      ),
    /Vitest worker budget/u,
  );
  assert.throws(
    () => resourceBudget("package", JSON.stringify(budget)),
    /Cannot upgrade/u,
  );
});

await test("an unsafe selected budget is rejected instead of silently widened", () => {
  assert.throws(
    () =>
      buildResourceBudget(
        "verification",
        selected({ memoryHighBytes: 9 * GiB }),
        1,
      ),
    /Invalid resource limits/u,
  );
});
