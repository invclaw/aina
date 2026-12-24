Let a parent agent decide when and how many child threads to open, bounded by clear policies, budgets, approval cards, role routing, and single-message batch summaries.

## What you get

- Three delegation modes (`off`, `ask`, `auto`) configurable globally, per project, and per thread.
- Hard tree limits enforced at dispatch time: max concurrent children, max total children per parent tree, max nesting depth, and max batch size.
- Role presets (`research`, `implement`, `review`) that automatically choose read-only shared environments, isolated git worktrees, or an alternate provider for reviews.
- An interactive approval card in `ask` mode where you can approve all proposed child threads, approve a subset, or decline.
- Single-turn batch summaries so a parent thread is not interrupted separately by every finished worker.
- A **Subthreads** panel tab inside threads and a **Settings** section for policy management.

## How it works

When enabled and active (`ask` or `auto`), the plugin injects delegation rules and native tools (`subthread_spawn`, `subthread_batch_spawn`, `subthread_status`, `subthread_stop`) into eligible parent threads while withholding spawn tools from children at maximum depth. A `message.dispatch` admission hook enforces depth, approval, budget, and per-tree concurrency limits even if an agent runs `bb thread spawn` directly.

## For agents and scripts

Use the `bb subthreads` CLI:

- `bb subthreads status` shows the effective policy and tree budget.
- `bb subthreads policy get|set|reset` inspects or updates global, project, or thread policy (mutations are restricted to user CLI/UI sessions).
- `bb subthreads list` lists tracked child threads and open batches.
- `bb subthreads stop` stops one or all active child threads.

## Requirements

The plugin is disabled by default. Enable it in **Settings → Installed plugins** or with `bb plugin enable bb--subthread-manager`.
