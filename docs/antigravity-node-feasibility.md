# Feasibility Study: `invclaw/bb#147` — Run Antigravity on BB's Node Runtime and Remove Bun

- **Date**: 2026-12-20
- **Baseline commit**: `dc49571e76` (`origin/main`)
- **Host**: Linux x64, `/root/.local/bin/agy` `1.6.1` (signed in), `/root/.local/bin/bun` `1.4.2`, Node versions under `/root/.nvm/versions/node/`, Electron `45.6.1` from local cache (`/root/.cache/electron/.../electron-v45.6.1-linux-x64.zip`).
- **Isolation**: All live `agy` CLI tests ran with an isolated temp `HOME` containing only a read-only copy of `antigravity-oauth-token`. No repo files, main checkout, running BB service, or real `~/.gemini` state were modified.

## Gate Summary

| #   | Gate Question                                                                                                                      | Verdict | Summary                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `node:sqlite` works unflagged on host Node, bundled standalone/enhanced Node, engines floor, and desktop Electron-as-Node          | **GO**  | Works unflagged on Node `22.23.2`, `24.15.0` (bundled release Node), `24.22.1` (host), `26.12.1`, and Electron `45.6.1` (`ELECTRON_RUN_AS_NODE=1`, Node `24.23.0`). Zero warnings on Node 24+/Electron 45.6.1; `ExperimentalWarning` on stderr only on Node 22.x.                                                                                                                                            |
| 2   | Concurrency with live `agy` CLI (reads, checkpoint fork, compaction) matches Bun without lock errors, partial reads, or corruption | **GO**  | Live `agy 1.6.1` writes WAL-mode DBs. Node and Bun produced byte/row-identical results across Turn 1, Turn 2, checkpoint fork, and compaction (`PRAGMA integrity_check = ok`). Steady-state reads had 0 errors; passing `{ readOnly: true, timeout: 5000 }` also eliminates the brief `SQLITE_BUSY` during initial schema/WAL creation.                                                                      |
| 3   | Node equivalents for `Bun.spawn`, ACP stdio framing, and `Bun.serve` steering endpoint behave identically                          | **GO**  | Verified across Node `22.23.2`/`24.15.0`/`24.22.1` and Electron `45.6.1`, including full Unix-socket steering round trip and live `agy acp` fork/compaction. Three concrete porting nuances (`spawn` async `ENOENT` + signal exit code, `Writable.toWeb(process.stdout)` close hang, async `http.Server.listen`) identified and verified.                                                                    |
| 4   | Hooks execute via BB's Node and Electron-as-Node when invoked by `agy`, preserving BB env scoping and leaving standalone CLI inert | **GO**  | Verified live with `agy 1.6.1` using both Node `24.22.1` and Electron `45.6.1` (on POSIX with `ELECTRON_RUN_AS_NODE=1` scoped inside the hook shell command; Windows uses the documented agy-process exception). Live `PreInvocation`/`PostInvocation` steer injection and `PreToolUse` schedule interception succeeded; standalone `agy` ran 0 hook Node/Electron processes (`~3ms` inert shell fast path). |
| 5   | No new native dependency or install-time download needed                                                                           | **GO**  | Uses only Node built-ins (`node:sqlite`, `node:child_process`, `node:http`, `node:stream`, `node:stream/consumers`) plus existing pure-JS deps (`@agentclientprotocol/sdk`, `@bufbuild/protobuf`) bundled by existing `esbuild`. Removes the ~76 MB bundled Bun binary and `bun-types`.                                                                                                                      |

**Overall Phase 1 Verdict: GO (5/5 gates passed).**

---

## Gate 1: `node:sqlite` Across BB's Runtimes

**Verdict: GO**

> **Timing note:** Study thread `thr_5dxrqrw2fc` completed before the Node port landed (`fbd1aa6bfb`, rebased as `bcbcbaba1e`). Its probe results and plan describe the intended migration; the post-migration evidence is recorded in [`antigravity-baseline.md`](antigravity-baseline.md).

### Target Runtimes Verified

1. **Host Node**: `v24.22.1` (`/root/.nvm/versions/node/v24.22.1/bin/node`)
2. **Standalone/enhanced bundled Node**: `v24.15.0` (pinned in `.github/workflows/fork-release.yml` lines 42, 100, 141, 172, 218; `scripts/fork-release/package-runtime.mjs` copies `process.execPath` into `<runtime>/bin/node`)
3. **Desktop Electron (`apps/desktop/package.json`)**: `electron@45.6.1`, extracted from `/root/.cache/electron/f99b0d5148739f499cd150742d05d943b7049eaef6568de0f2f58c95fcc97bce/electron-v45.6.1-linux-x64.zip` and executed live with `ELECTRON_RUN_AS_NODE=1` (bundles Node `24.23.0`, V8 `15.6.75.95-electron.3a67486a9f260d90`, SQLite `3.54.1`)
4. **Engines floor (`package.json`: `>=22.19.0`; `packages/bb-app/package.json`: `^22.19.0 || ^24.0.0 || ^26.0.0`)**:
   - Tested live on the exact floor `v22.19.0` (`node:sqlite` `3.50.4`, `ExperimentalWarning` on stderr only) and on `v22.23.2`, `v24.15.0`, `v24.22.1`, `v26.12.1` and `v26.7.0`.
   - Upstream Node.js release history: `node:sqlite` was introduced behind `--experimental-sqlite` in Node `v22.5.0` and **unflagged in Node `v22.13.0`** (and `v23.4.0`), six minor releases before BB's `22.19.0` floor (Node.js API docs & release notes at `nodejs.org`).

### Probe Results (Zero CLI Flags)

Command: ran `probe-sqlite.mjs` (creates WAL DB, inserts BLOB, reopens with `new DatabaseSync(dbPath, { readOnly: true })`, reads row + `sqlite_version()`) and `probe-sqlite-details.mjs` (checks `module.builtinModules`, `process.getBuiltinModule("node:sqlite")`, `{ readOnly: true, timeout: 5000 }`, write rejection on read-only handle).

| Runtime                                      | `process.versions.node` | `process.versions.electron` | SQLite Version | `readOnly` + `timeout`               | BLOB type    | `module.builtinModules` | `getBuiltinModule` | Stderr Warnings                                                                       |
| -------------------------------------------- | ----------------------- | --------------------------- | -------------- | ------------------------------------ | ------------ | ----------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| Node `22.23.2`                               | `22.23.2`               | `null`                      | `3.51.3`       | Pass (`ERR_SQLITE_ERROR:8` on write) | `Uint8Array` | `[]` (not listed)       | `function`         | `ExperimentalWarning: SQLite is an experimental feature and might change at any time` |
| Node `22.19.0` (repo floor)                  | `22.19.0`               | `null`                      | `3.50.4`       | Pass (`ERR_SQLITE_ERROR` on write)   | `Uint8Array` | `[]` (not listed)       | `function`         | `ExperimentalWarning: SQLite is an experimental feature and might change at any time` |
| Node `24.15.0` (release)                     | `24.15.0`               | `null`                      | `3.51.3`       | Pass (`ERR_SQLITE_ERROR:8` on write) | `Uint8Array` | `["node:sqlite"]`       | `function`         | None                                                                                  |
| Node `24.22.1` (host)                        | `24.22.1`               | `null`                      | `3.53.4`       | Pass (`ERR_SQLITE_ERROR:8` on write) | `Uint8Array` | `["node:sqlite"]`       | `function`         | None                                                                                  |
| Node `26.12.1`                               | `26.12.1`               | `null`                      | `3.54.0`       | Pass                                 | `Uint8Array` | —                       | —                  | None                                                                                  |
| Electron `45.6.1` (`ELECTRON_RUN_AS_NODE=1`) | `24.23.0`               | `45.6.1`                    | `3.54.1`       | Pass (`ERR_SQLITE_ERROR:8` on write) | `Uint8Array` | `["node:sqlite"]`       | `function`         | None                                                                                  |

### Recorded Warnings & API Differences vs `bun:sqlite`

- **Node 22.x stderr warning**: `ExperimentalWarning: SQLite is an experimental feature and might change at any time` is written to `stderr` on first load in Node 22.x (`22.23.2`). It does not affect `stdout` ACP NDJSON framing, and does not appear in Node 24.15.0, Node 24.22.1, Node 26.12.1, or Electron 45.6.1.
- **Capability probe pitfall on Node 22.x**: `module.builtinModules` omits `"node:sqlite"` on Node `22.23.2` even though both `await import("node:sqlite")` and `process.getBuiltinModule("node:sqlite")` succeed. Diagnostics/capability probes must test `import("node:sqlite")` or `process.getBuiltinModule("node:sqlite")`, never `builtinModules.includes("node:sqlite")`.
- **API differences**:
  - `DatabaseSync` vs `Database`; `.prepare(sql)` vs `.query(sql)`; `{ readOnly: true }` (camelCase) vs `{ readonly: true }`.
  - `node:sqlite` returns row objects with `null` prototype (`Object.create(null)`). Adapter code only reads named properties (`r.idx`, `r.step_payload`, `row.last`, `row?.metadata`), so runtime code is unaffected, but migrated unit tests using strict deep-equality assertions (`expect(row).toEqual(...)`) should account for it.
  - BLOB values return `Uint8Array` (not `Buffer`) in both `bun:sqlite` and `node:sqlite`.

---

## Gate 2: SQLite Concurrency with Live `agy` CLI

**Verdict: GO**

> **Timing note:** Study thread `thr_5dxrqrw2fc` completed before the Node port landed (`fbd1aa6bfb`, rebased as `bcbcbaba1e`). Its probe results and plan describe the intended migration; the post-migration evidence is recorded in [`antigravity-baseline.md`](antigravity-baseline.md).

### Current Adapter SQLite Access Profile

All SQLite opens in `packages/antigravity-acp` are read-only (`{ readonly: true }` with default `busy_timeout = 0`):

- `src/conversation/database.ts`: `verifyHistory()`, `ConversationDb.open()` (kept open across a turn while `StreamPoller` polls every `POLL_INTERVAL_MS = 200ms` via `readAfter()` and `nextStepIndex()`), `readRows()`.
- `src/agy/fork.ts`: `forkLastStep()`, `assertForkCheckpointBoundary()` (two read-only DB handles), `turnCheckpoint()`. (The fork copy itself is executed by `agy acp` via `session/fork`.)
- `src/acp/agent.ts`: `readObservedModelFromConversationDb()` (reads `metadata` BLOB), plus `forkLastStep()` after `compactConversation()`.

Baseline comparison (`compare-sqlite-defaults.mjs`) confirmed identical defaults across `bun 1.4.2`, `node 22.23.2`, `node 24.15.0`, `node 24.22.1`, and Electron `45.6.1`: `PRAGMA busy_timeout = 0`, WAL visibility across concurrent connections, snapshot isolation during `BEGIN IMMEDIATE` uncommitted transactions, and `Uint8Array` BLOB decoding.

### Live `agy 1.6.1` Concurrency Prototype (`live-concurrency.mjs`)

Against `/root/.local/bin/agy` `1.6.1` (model `gemini-4-hydrogen-low`) in temp `HOME`, polling at **50ms** (4x faster than the adapter's 200ms):

1. **Turn 1 (new conversation + shell tool execution)**:
   - `agy` created `7bda6823-2f97-4562-be00-d23235f79f61.db` in **`wal` journal mode** (`.db-wal` and `.db-shm` observed).
   - Node poller (`node:sqlite`, `{ readOnly: true }`, keep-open): `194` polls, `4` incremental snapshots (`idx` 0→3), `0` read errors, `0` non-monotonic reads, `0` partial/corrupt BLOBs, `1` transient `openError` at poll 63 (`ERR_SQLITE_ERROR`, `errcode: 5`, `'database is locked'`) ~150ms before step 0 was committed (during initial `CREATE TABLE` + `PRAGMA journal_mode=WAL` lock). Retry on poll 64 succeeded immediately, matching `ConversationDb.open()`'s existing catch-and-retry path.
   - Bun poller (`bun:sqlite`, `{ readonly: true }`, keep-open): `195` polls, `4` snapshots (`idx` 0→3), `0` open/read errors.
   - Post-turn Node vs Bun full DB inspection: **identical (`true`)**, `lastStep: 3`, `users: 1, agents: 2`, `PRAGMA integrity_check: ok`. Checkpoint: `step-3`.
2. **Turn 2 (append to existing WAL conversation)**:
   - Node poller (keep-open): `109` polls, `maxIdx: 6`, `0` open errors, `0` read errors, `0` non-monotonic reads.
   - Bun poller (reopen-every-poll): `109` polls, `maxIdx: 6`, `0` open errors, `0` read errors.
   - Post-turn Node vs Bun full DB inspection: **identical (`true`)**, `lastStep: 6`, `users: 2, agents: 3`.
3. **Checkpoint Fork (`agy acp` `session/fork` at `step-3` via Node `spawn` + `ndJsonStream`)**:
   - Fork created `d6916b19-9525-474c-b23b-e8f4d0501caa` while Node concurrently polled source DB (`38` reopen polls, `0` open errors, `0` read errors).
   - Boundary check (`assertForkCheckpointBoundary` query): source `<= 3` (`users: 1, agents: 2`) === forked (`users: 1, agents: 2`), `boundaryExactMatch: true`.
   - Node vs Bun full DB inspection: **identical (`true`)**, `PRAGMA integrity_check: ok`.
4. **Compaction (`agy acp` `session/resume` + `/compact` via Node `spawn` + `ndJsonStream`)**:
   - Returned `{"stopReason":"end_turn","usage":{...}}` with `available_commands_update` and `usage_update` notifications.
   - Concurrent Node poller: `193` polls, `0` open errors, `0` read errors, `0` non-monotonic reads, `0` partial bytes.
   - Post-compact Node vs Bun inspection: **identical (`true`)**, `lastStep: 9`, `PRAGMA integrity_check: ok`.

### Deterministic Stress Comparison (`stress-runner.mjs`)

5 trials × 300 rapid WAL inserts + `PRAGMA wal_checkpoint(PASSIVE)` every 50 rows, with reader spinning from before DB creation (2ms poll interval):

| Reader Configuration                            | Trials | Total Reads | `busyOpen` (initial setup race) | `busyRead` | Non-monotonic | Corrupt BLOBs | All Reached Final Row (`idx=299`) |
| ----------------------------------------------- | ------ | ----------- | ------------------------------- | ---------- | ------------- | ------------- | --------------------------------- |
| `bun:sqlite` (`timeout=0`, current)             | 5      | 2,025       | 30                              | 0          | 0             | 0             | `true`                            |
| `node:sqlite` (`timeout=0`)                     | 5      | 1,978       | 21                              | 0          | 0             | 0             | `true`                            |
| `node:sqlite` (`timeout=5000`, Node 24.22.1)    | 5      | 1,939       | **0**                           | 0          | 0             | 0             | `true`                            |
| `node:sqlite` (`timeout=5000`, Electron 45.6.1) | 5      | 1,776       | **0**                           | 0          | 0             | 0             | `true`                            |

**Findings**: At `timeout=0`, `node:sqlite` matches `bun:sqlite` identically (both only hit `SQLITE_BUSY` during initial schema/WAL creation, with zero steady-state read errors). Passing `{ readOnly: true, timeout: 5000 }` on `DatabaseSync` eliminates even the initial-open busy race while keeping read-only semantics. In `ConversationDb.open()`, the `catch` block should explicitly close `db` if the `sqlite_master` query throws so FDs are not leaked until GC.

---

## Gate 3: `Bun.spawn`, ACP Stdio Framing, and `Bun.serve` Steering Parity

**Verdict: GO**

> **Timing note:** Study thread `thr_5dxrqrw2fc` completed before the Node port landed (`fbd1aa6bfb`, rebased as `bcbcbaba1e`). Its probe results and plan describe the intended migration; the post-migration evidence is recorded in [`antigravity-baseline.md`](antigravity-baseline.md).

### 1. `Bun.spawn` / `Bun.Subprocess` -> `node:child_process.spawn`

Tested in `proto-q3-spawn-compare.mjs` (`bun 1.4.2` vs `node 24.22.1` vs Electron `45.6.1`) and against live `agy acp` (fork + compaction in `live-concurrency.mjs`):

- Stdout/stderr capture and `SIGINT` cancellation work across Node and Electron.
- **Two behavioral differences to handle in Phase 2**:
  1. **Signal exit code**: On `SIGINT`, `Bun.spawn.exited` resolves to `130` (`128 + SIGINT`); Node's `close` event passes `(code: null, signal: "SIGINT")`. Porting should normalize `code ?? (signal ? 128 + (os.constants.signals[signal] ?? 0) : 1)` so non-zero signal exits cannot be mistaken for `0` or `null`.
  2. **Missing binary (`ENOENT`)**: `Bun.spawn` throws synchronously (`try { child = spawnAgy(...) } catch` in `src/acp/adapter.ts:274`), whereas `node:child_process.spawn` emits an asynchronous `'error'` event. Phase 2 must attach an `'error'` listener on the `ChildProcess` and surface it through the `exited` / outcome path to prevent unhandled `'error'` crashes.

### 2. ACP `stdin`/`stdout` Framing (`@agentclientprotocol/sdk@1.9.0` `ndJsonStream`)

Tested in `proto-q3-acp-client.mjs` / `proto-q3-acp-server.mjs` with deliberate mid-frame byte splitting, 10 sequential `session/new` requests, >4 KB `session/update` notifications, and clean EOF shutdown:

- `node-24.22.1`: 10/10 sessions, 10/10 updates (>4 KB), `exitCode: 0`, `stderrLen: 0`
- `node-24.15.0`: 10/10 sessions, 10/10 updates (>4 KB), `exitCode: 0`, `stderrLen: 0`
- `node-22.23.2`: 10/10 sessions, 10/10 updates (>4 KB), `exitCode: 0`, `stderrLen: 0`
- `electron-45.6.1` (`ELECTRON_RUN_AS_NODE=1`): 10/10 sessions, 10/10 updates (>4 KB), `exitCode: 0`, `stderrLen: 0`
- **Subtlety discovered**: Calling `writer.close()` on `Writable.toWeb(process.stdout)` hangs indefinitely (Node exit 13: unsettled top-level await) because `process.stdout.end()` does not emit `'finish'` on stdio streams. For `src/acp/server.ts`, use a small custom `WritableStream<Uint8Array>` wrapping `process.stdout.write(chunk, cb)` (matching today's `stdoutWritable()`) paired with `Readable.toWeb(process.stdin)`. For spawned `child.stdin`/`child.stdout` pipes (`fork.ts`, `compact.ts`), `Writable.toWeb(child.stdin)` and `Readable.toWeb(child.stdout)` close cleanly (verified live against `agy acp`).

### 3. `Bun.serve({ unix })` Steering Endpoint -> `node:http.createServer`

Tested in `proto-q3-steer-server.mjs` + `proto-q3-steer-hook.mjs` (ported from `plugin/steer-hook.ts` using `node:http` + `node:stream/consumers`):

- Pre-invocation FIFO batch claim (Node hook): `{"injectSteps":[{"userMessage":"steer-first"},{"userMessage":"steer-second"}]}`
- Post-invocation claim (Electron-as-Node hook): `{"injectSteps":[{"userMessage":"steer-post"}],"terminationBehavior":"force_continue"}`
- Stale `x-agy-acp-owner` (`409`): hook outputs `{}` and queue remains untouched (`remainingQueue: 1`)
- Conversation mismatch (`409`): hook outputs `{}` and queue remains untouched
- Missing `AGY_ACP_STEER_IPC`: hook exits `0` with `{}`
- Keep-alive client connection active during `ipc.close()` (`server.close()` + `server.closeAllConnections()` + `fs.rmSync(socketPath, { force: true })`): completed in **`1ms`** and unlinked socket (`socketCleaned: true`).
- **Porting note**: Unlike `Bun.serve({ unix })`, `http.Server.listen(socketPath)` binds asynchronously. `SteerIpc` creation must `await` the `'listening'` event before spawning `agy` (`Adapter.runAgy` is already `async`).

---

## Gate 4: Hook Execution via BB's Node and Electron-as-Node

**Verdict: GO**

> **Timing note:** Study thread `thr_5dxrqrw2fc` completed before the Node port landed (`fbd1aa6bfb`, rebased as `bcbcbaba1e`). Its probe results and plan describe the intended migration; the post-migration evidence is recorded in [`antigravity-baseline.md`](antigravity-baseline.md).

### Live `agy 1.6.1` End-to-End Verification (`proto-q4-hooks.mjs`)

1. **Hook bundle format & Bun→Node upgrade**:
   - Installed a legacy Bun-style `agy-acp-steer` plugin (`.ts` files, `$BB_AGY_BUN`), then upgraded via `agy plugin install <new-bundle>` (compiled `.mjs` files, `$BB_AGY_NODE`).
   - Result: single plugin registration (`beforeCount: 1, afterCount: 1, enabled: true`), legacy `.ts` files cleanly replaced (`["hooks.json","plugin.json","schedule-hook.mjs","steer-hook.mjs"]`).
2. **Hook shell command scoping for Node + Electron-as-Node**:
   ```sh
   if [ -n "$BB_AGY_NODE" ]; then ELECTRON_RUN_AS_NODE=1 exec "$BB_AGY_NODE" ./steer-hook.mjs pre; else echo '{}'; fi
   ```
   - `packages/provider-bridge-protocol/src/bridge-kit/bridge-runtime-env.ts` strips `ELECTRON_RUN_AS_NODE` from provider child environments so user commands run by `agy` do not inherit it. Setting `ELECTRON_RUN_AS_NODE=1` directly inside the hook's `exec` command guarantees Electron runs hooks as Node even when `ELECTRON_RUN_AS_NODE` is unset in `agy`'s env, while standard `node` binaries ignore it.
3. **Live `agy 1.6.1` runs**:
   - **Case A — Host Node `24.22.1` (`BB_AGY_NODE=/root/.nvm/versions/node/v24.22.1/bin/node`)**:
     - `PreInvocation`, `PreToolUse` (`schedule`), and `PostInvocation` all executed inside Node `24.22.1` with `AGY_ACP_STEER_IPC`, `AGY_ACP_STEER_OWNER`, `AGY_ACP_USE_BB_AUTOMATIONS=1`, `BB_CLI`, and `BB_THREAD_ID` intact.
     - `PostInvocation` injected a mid-turn steer with `terminationBehavior: "force_continue"`; `agy` continued the turn and output `STEER_NODE_OK` (`exit: 0`).
   - **Case B — Desktop Electron `45.6.1` (`BB_AGY_NODE=.../electron`, `ELECTRON_RUN_AS_NODE` explicitly unset on `agy`)**:
     - `PreInvocation`, `PreToolUse` (`schedule`), and `PostInvocation` all executed inside Electron `45.6.1` (`node: "24.23.0"`, `electron: "45.6.1"`) with no GUI/Chromium launch.
     - `PostInvocation` steer injection forced continuation and `agy` output `STEER_ELECTRON_OK` (`exit: 0`).
   - **Case C — Standalone `agy 1.6.1` (no `BB_AGY_NODE` in env)**:
     - `exit: 0`, `stdout: STANDALONE_OK`, **`newHookExecutions: 0`** (completely inert; only `/bin/sh` `echo '{}'` ran).
4. **Schedule hook `BB_CLI` + idempotent receipt verification (`bench-hooks.mjs`)**:
   - Ported `schedule-hook.mjs` (`node:child_process.execFile` with `timeout: 8000` + `node:stream/consumers`) verified on both Node `24.22.1` and Electron `45.6.1`: returns `{"decision":"deny","reason":"BB Automation auto_proto_147 scheduled ..."}` and replays the cached `BB_THREAD_STORAGE` receipt on duplicate `tool_use_id`.
5. **Hook startup latency (5-run average, vs 10,000ms hook timeout)**:
   - Standalone `/bin/sh` inert path: **3 ms**
   - Bun `1.4.2`: **39 ms**
   - Node `24.22.1`: **66 ms** (+27 ms)
   - Node `24.15.0`: **74 ms** (+35 ms)
   - Electron `45.6.1` (`ELECTRON_RUN_AS_NODE=1`): **110 ms** (+71 ms; ~1.1% of hook timeout)
6. **Compiling hooks to `.mjs`**: Bundling `steer-hook.ts` and `schedule-hook.ts` to `.mjs` via the existing `esbuild` step in `packages/antigravity-acp/scripts/build.mjs` avoids Node 22.x `ExperimentalWarning: Type Stripping` and TypeScript strip-only syntax limits.

---

## Gate 5: Footprint (No New Native Dependencies or Install-Time Downloads)

**Verdict: GO**

> **Timing note:** Study thread `thr_5dxrqrw2fc` completed before the Node port landed (`fbd1aa6bfb`, rebased as `bcbcbaba1e`). Its probe results and plan describe the intended migration; the post-migration evidence is recorded in [`antigravity-baseline.md`](antigravity-baseline.md).

- **Runtime dependencies**: `packages/antigravity-acp/package.json` depends only on `@agentclientprotocol/sdk@1.9.0` and `@bufbuild/protobuf@2.16.0` (both pure JS/TS, already bundled into `dist/agy-entry.mjs` by existing `esbuild`). All Bun replacements use Node built-ins (`node:sqlite`, `node:child_process`, `node:http`, `node:stream`, `node:stream/consumers`).
- **Native dependencies added**: **0**. No `@electron/rebuild`, `node-gyp`, or prebuild downloads.
- **Install-time downloads added**: **0**.
- **Dependencies removed**:
  - `scripts/fork-release/enhanced/package.json` optional dependencies `@oven/bun-linux-aarch64` and `@oven/bun-linux-x64-baseline` and the staged `<runtime>/enhanced/bun` binary (**~76 MB** uncompressed on Linux x64, measured from `/root/.bun/bin/bun`).
  - `packages/antigravity-acp/package.json` devDependency `bun-types@1.3.14`.

---

## Migration Size Estimate

Medium, well-bounded single-PR port (~30–40 production/build/doc files + 43 existing adapter test files migrated from `bun:test` to Vitest):

1. **Adapter runtime port (`packages/antigravity-acp`, 14 source/hook/build files, ~3,200 LOC total — mostly targeted replacements)**:
   - SQLite (3 files): `src/conversation/database.ts`, `src/agy/fork.ts`, `src/acp/agent.ts` -> `node:sqlite` `DatabaseSync` (`{ readOnly: true, timeout: 5000 }`, `.prepare()`, close-on-error in `ConversationDb.open`).
   - Subprocess & cancellation (4 files): `src/agy/process.ts`, `src/agy/fork.ts`, `src/agy/compact.ts`, `src/acp/adapter.ts` -> `node:child_process.spawn` with signal exit-code normalization and async `'error'` handling.
   - ACP stdio (1 file): `src/acp/server.ts` -> custom `stdoutWritable()` over `process.stdout.write` + `Readable.toWeb(process.stdin)`.
   - Steering IPC (2 files): `src/acp/steering.ts` -> async `node:http.createServer` on Unix socket + `closeAllConnections()`; `src/acp/adapter.ts` -> await `SteerIpc.create(...)`, set `BB_AGY_NODE: process.execPath`.
   - Hooks & build (4 files): `plugin/steer-hook.ts`, `plugin/schedule-hook.ts`, `plugin/hooks.json`, `scripts/build.mjs` (compile hooks to `.mjs`, emit `BB_AGY_NODE` + `ELECTRON_RUN_AS_NODE=1`, drop `external: ["bun:*"]`, update `src/agy/hooks.ts` `pluginFiles` to `.mjs`, keep `bb-version` upgrade/repair path).
2. **Adapter test migration (`packages/antigravity-acp/tests/`, 43 test files, ~8,370 LOC)**:
   - Mechanical migration from `bun:test` / `bun:sqlite` / `Bun.spawn` / `Bun.file` to repository-standard Vitest (`sharedWorkerProjects` from `vitest.shared.ts`) + `node:sqlite` + `node:child_process`, plus `packages/antigravity-acp/package.json` & `tsconfig.json` (`@types/node`).
3. **Plugin availability, launcher & packaging (~10–15 files)**:
   - `plugins/provider-antigravity/server.ts` & `host.ts`: remove `if (!enhancedBin()) return;`, resolve bundled adapter & hook assets inside the plugin/package for source runs, desktop, npm/standalone, and enhanced distributions, spawn via `process.execPath` (with `ELECTRON_RUN_AS_NODE=1` when `process.versions.electron` is present), and surface missing-capability diagnostics (e.g., missing `node:sqlite`) without hiding the provider.
   - `scripts/fork-release/enhanced/{agy.mjs,stage.mjs,package.json,package-lock.json,launch.test.mjs,smoke.mjs}` & `packages/bb-app/src/app-update/linux-fork.ts`: remove Bun staging/deps, update `bb-agy` launcher to run on BB's Node (note `process.execve` is POSIX-only — fine for Linux enhanced `agy.mjs`, avoid in cross-platform plugin code).
   - `packages/bundled-plugins` / `plugins/provider-antigravity` bundling: ensure compiled `agy-entry.mjs` and `plugin/` hook bundle are emitted into bundled plugin assets (unpacked under `app.asar.unpacked/node_modules/**` on Electron desktop).
4. **Diagnostics, docs, and acceptance tests (~8–10 files)**:
   - Diagnostics schema/CLI/SDK/Settings (`plugins/provider-antigravity/src/rpc.ts`, `server.ts`, `settings-section.tsx`): report adapter runtime.
   - Docs: `docs/adr/0006-single-antigravity-provider.md`, `GLOSSARY.md`, `docs/agy-acp.md`, `packages/templates/src/templates/bb-guide-providers.md`, `packages/antigravity-acp/README.md`.
   - Tests: extend `smoke-runtime --agy-baseline` for source/no-Bun/enhanced, add concurrency test, Bun→Node hook upgrade test, missing-`node:sqlite` diagnostic test.

---

## Remaining Risks & Implementation Guardrails

1. **Desktop ASAR path resolution**: `apps/desktop/electron-builder.config.json` sets `"asar": true` and `"asarUnpack": ["dist/bb-app-bridge.mjs", "node_modules/**"]`. External `agy plugin install <hookBundleDir>` and child spawns of `agy-entry.mjs` cannot read files inside `.asar`; plugin asset resolution must guarantee an unpacked filesystem path (`app.asar.unpacked/...`), and must be verified on packaged macOS/Windows desktop builds.
2. **Electron `ELECTRON_RUN_AS_NODE` propagation boundary**: `withoutBridgeRuntimeEnv()` in `packages/provider-bridge-protocol/src/bridge-kit/bridge-runtime-env.ts` strips `ELECTRON_RUN_AS_NODE` for provider processes. Spawning `agy-entry.mjs` via `process.execPath` on packaged desktop requires explicitly re-injecting `ELECTRON_RUN_AS_NODE=1` on the adapter process (just like `bridge.ts:557` does for MCP stdio). On POSIX it stays stripped on `agy` and is scoped inside the hook command (`ELECTRON_RUN_AS_NODE=1 exec "$BB_AGY_NODE" ...`). On Windows Electron the final implementation keeps it on the native `agy` process so the generated hook command can be shell-free; this is documented in ADR 0006 and remains unverified on a live Windows host.
3. **Paths with spaces & macOS/Linux AppImage exec paths**: macOS app paths (e.g., `/Applications/My BB.app/Contents/MacOS/BB`) can contain spaces; `$BB_AGY_NODE` must stay double-quoted in `hooks.json`. On Linux AppImage, `process.execPath` points inside the mounted `APPDIR` (`/tmp/.mount_...`), which stays valid while BB runs, matching the hook's lifetime during an active turn.
4. **Windows hook and IPC limitations (documented out-of-scope / best-effort)**: `hooks.json` uses POSIX `/bin/sh` syntax (`if [ -n "$BB_AGY_NODE" ]; ...`) and `adapter.ts` disables Unix-socket `SteerIpc` on `win32`. On Windows, chat, model discovery, checkpoint forks, and compaction work on Node/Electron, while mid-turn steering and POSIX-shell hooks remain best-effort unless explicitly expanded later. Also avoid `node:process.execve` (POSIX-only) in any cross-platform launcher path.
5. **Node 22.x stderr warning & `builtinModules` omission**: On Node `22.19`–`22.x`, `node:sqlite` logs `ExperimentalWarning` to `stderr` and is absent from `module.builtinModules`. Ensure no diagnostic JSON parser reads `stderr`, and probe `node:sqlite` by importing it (or `process.getBuiltinModule("node:sqlite")`).
6. **Upstream `bun:test` → Vitest test parity**: 43 test files (~8.4k LOC) rely on `bun:test` mocks (`mock()`, `spyOn()`) and `Bun.spawn`/`Bun.file`. Keep test assertions focused on observable behavior and watch for `null`-prototype row objects from `node:sqlite` in deep-equality checks.
7. **Live macOS & Linux ARM64 verification**: This study verified Linux x64 (Node 22/24/26 + Electron 45.6.1). Packaged macOS desktop (registration, chat, fork, hooks under `BB.app/Contents/MacOS/BB`) and Linux ARM64 remain Phase 2 release verification items per `#147`.

---

Phase 2 implementation and verification evidence is recorded in [antigravity-baseline.md](antigravity-baseline.md).
