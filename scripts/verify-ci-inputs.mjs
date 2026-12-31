import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, appendFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cwd = mkdtempSync(join(tmpdir(), "ci-inputs-"));
const serverTests = ["@bb/server#test", "@bb/server#test:harness"];
const consumers = [
  ...serverTests,
  "@bb/plugin-build#test",
  "@bb/agent-runtime#test",
  "@bb/agent-runtime#test:integration",
  "@bb/integration-tests#test",
  "@bb/integration-tests#test:integration",
  "@bb/render-invariants#test:render-invariants",
];
const sdkConsumers = [
  ...serverTests,
  "@bb/plugin-build#generate",
  "bb-plugin-bb-guide#generate:api-index",
  "@bb/agent-runtime#generate:test-bridges",
  "@bb/provider-bridge-protocol#test",
  "@bb/provider-parity#test",
];
const contracts = {
  "docs/provider-plugin-api.md": "@get-bb/plugin-sdk#test",
  "docs/api_to_audit.md": "@get-bb/plugin-sdk#test",
  "docs/lifecycle-diagrams.md": "@bb/domain#test",
};
function hashes() {
  const ids = [
    ...new Set([...consumers, ...sdkConsumers, ...Object.values(contracts)]),
  ];
  const { tasks } = JSON.parse(
    execFileSync(
      resolve("node_modules/.bin/turbo"),
      ["run", ...ids, "--dry=json"],
      { cwd, maxBuffer: 128 * 1024 * 1024 },
    ),
  );
  return Object.fromEntries(
    ids.map((id) => {
      const task = tasks.find((t) => t.taskId === id);
      assert.ok(task?.hash, id);
      return [id, task.hash];
    }),
  );
}
try {
  execFileSync("git", ["checkout-index", "--all", "--prefix=" + cwd + "/"]);
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["add", "."], { cwd });
  const before = hashes();
  mkdirSync(join(cwd, "plugins/provider-codex/.turbo"), { recursive: true });
  const sandboxCache = join(
    cwd,
    "packages/plugin-sdk/src/testing/__tests__/fixtures/vitest-sandbox/node_modules/.vite/vitest",
  );
  mkdirSync(sandboxCache, { recursive: true });
  appendFileSync(join(sandboxCache, "results.json"), "{}");
  assert.deepEqual(hashes(), before);
  const workspace = join(
    cwd,
    "plugins/provider-codex/.turbo/plugin-runtime/.bundled-runtime",
  );
  mkdirSync(workspace, { recursive: true });
  appendFileSync(join(workspace, "publish.lock"), "");
  assert.deepEqual(hashes(), before);
  for (const line of ["first", "second"]) {
    appendFileSync(
      join(cwd, "plugins/provider-codex/.turbo/turbo-test.log"),
      line,
    );
    assert.deepEqual(hashes(), before);
  }
  appendFileSync(
    join(cwd, "plugins/provider-codex/src/ai-service.ts"),
    "\n// probe",
  );
  let previous = hashes();
  for (const id of consumers) assert.notEqual(previous[id], before[id], id);
  for (const [path, id] of Object.entries(contracts)) {
    appendFileSync(join(cwd, path), "\nprobe");
    const after = hashes();
    assert.notEqual(after[id], previous[id], path);
    previous = after;
  }
  appendFileSync(join(cwd, "packages/plugin-sdk/src/index.ts"), "\n// probe");
  const sdkChange = hashes();
  for (const id of sdkConsumers)
    assert.notEqual(sdkChange[id], previous[id], id);
  console.log(
    "Verified plugin and Vitest cache stability, source and contract invalidation",
    before,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
