import assert from "node:assert/strict";
import test from "node:test";
import { classifyCheck, evaluateShaChecks } from "./ci-status.mjs";

await test("classifies macOS runner capacity cancellation separately from test failures", () => {
  const result = classifyCheck(
    {
      id: 1,
      name: "Package Smoke (macos-15, Node 22.x)",
      status: "completed",
      conclusion: "cancelled",
    },
    [
      {
        message:
          "The job was not acquired by Runner of type hosted even after multiple attempts",
      },
    ],
  );
  assert.equal(result.category, "runner-capacity");
  assert.match(result.reason, /not acquired by Runner/u);
});

await test("classifies timeout annotations distinctly from assertion failures", () => {
  const timeout = classifyCheck(
    {
      id: 2,
      name: "Windows tests (server-1, Node 22.x)",
      status: "completed",
      conclusion: "failure",
    },
    [{ message: "TestTimeoutError: Test timed out in 15000ms." }],
  );
  assert.equal(timeout.category, "timeout");

  const assertion = classifyCheck(
    {
      id: 3,
      name: "Tests (server-1, ubuntu-latest, Node 22.x)",
      status: "completed",
      conclusion: "failure",
    },
    [{ message: "AssertionError: expected 1 to be 2" }],
  );
  assert.equal(assertion.category, "test-failure");
});

await test("evaluates exact SHA required checks, keeping latest run per name and flagging missing required contexts", () => {
  const snapshot = evaluateShaChecks({
    sha: "abcdef1234567890",
    requiredContexts: ["Required PR checks", "safari", "bb box"],
    checkRuns: [
      { id: 10, name: "safari", status: "completed", conclusion: "failure" },
      { id: 20, name: "safari", status: "completed", conclusion: "success" },
      {
        id: 30,
        name: "Required PR checks",
        status: "completed",
        conclusion: "success",
      },
    ],
  });
  assert.deepEqual(snapshot.missingRequired, ["bb box"]);
  assert.equal(snapshot.passedCount, 2);
  assert.equal(snapshot.requiredComplete, false);
  assert.equal(snapshot.requiredPassed, false);
});

await test("shadow keeps legacy skipped and neutral passes separate from coverage", () => {
  const sha = "a".repeat(40);
  for (const conclusion of [
    "neutral",
    "skipped",
    "cancelled",
    "success",
    "failure",
  ]) {
    const run = {
      id: 1,
      name: "build",
      head_sha: sha,
      status: "completed",
      conclusion,
      app: { slug: "github-actions" },
    };
    const input = { sha, requiredContexts: ["build"], checkRuns: [run] };
    const result = evaluateShaChecks(input);
    assert.equal(
      result.requiredPassed,
      ["neutral", "skipped", "success"].includes(conclusion),
    );
    assert.equal(result.shadow.verdict, "unverified");
    assert.equal(result.shadow.checks[0].state, "unverified");
    assert.equal(
      result.shadow.checks[0].reason,
      conclusion === "success"
        ? "unverified workflow origin and candidate tree"
        : conclusion,
    );
    assert.equal(
      evaluateShaChecks({ ...input, pr: { headRefOid: "b".repeat(40) } }).shadow
        .checks[0].reason,
      "wrong SHA",
    );
    assert.equal(
      evaluateShaChecks({ ...input, checkRuns: [{ ...run, head_sha: "old" }] })
        .shadow.checks[0].reason,
      "wrong SHA",
    );
  }
  const empty = evaluateShaChecks({ sha, requiredContexts: [], checkRuns: [] });
  assert.equal(empty.requiredPassed, true);
  assert.equal(empty.shadow.verdict, "unverified");
});
