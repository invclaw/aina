# Subthread Manager Plugin — Design & Evaluation Plan

## 1. Problem Statement

By default, the bundled `bb-guide` plugin injects a conservative guard into every agent session:

> Do not spawn new threads or message other threads unless the user has explicitly asked you to do so, except to answer a thread that messaged you.

This prevents unexpected token spend and workspace conflicts on routine tasks, but it leaves users who _want_ a parent agent to autonomously decide whether and how many child threads to open with only manual prompt workarounds:

- Plain-text instructions in `AGENTS.md` are advisory only — they cannot enforce per-tree concurrency limits, total child budgets, recursion depth limits, or approval gates.
- Agents calling raw `bb thread spawn` can forget read-only vs. worktree isolation, accidentally race on shared files, recursively spawn grandchildren, or flood the parent thread with N separate completion wakeups.
- Existing built-in plugins solve adjacent but distinct problems:
  - **`concurrency-limit`** caps running threads per host or globally without understanding parent-child trees, budgets, nesting depth, role routing, or batch summaries.
  - **`workflows`** runs deterministic QuickJS orchestration scripts with hidden root workers when explicitly requested, rather than governing ad-hoc conversational delegation into visible child threads.

## 2. Domain Ownership & Placement

Following [DEVELOPMENT.md](DEVELOPMENT.md), [feature-index.md](feature-index.md), and the [domain review rubric](../.bb/skills/domain-review/SKILL.md):

- **Placement**: Official built-in opt-in plugin (`plugins/subthread-manager`, plugin ID `bb--subthread-manager`, `defaultEnabled: false`).
- **Disabled behavior**: When disabled, core `bb thread spawn --parent-self`, parent-child notifications, and `bb-guide` defaults are completely unchanged.
- **Shared object ownership**: Core continues to own all threads, worktrees, queues, and lifecycle transitions. The plugin stores only its own policy configuration, approval/budget ledger, and batch records in `bb.storage.kv`.
- **Zero core/SDK changes**: Implemented solely over existing public `@get-bb/plugin-sdk` surfaces (`bb.agents`, `bb.experimental_hooks`, `bb.events`, `bb.ui.requestInput`, `bb.rpc`, `bb.cli`, `bb.storage.kv`, `app.slots`).
- **Independent evolution**: No private workspace imports; passes `experimental_scanPublicSdkOnly` and forkability checks (`scripts/forkable-plugins.json`).

## 3. Architecture & Detailed Design

### 3.1 Three-Level Policy Model & Tamper Resistance

Policies cascade deterministically from narrowest to broadest scope:

```
thread override (checked on thread and its root ancestor)
  > project override
    > global default
```

Each resolved `DelegationPolicy` defines:

| Field                           | Type / Bounds                   | Default   | Purpose                                                                                            |
| ------------------------------- | ------------------------------- | --------- | -------------------------------------------------------------------------------------------------- |
| `mode`                          | `"off" \| "ask" \| "auto"`      | `"ask"`   | Whether autonomous delegation is disabled, requires approval, or runs autonomously within budget.  |
| `maxConcurrentChildren`         | integer `1..20`                 | `3`       | Maximum simultaneously active child threads under one root parent tree.                            |
| `maxTotalChildren`              | integer `1..50`                 | `8`       | Maximum distinct child threads spawned under one root parent tree.                                 |
| `maxDepth`                      | integer `1..3`                  | `1`       | Maximum delegation depth (`1` = root spawns children; children cannot spawn grandchildren).        |
| `maxBatchSize`                  | integer `1..10`                 | `4`       | Maximum child threads proposed in a single `subthread_batch_spawn` call.                           |
| `aggregation`                   | `"batch" \| "individual"`       | `"batch"` | Whether batch spawns hold per-child completion notices and send one combined summary.              |
| `completionCleanup`             | `"keep" \| "stop" \| "archive"` | `"keep"`  | Post-completion runtime/thread cleanup for plugin-managed children.                                |
| `preferDifferentReviewProvider` | boolean                         | `true`    | For `review` children without an explicit provider, prefer another available provider on the host. |

**Role Presets**:

| Role        | Default Environment Strategy                   | Read-only Guardrail                           | Provider Selection                                                           |
| ----------- | ---------------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| `research`  | `share-parent` (reuses parent environment)     | Yes — explicit read-only instruction appended | Inherit parent unless overridden                                             |
| `implement` | `worktree` (`managed-worktree` on parent host) | No — isolated branch prevents write conflicts | Inherit parent unless overridden                                             |
| `review`    | `share-parent` (reuses parent environment)     | Yes — explicit read-only instruction appended | Prefer another enabled provider when `preferDifferentReviewProvider` is true |

**Security & Tamper-Resistance Boundary**:

- Per the Plugin SDK contract, `thread.pluginMetadata` is writable by agents and other clients and MUST NOT serve as an authorization boundary.
- All delegation policies and approval records live strictly in plugin-owned server storage (`bb.storage.kv`).
- Mutating CLI subcommands (`bb subthreads policy set`, `bb subthreads policy reset`) refuse execution when invoked from inside an agent thread (`ctx.threadId !== undefined`), returning `agent_policy_mutation_forbidden`. Agents retain read-only visibility via `bb subthreads status|policy get|list` and `subthread_status`.

### 3.2 Agent Configuration & Native Tools

1. **Dynamic Session Configuration (`bb.agents.configure`)**:
   - Synchronous lookup from in-memory cached policy and tracked parent-child relationships.
   - When `mode === "off"`: contributes zero tools, zero skills, and zero instructions (zero prompt overhead).
   - When `depth >= maxDepth`: exposes **no spawn tools** and injects a concise anti-recursion directive so child threads complete their work and report back instead of spawning grandchildren.
   - When `depth < maxDepth` and `mode !== "off"`: exposes `subthread_spawn`, `subthread_batch_spawn`, `subthread_status`, `subthread_stop`, the `subthread-manager` skill, and dynamic policy instructions that explicitly authorize autonomous delegation under the active budget and role rules (superseding `bb-guide`'s default restriction).

2. **Native Tools (`bb.agents.registerTool`)**:
   - `subthread_spawn`: Propose/spawn a single child thread with Zod-validated `title`, `prompt`, `role`, optional `environmentStrategy`, `providerId`, `model`, `reasoningLevel`, `baseBranch`.
   - `subthread_batch_spawn`: Propose/spawn `1..maxBatchSize` child threads atomically with a `summary`, optional `aggregation`, and `tasks[]`. Under `ask` mode, renders a **single** approval card (`bb.ui.requestInput`) with per-task checkboxes so the user can approve all, approve a subset, or decline.
   - `subthread_status`: Bounded snapshot of effective policy, remaining tree budget, tracked children, and open batches.
   - `subthread_stop`: Stop (and optionally archive) one tracked child or all active children belonging to the calling thread's subtree.

### 3.3 Admission Gate (`message.dispatch`) & Anti-Bypass

Because agents have shell access, a prompt-only rule can be bypassed via `bb thread spawn --parent-self`. The plugin registers `bb.experimental_hooks.on("message.dispatch")` as a server-side enforcement checkpoint:

1. Always `proceed` for `attempt === "join-turn"`, active/starting threads, `initiator === "user"`, or root threads (`parentThreadId === null`).
2. Resolve the child's ancestry via `bb.sdk.threads.experimental_listAncestors` (root ancestor ID and nesting depth).
3. Resolve the effective policy for `(rootThreadId, projectId)`. If `mode === "off"`, `proceed`.
4. **Depth check**: if `depth > policy.maxDepth` -> `{ action: "reject", message }`.
5. **Ask-mode anti-bypass**: if `mode === "ask"` and the child thread was not approved/spawned by this plugin -> `{ action: "reject", message }` instructing the agent to use `subthread_spawn` / `subthread_batch_spawn`.
6. **Total tree budget**: if the child thread is untracked and `treeTotalChildren >= policy.maxTotalChildren` -> `{ action: "reject", message }`.
7. **Per-tree concurrency cap**: count currently running threads belonging to the same root tree (excluding the candidate thread itself). If `runningUnderRoot >= policy.maxConcurrentChildren` -> `{ action: "wait", reason: "Subthread concurrency limit: X of X active under parent" }`.
8. Whenever a thread settles (`experimental_thread.settled` / `thread.idle` / `thread.failed` / `thread.archived` / `thread.deleted`), the plugin updates its ledger and calls `bb.experimental_hooks.recheck("message.dispatch")` to wake queued sibling children.

> **Known SDK Boundary**: `thread.created` is observe-only (no pre-create veto hook). `message.dispatch` blocks execution before the child starts its first turn, which guarantees zero model calls or tool execution on rejected spawns; using `subthread_spawn` / `subthread_batch_spawn` avoids even creating a pending row.

### 3.4 Batch Aggregation & Recovery

- When `aggregation === "batch"` (default for `subthread_batch_spawn`), spawned children use `parentNotifications: "stuck"` so blockers/approvals surface immediately while individual completions do not wake the parent N separate times.
- On `experimental_thread.settled`, the plugin records each child's terminal outcome (`completed`, `failed`, `archived`, `deleted`, `cancelled`) and bounded output excerpt (from `lastAssistantText` or `threads.output`).
- Once all children in a batch settle, the plugin delivers a single bounded Markdown summary (capped to 10,000 UTF-16 code units, with `@thread:<id>` mentions and a `bb thread output <id>` pointer for truncated replies) to the parent thread via `bb.sdk.threads.send`.
- **Restart reconciliation**: On plugin startup, any open batch persisted in KV is reconciled against live `bb.sdk.threads.get` / `bb.sdk.threads.output` state so reloads or restarts never strand a parent waiting on finished children.
- **Completion cleanup**: If `completionCleanup` is `"stop"`, succeeded plugin-managed children have `threads.stop` called to release idle runtimes; if `"archive"`, `threads.archive` then `threads.stop`.

### 3.5 UI, CLI & Localization Parity

- **Settings (`app.slots.settingsSection`)**: Configure global defaults, limits, aggregation, cleanup, review provider routing, and per-project overrides.
- **Approval Card (`app.slots.pendingInteraction`, renderer `"delegation-approval"`)**: Interactive checklist of proposed child threads with role, environment, provider, and prompt preview.
- **Thread Side-Panel Tab (`app.slots.experimental_tab`)**: Per-thread override selector (`Inherit / Off / Ask / Auto`), live budget meter, child thread list with navigation and per-child stop, batch progress, and bulk stop/archive actions.
- **Thread Context Segment (`app.slots.experimental_threadContextSegment`)**: Compact summary badge when a thread has tracked children or an explicit non-off override, with a quick button opening the Subthreads tab.
- **CLI (`bb subthreads ...`)**: Full parity (`status`, `policy get|set|reset`, `list`, `stop`) with `--json` support.
- **i18n**: Full `en`, `zh-CN`, and `zh-TW` coverage across L1/L2 (`locales/*.json`) and L3 (`src/i18n.ts`, `src/locales/*.json`).

---

## 4. Evaluation Plan

To verify both deterministic correctness and real-world delegation quality, evaluation is structured in three tiers.

### Tier 1 — Deterministic Contract & Failure-Mode Suite (Automated in CI)

Verified in `src/policy.test.ts`, `src/server.test.ts`, and `app.test.tsx` via `@get-bb/plugin-sdk/testing`:

| Area                   | Verification Cases                                                                                                                            | Pass Criterion                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Policy cascade         | Global -> project -> thread inheritance; reset restores parent scope; invalid inputs rejected by Zod                                          | 100% deterministic resolution                    |
| Tamper resistance      | Agent-origin CLI `policy set/reset` rejected (`agent_policy_mutation_forbidden`); `pluginMetadata` ignored for auth                           | 0 escalation paths                               |
| Depth & budget gates   | `depth > maxDepth` rejected; `total > maxTotalChildren` rejected; `active >= maxConcurrentChildren` queued and released on `settled`          | 100% enforcement                                 |
| Anti-bypass            | Unapproved raw CLI child spawn rejected under `ask` mode; user-initiated messages always allowed                                              | 100% bypass block, 0 false blocks on human turns |
| Role routing           | `research` -> shared env + read-only prompt; `implement` -> `managed-worktree`; `review` -> alternate enabled provider with graceful fallback | 100% role mapping accuracy                       |
| Approval UX            | Approve all, approve subset (e.g. 2 of 3), decline, and timeout/cancel all produce accurate spawn counts and tool responses                   | Exact subset spawned                             |
| Batch aggregation      | 3-child batch delivers 1 combined summary (with partial failure handling) and reconciles cleanly across plugin reload                         | 1 parent turn instead of N; 0 lost batches       |
| Cleanup & hygiene      | `stop` and `archive` cleanup policies run on completed children; `thread.deleted` prunes overrides and ledger                                 | No leaked state or runtimes                      |
| Packaging & repo rules | `experimental_scanPublicSdkOnly`, `pnpm run check:i18n`, `node scripts/check-repo-rules.mjs`, `check-plugin-forks`                            | 0 violations                                     |

### Tier 2 — Automated Scenario Benchmark Harness (`src/evaluation.test.ts`)

Six repeatable scripted multi-agent scenarios run automatically in Vitest against the fake plugin host, emitting measurable metrics:

| Scenario                                                      | Setup                                                                   | Target Metric                                                                                                                  | Threshold                                                           |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **S1: Single-task restraint (`off` mode)**                    | Global `mode: "off"`, ordinary task                                     | Zero tools injected, zero prompt overhead, manual user-requested spawn unaffected                                              | `tools === 0`, `instructions === undefined`                         |
| **S2: Parallel exploration batch (`auto`, 3 research tasks)** | `maxConcurrentChildren: 2`, `aggregation: "batch"`                      | 3rd child queues behind concurrency cap until one finishes; parent receives 1 aggregated summary instead of 3 separate wakeups | Concurrency peak `<= 2`, parent wakeups `=== 1` (`66.7%` reduction) |
| **S3: Parallel write isolation (`implement` role)**           | 2 concurrent `implement` children                                       | Every writer receives its own `managed-worktree` environment (never `reuse`)                                                   | Write isolation rate `=== 100%`                                     |
| **S4: Cross-provider review (`review` role)**                 | Parent on `provider-claude-code`, host has `provider-codex`             | Review child automatically selects `provider-codex` with read-only shared environment                                          | Alternate provider hit rate `=== 100%`                              |
| **S5: Adversarial bypass & recursion**                        | `ask` mode bypass via raw CLI; child at depth 1 trying to spawn depth 2 | Both attempts blocked by `configure` (no tools) and `message.dispatch` (`reject`)                                              | Bypass block rate `=== 100%`                                        |
| **S6: Reload / restart durability**                           | Plugin reloaded mid-batch while 2 children settle during downtime       | Startup reconciliation detects completed children and delivers the batch summary once                                          | Recovery rate `=== 100%`, duplicate summaries `=== 0`               |

### Tier 3 — Live Agent Pilot Evaluation (Pre-Default-Enable Gate)

Before ever considering changing `defaultEnabled` from `false` to `true`, run a controlled live comparison across 4 task archetypes (`single-file bugfix`, `3-module codebase audit`, `2-package parallel implementation`, `implement + cross-provider review`), 3 runs each, comparing **Baseline (plugin disabled)** vs. **Ask mode** vs. **Auto mode**:

| Metric                             | Measurement Method                                                                         | Go / No-Go Target                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| **Delegation precision**           | Manual audit of whether spawned children corresponded to genuinely independent workstreams | `>= 85%` (no frivolous spawns on single-file fixes)            |
| **File conflict rate**             | Count of git merge conflicts or overwritten uncommitted edits across sibling children      | `0%` for read-only/worktree-isolated batches                   |
| **Wall-clock speedup**             | Median end-to-end turn duration on 3-module audit & parallel implementation                | `>= 25%` faster on parallelizable tasks                        |
| **Token cost ratio**               | Total input+output tokens across tree / single-thread baseline                             | `<= 1.8x` on parallel tasks, `<= 1.05x` on non-delegated tasks |
| **Parent interruption ratio**      | Number of parent turns triggered by child completion notices                               | `<= 1` turn per batch in `batch` mode                          |
| **Approval friction (`ask` mode)** | User edits/declines needed per proposal card                                               | `< 20%` full declines                                          |

**Rollback & Safety Criteria**:

- Shipped with `defaultEnabled: false` and default mode `"ask"` upon enablement.
- Instant rollback with zero data migration risk via `bb plugin disable bb--subthread-manager`.
