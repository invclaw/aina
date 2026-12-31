---
name: subthread-manager
description: "Delegate independent subtasks to child threads under Subthread manager policies, budgets, role presets, and batch summaries, or inspect and configure delegation policy via `bb subthreads`."
---

# Subthread manager

Use the Subthread manager tools when a task splits cleanly into independent workstreams and this thread's active policy allows delegation (`ask` or `auto`).

## When to delegate vs. stay in one thread

- **Stay in one thread (spawn 0 children)** for single-file edits, tightly coupled steps, or quick checks that take fewer turns than coordinating a child thread.
- **Spawn child threads (typically 2–4)** when workstreams are genuinely independent:
  - Parallel read-only exploration across separate subsystems (`role: "research"`).
  - Parallel independent implementations across non-overlapping areas (`role: "implement"` — each child automatically gets its own git worktree).
  - Fresh-context code review after committing changes (`role: "review"` — automatically prefers a different enabled provider when available and enforces read-only review).

## Tools

- `subthread_spawn`: Start a single child thread under the current thread.
- `subthread_batch_spawn`: Propose and start `1..maxBatchSize` child threads together. Prefer this when spawning multiple children so `ask` mode presents one consolidated approval card and `batch` aggregation delivers one combined summary when all children finish.
- `subthread_status`: Inspect the active policy, remaining concurrency and total budgets, tracked children, and open batches.
- `subthread_stop`: Stop (and optionally archive) one or all active child threads in this thread's subtree.

## Working rules

- Prefer `subthread_spawn` and `subthread_batch_spawn` over raw `bb thread spawn` so role routing, isolation, approval cards, budgets, and batch summaries apply automatically.
- Write self-contained child prompts: child threads do not inherit this thread's conversation history. State the objective, file/module scope, constraints, verification steps, and desired report format.
- Never poll child threads with `sleep` loops. Wait for the batch summary or child notification (end your turn or continue independent work).
- Respect depth limits: child threads at maximum depth cannot spawn further children.

## CLI reference

```sh
bb subthreads status [--thread <id>] [--project <id>] [--json]
bb subthreads policy get [--scope global|project|thread] [--project <id>] [--thread <id>] [--json]
bb subthreads list [--thread <id>] [--json]
bb subthreads stop [child-thread-id] [--thread <id>] [--all] [--archive] [--json]
```

User-only policy mutations (run from a host terminal or Settings, not from inside an agent thread):

```sh
bb subthreads policy set --scope global --mode auto --max-concurrent 3 --max-total 8 --max-depth 1 --max-batch 4 --aggregation batch --cleanup keep [--json]
bb subthreads policy set --scope project --project <project-id> --mode ask [--json]
bb subthreads policy set --scope thread --thread <thread-id> --mode off [--json]
bb subthreads policy reset --scope project --project <project-id> [--json]
bb subthreads policy reset --scope thread --thread <thread-id> [--json]
```
