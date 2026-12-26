import assert from "node:assert/strict";
import {
  localCandidate,
  judgeLocal,
  judgeCandidate,
} from "./lib/ci-shadow.mjs";
import { parseCliArgs } from "./local-ci.mjs";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  ReceiptStore,
  computeReceiptInputs,
  definitionDigest,
  evaluateReceipt,
  snapshotOutputs,
} from "./ci-receipts.mjs";
import { executeChecks } from "./lib/ci-execute.mjs";

const GiB = 1024 ** 3;

function workspace() {
  const root = mkdtempSync(join(tmpdir(), "ci-receipts-"));
  mkdirSync(join(root, "out"), { recursive: true });
  writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(join(root, "out/result.txt"), "verified\n");
  return {
    root,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function check(overrides = {}) {
  return {
    id: "expensive-stage",
    gate: "Required PR checks",
    profile: "verification",
    dependencyScope: "none",
    resumable: true,
    outputs: ["out/result.txt"],
    commands: [{ command: "node", args: ["stage.mjs"] }],
    ...overrides,
  };
}

function ctx(root, overrides = {}) {
  return {
    repoRoot: root,
    headSha: "a".repeat(40),
    treeSha: "b".repeat(40),
    baseSha: "c".repeat(40),
    dirty: false,
    executionMode: "docker",
    budget: { turboConcurrency: 4, vitestWorkers: 4 },
    ...overrides,
  };
}

function writePassingReceipt(root, overrides = {}) {
  const target = check(overrides);
  const receipt = computeReceiptInputs({
    check: target,
    ctx: ctx(root),
    imageId: "sha256:image",
  });
  receipt.outputs = snapshotOutputs(target.outputs, { cwd: root });
  receipt.durationMs = 1200;
  const store = new ReceiptStore({ dir: join(root, ".receipts"), cwd: root });
  store.write(receipt);
  return { target, store, receipt };
}

await test("a clean pass is reused only while every bound input and output matches", () => {
  const ws = workspace();
  try {
    const { target, store } = writePassingReceipt(ws.root);
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    assert.equal(store.evaluate(target, expected).valid, true);

    for (const changed of [
      { ...expected, headSha: "d".repeat(40) },
      { ...expected, baseSha: "e".repeat(40) },
      { ...expected, lockfileSha: "sha256:changed" },
      { ...expected, imageId: "sha256:other" },
      { ...expected, mode: "native" },
      { ...expected, definitionHash: "sha256:changed" },
      {
        ...expected,
        effective: { turboConcurrency: 2, vitestWorkers: 4 },
      },
    ]) {
      const result = store.evaluate(target, changed);
      assert.equal(result.valid, false);
      assert.match(result.reason, /changed|dirty/u);
    }

    writeFileSync(join(ws.root, "out/result.txt"), "tampered\n");
    assert.match(store.evaluate(target, expected).reason, /changed output/u);
    rmSync(join(ws.root, "out/result.txt"));
    assert.match(store.evaluate(target, expected).reason, /missing output/u);

    writeFileSync(join(ws.root, "out/result.txt"), "verified\n");
    writeFileSync(
      join(ws.root, "pnpm-lock.yaml"),
      "lockfileVersion: '9.0'\n# changed\n",
    );
    const dirty = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    assert.match(store.evaluate(target, dirty).reason, /lockfileSha/u);
  } finally {
    ws.cleanup();
  }
});

await test("a dirty checkout can never reuse a receipt as clean evidence", () => {
  const ws = workspace();
  try {
    const { target, store } = writePassingReceipt(ws.root);
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root, { dirty: true }),
      imageId: "sha256:image",
    });
    const result = store.evaluate(target, expected);
    assert.equal(result.valid, false);
    assert.match(result.reason, /dirty/u);
  } finally {
    ws.cleanup();
  }
});

await test("Docker receipts without an image identity are never reused", () => {
  const ws = workspace();
  try {
    const target = check();
    const receipt = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: null,
    });
    receipt.outputs = snapshotOutputs(target.outputs, { cwd: ws.root });
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: null,
    });
    const result = evaluateReceipt(receipt, expected);
    assert.equal(result.valid, false);
    assert.match(result.reason, /image identity/u);
  } finally {
    ws.cleanup();
  }
});

await test("a receipt without every declared output is rejected before reuse", () => {
  const ws = workspace();
  try {
    const target = check();
    const receipt = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    const store = new ReceiptStore({ dir: join(ws.root, ".receipts") });
    store.write(receipt);
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    const result = store.evaluate(target, expected);
    assert.equal(result.valid, false);
    assert.match(result.reason, /does not record declared output/u);
  } finally {
    ws.cleanup();
  }
});

await test("receipts bind declared external inputs", () => {
  const ws = workspace();
  try {
    const target = check({
      receiptExternalInputs: () => ({ pluginRef: "sha256:first" }),
    });
    const receipt = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    receipt.outputs = snapshotOutputs(target.outputs, { cwd: ws.root });
    const store = new ReceiptStore({ dir: join(ws.root, ".receipts") });
    store.write(receipt);
    const expected = computeReceiptInputs({
      check: check({
        receiptExternalInputs: () => ({ pluginRef: "sha256:second" }),
      }),
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    const result = store.evaluate(target, expected);
    assert.equal(result.valid, false);
    assert.match(result.reason, /external inputs/u);
  } finally {
    ws.cleanup();
  }
});

await test("checks without outputs expire by default so external state is revalidated", () => {
  const ws = workspace();
  try {
    const target = check({ outputs: [], resumable: true });
    const receipt = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    assert.equal(
      receipt.ttlMs,
      24 * 60 * 60_000,
      "a no-output reusable check must have a bounded TTL",
    );
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
      now: receipt.createdAt + 25 * 60 * 60_000,
    });
    const result = evaluateReceipt(receipt, expected, {
      now: receipt.createdAt + 25 * 60 * 60_000,
    });
    assert.equal(result.valid, false);
    assert.match(result.reason, /expired|external inputs/u);
  } finally {
    ws.cleanup();
  }
});

await test("receipts for mutable external inputs expire", () => {
  const ws = workspace();
  try {
    const target = check({ receiptTtlMs: 1000, outputs: [] });
    const receipt = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
      now: 1000,
    });
    receipt.outputs = [];
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
      now: 5000,
    });
    const fresh = evaluateReceipt(receipt, expected, { now: 1500 });
    assert.equal(fresh.valid, true);
    const expired = evaluateReceipt(receipt, expected, { now: 5000 });
    assert.equal(expired.valid, false);
    assert.match(expired.reason, /expired/u);
  } finally {
    ws.cleanup();
  }
});

await test("corrupt receipts are ignored and removed receipts are misses", () => {
  const ws = workspace();
  try {
    const { target, store } = writePassingReceipt(ws.root);
    const expected = computeReceiptInputs({
      check: target,
      ctx: ctx(ws.root),
      imageId: "sha256:image",
    });
    writeFileSync(store.pathFor(target.id), "{not json");
    assert.equal(store.evaluate(target, expected).valid, false);
    store.remove(target.id);
    assert.equal(store.read(target.id), null);
  } finally {
    ws.cleanup();
  }
});

await test("definition digests track commands, dependency scope and required outputs", () => {
  assert.notEqual(
    definitionDigest(check({ dependencyScope: "workspace" })),
    definitionDigest(check({ dependencyScope: "root" })),
  );
  assert.notEqual(
    definitionDigest(check()),
    definitionDigest(
      check({ commands: [{ command: "node", args: ["other.mjs"] }] }),
    ),
  );
  assert.notEqual(
    definitionDigest(check()),
    definitionDigest(check({ outputs: ["out/other.txt"] })),
  );
});

await test("a late failure reuses the earlier successful stage and reruns the failed and changed work", async () => {
  const ws = workspace();
  const store = new ReceiptStore({
    dir: join(ws.root, ".receipts"),
    cwd: ws.root,
  });
  const context = ctx(ws.root);
  const stageA = check({ id: "stage-a", outputs: [] });
  const stageB = check({ id: "stage-b", outputs: [] });
  const calls = [];
  const first = await executeChecks({
    checks: [stageA, stageB],
    ctx: context,
    imageId: "sha256:image",
    receipts: store,
    execute: async (target) => {
      calls.push(target.id);
      return target.id === "stage-a"
        ? { status: "passed", durationMs: 5000 }
        : {
            status: "failed",
            exitCode: 1,
            durationMs: 100,
            tail: "late failure",
          };
    },
  });
  assert.deepEqual(calls, ["stage-a", "stage-b"]);
  assert.equal(first.failed, true);
  assert.equal(first.results[0].status, "passed");

  calls.length = 0;
  const second = await executeChecks({
    checks: [stageA, stageB],
    ctx: context,
    imageId: "sha256:image",
    receipts: store,
    execute: async (target) => {
      if (target.id === "stage-a") throw new Error("stage-a must be reused");
      calls.push(target.id);
      return { status: "passed", durationMs: 10 };
    },
  });
  assert.deepEqual(calls, ["stage-b"]);
  assert.equal(second.results[0].reused, true);
  assert.equal(second.results[1].reused, false);
  assert.equal(store.read("stage-a").reusedCount, 1);

  calls.length = 0;
  const changed = {
    ...stageA,
    commands: [{ command: "node", args: ["changed.mjs"] }],
  };
  const third = await executeChecks({
    checks: [changed],
    ctx: context,
    imageId: "sha256:image",
    receipts: store,
    execute: async (target) => {
      calls.push(target.id);
      return { status: "passed", durationMs: 10 };
    },
  });
  assert.deepEqual(calls, ["stage-a"]);
  assert.equal(third.results[0].reused, false);
});

await test("non-resumable checks are never read from or written to receipts", async () => {
  const ws = workspace();
  try {
    const store = new ReceiptStore({
      dir: join(ws.root, ".receipts"),
      cwd: ws.root,
    });
    let calls = 0;
    const result = await executeChecks({
      checks: [check({ resumable: false, outputs: [] })],
      ctx: ctx(ws.root),
      imageId: null,
      receipts: store,
      execute: async () => {
        calls += 1;
        return { status: "passed", durationMs: 1 };
      },
    });
    assert.equal(calls, 1);
    assert.equal(result.results[0].reused, false);
    assert.equal(store.read("expensive-stage"), null);
  } finally {
    ws.cleanup();
  }
});

await test("shadow reuse requires a formal, current receipt, and cold or invalid inputs execute again", async (t) => {
  const ws = workspace();
  t.after(ws.cleanup);
  const original = process.env.TURBO_FORCE;
  t.after(() => {
    if (original === undefined) delete process.env.TURBO_FORCE;
    else process.env.TURBO_FORCE = original;
  });
  delete process.env.TURBO_FORCE;
  const { store, target } = writePassingReceipt(ws.root);
  const context = ctx(ws.root);
  let calls = 0;
  async function run({
    args = [],
    imageId = "sha256:image",
    task = target,
  } = {}) {
    const opts = parseCliArgs(args);
    const candidate = localCandidate(
      context,
      opts,
      { checks: [task], unverified: [], skipped: [] },
      [],
    );
    const execution = await executeChecks({
      candidate,
      checks: [task],
      ctx: context,
      receipts: store,
      imageId,
      reuse: opts.resume,
      execute: async () => {
        calls++;
        writeFileSync(join(ws.root, "out/result.txt"), "verified\n");
        return { status: "passed" };
      },
    });
    return judgeLocal(candidate, execution).checks[0].state;
  }
  assert.equal(await run(), "unverified");
  assert.equal(calls, 0);
  assert.equal(
    await run({ args: ["--no-resume", "--no-queue"] }),
    "unverified",
  );
  assert.equal(await run(), "unverified");
  assert.equal(await run({ args: ["--no-resume"] }), "executed-pass");
  assert.equal(await run(), "trusted-reuse");
  const saved = store.read(target.id);
  store.write({ ...saved, shadowPolicy: "old" });
  assert.equal(await run(), "unverified");
  store.write(saved);
  process.env.TURBO_FORCE = "true";
  assert.equal(await run(), "executed-pass");
  delete process.env.TURBO_FORCE;
  for (const invalidate of [
    () => {
      context.treeSha = "d".repeat(40);
    },
    () => {
      context.baseSha = "e".repeat(40);
    },
    () => writeFileSync(store.pathFor(target.id), "{"),
    () => rmSync(join(ws.root, "out/result.txt")),
    () => writeFileSync(join(ws.root, "out/result.txt"), "tampered"),
  ]) {
    invalidate();
    assert.equal(await run(), "executed-pass");
  }
  assert.equal(await run({ imageId: "new" }), "executed-pass");
  const task = check({
    commands: [{ command: "node", args: ["stage.mjs", "--new"] }],
    outputs: [],
  });
  assert.equal(await run({ task, imageId: "new" }), "executed-pass");
  const receipt = store.read(target.id);
  store.write({ ...receipt, createdAt: Date.now() - receipt.ttlMs - 1 });
  assert.equal(await run({ task, imageId: "new" }), "executed-pass");
});

await test("native supplement receipts earn trusted-reuse in combined shadow only when clean, formal, current and not cold-forced", async (t) => {
  const ws = workspace();
  t.after(ws.cleanup);
  const original = process.env.TURBO_FORCE;
  t.after(() => {
    if (original === undefined) delete process.env.TURBO_FORCE;
    else process.env.TURBO_FORCE = original;
  });
  delete process.env.TURBO_FORCE;
  const store = new ReceiptStore({
    dir: join(ws.root, ".receipts"),
    cwd: ws.root,
  });
  const dockerCtx = ctx(ws.root, { executionMode: "docker" });
  const nativeCtx = ctx(ws.root, { executionMode: "native" });
  const forkTask = check({ id: "fork-maintenance", outputs: [] });
  const dockerTask = check({ id: "alpha", outputs: [], resumable: false });

  const dockerCand = localCandidate(
    dockerCtx,
    parseCliArgs(["--docker"]),
    {
      checks: [dockerTask],
      skipped: [],
      unverified: [
        { id: "fork-maintenance", reason: "native only" },
        { id: "actions-cache-usage", reason: "API unavailable" },
      ],
    },
    [],
  );
  const dockerExec = await executeChecks({
    candidate: dockerCand,
    checks: [dockerTask],
    ctx: dockerCtx,
    imageId: "sha256:image",
    receipts: store,
    execute: async () => ({ status: "passed" }),
  });
  const dockerReport = {
    schemaVersion: 2,
    ok: true,
    outcome: "incomplete",
    headSha: dockerCtx.headSha,
    treeSha: dockerCtx.treeSha,
    baseSha: dockerCtx.baseSha,
    dirty: false,
    stage: "fast",
    forced: false,
    platform: "linux",
    environment: { mode: "docker", diagnostics: false },
    results: dockerExec.results,
    coverage: {
      passed: ["alpha"],
      skipped: [],
      unverified: [
        { id: "fork-maintenance", reason: "native only" },
        { id: "actions-cache-usage", reason: "API unavailable" },
      ],
    },
    shadow: judgeLocal(dockerCand, dockerExec),
  };

  async function runNative(args) {
    const opts = parseCliArgs(args);
    const candidate = localCandidate(
      nativeCtx,
      opts,
      { checks: [forkTask], skipped: [], unverified: [] },
      [],
    );
    const execution = await executeChecks({
      candidate,
      checks: [forkTask],
      ctx: nativeCtx,
      imageId: null,
      receipts: store,
      reuse: opts.resume,
      execute: async () => ({ status: "passed", durationMs: 250 }),
    });
    return {
      schemaVersion: 2,
      ok: !execution.failed,
      outcome: "incomplete",
      headSha: nativeCtx.headSha,
      treeSha: nativeCtx.treeSha,
      baseSha: nativeCtx.baseSha,
      dirty: false,
      stage: "fast",
      forced: process.env.TURBO_FORCE === "true",
      platform: "linux",
      environment: {
        mode: "native",
        diagnostics: !opts.nativeSupplement,
        ...(opts.nativeSupplement ? { supplement: true } : {}),
      },
      results: execution.results,
      coverage: {
        passed: execution.results
          .filter((entry) => entry.status === "passed")
          .map((entry) => entry.id),
        skipped: [],
        unverified: [],
      },
      shadow: judgeLocal(candidate, execution),
    };
  }

  const diagFirst = await runNative([
    "--native-diagnostics",
    "--only",
    "fork-maintenance",
  ]);
  assert.equal(judgeCandidate(dockerReport, [diagFirst]).verdict, "unverified");
  assert.equal(store.read("fork-maintenance").shadowPolicy, undefined);

  const formalExec = await runNative(["--native-supplement"]);
  assert.equal(
    formalExec.shadow.checks[0].state,
    "unverified",
    "reusing a diagnostic receipt without shadowPolicy stays unverified",
  );
  assert.equal(
    judgeCandidate(dockerReport, [formalExec]).verdict,
    "unverified",
  );

  const freshFormal = await runNative(["--native-supplement", "--no-resume"]);
  assert.equal(freshFormal.shadow.checks[0].state, "executed-pass");
  assert.equal(store.read("fork-maintenance").shadowPolicy, "local-v1");
  assert.equal(judgeCandidate(dockerReport, [freshFormal]).verdict, "passed");

  const reusedFormal = await runNative(["--native-supplement"]);
  assert.equal(reusedFormal.shadow.checks[0].state, "trusted-reuse");
  const combinedReused = judgeCandidate(dockerReport, [reusedFormal]);
  assert.equal(combinedReused.verdict, "passed");
  assert.equal(
    combinedReused.checks.find((item) => item.id === "fork-maintenance").state,
    "trusted-reuse",
  );

  const expiredAt =
    store.read("fork-maintenance").createdAt +
    store.read("fork-maintenance").ttlMs +
    1;
  assert.equal(
    judgeCandidate(dockerReport, [reusedFormal], { now: expiredAt }).verdict,
    "unverified",
  );

  process.env.TURBO_FORCE = "true";
  const coldFormal = await runNative(["--native-supplement"]);
  assert.equal(coldFormal.results[0].reused, false);
  assert.equal(coldFormal.shadow.checks[0].state, "executed-pass");
  assert.equal(judgeCandidate(dockerReport, [coldFormal]).verdict, "passed");
});
