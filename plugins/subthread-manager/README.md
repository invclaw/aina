# Subthread Manager (`bb--subthread-manager`)

Built-in opt-in plugin (`defaultEnabled: false`) that governs autonomous child thread delegation in BB / Aina.

See [docs/subthread-manager-design.md](../../docs/subthread-manager-design.md) for the full design rationale, domain ownership review, and 3-tier evaluation plan.

## Capabilities

- **Policy cascade**: Global default -> per-project override -> per-thread override (`off` | `ask` | `auto`), stored in plugin-owned server KV (`bb.storage.kv`) to prevent agent self-escalation.
- **Native agent tools**: `subthread_spawn`, `subthread_batch_spawn`, `subthread_status`, `subthread_stop`.
- **Role presets**:
  - `research`: reuses the parent environment with read-only instructions.
  - `implement`: creates an isolated `managed-worktree` per child to avoid concurrent write conflicts.
  - `review`: reuses the parent environment read-only and prefers an alternate enabled provider when available.
- **Admission enforcement (`message.dispatch`)**: enforces `maxDepth`, `ask`-mode approval, `maxTotalChildren`, and `maxConcurrentChildren` (queuing overflow siblings and waking them automatically via `recheck("message.dispatch")` when siblings settle).
- **Batch aggregation & restart reconciliation**: holds individual child completion notices (`parentNotifications: "stuck"`) and sends one bounded summary when a batch completes, reconciling open batches on plugin startup.
- **UI & CLI parity**: Settings panel, interactive `ask`-mode approval card, thread-level Subthreads tab & context segment, and `bb subthreads status|policy|list|stop`.

## Verification

```sh
pnpm exec turbo run typecheck --filter=bb-plugin-bb--subthread-manager
pnpm exec turbo run test --filter=bb-plugin-bb--subthread-manager
pnpm exec turbo run lint --filter=bb-plugin-bb--subthread-manager
pnpm run check:i18n
node scripts/check-repo-rules.mjs
```
