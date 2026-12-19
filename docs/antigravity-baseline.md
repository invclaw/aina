# Antigravity conversation baseline

Use this comparison for [#130](https://github.com/invclaw/bb/issues/130) before changing the two legacy registrations. Save stdout with the archive revision. Compare marker relationships and delivery counts across runs. Thread IDs and markers are unique per run.

## Offline Linux check

Run on the archive's architecture with its adjacent `.sha256` file. The command checks the checksum, unpacks a disposable copy, uses a temporary home and starts BB on isolated loopback ports. It needs no account or system Bun.

```sh
node scripts/fork-release/smoke-runtime.mjs "$ARCHIVE" --agy-baseline
```

1. The real packaged `bb-agy` runs against a fixture CLI. Version 1.5.24 with damaged hooks keeps chat available and reports both limitations. Repair on 1.5.28 restores checkpoint and steering declarations. Disabled hooks and a missing hook with failed installation each lose steering while retaining checkpoints. A separate diagnostic introduces a stale private CLI.
2. The harness then substitutes [ACP peers](../scripts/fork-release/enhanced/agy-peer.mjs) at `agy acp` and `bb-agy` in the disposable environment. BB provider discovery, model selection, thread operations, Side Chat and Automations are real. The peer stores marker history per ACP session, answers only on the non-default model and holds an active prompt until the correction arrives. This measures BB's behavior with each capability set. It cannot prove Google model recall, hook ingestion or CLI scheduling.
3. Run the ordinary archive smoke separately for installation and upgrades. The fixture mode skips those checks. When the legacy entry is retired, keep this revision for comparison and run the shared conversation assertions on the successor's `acp-agy` entry.

## Signed-in comparison

Use an isolated test instance, empty project, signed-in CLI and the [real-host setup](enhanced-distribution.md). Clear inherited BB session variables including `BB_CLI`, put the extracted `bin` first on PATH and set `BB_SERVER_URL` to the test server. These commands create threads and consume quota. Use an available model ID for each entry.

```sh
node scripts/fork-release/enhanced/live.mjs "$PROJECT" "$HOST" acp-antigravity "$NATIVE_MODEL"
node scripts/fork-release/enhanced/live.mjs "$PROJECT" "$HOST" acp-agy "$AGY_MODEL"
```

Both paths write A and B, stop the thread runtime, request recall without supplying either marker and check the tip. Only the enhanced path tests historical operations, usage, steering and a one-shot continuation. For release evidence also verify receipt in execution history as required by [#129](https://github.com/invclaw/bb/issues/129).

## Recorded observations

Linux x64, local repack of `fork-v0.52.0-20261218.1` (`10b21a274e`, adapter `328fae6a65`). The following results used the offline peers. No signed-in model ran.

| Operation                | Evidence                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Native chat and resume   | `thr_rkxxujhgtn` recalled `642DA96FBA` and `9464350AEB` on `selected`. Tip `thr_pnmbthgfx8` had both.                                                        |
| Enhanced chat and resume | `thr_krwr5cecd4` recalled `23F39BB690` and `34DC510313` on `selected`.                                                                                       |
| Checkpoint and Side Chat | At sequence 10, fork `thr_5493nmuguq` and Side Chat `thr_pdiqyttdbh` recalled A without B. A later fork-only marker stayed out of Side Chat, tip and source. |
| Steer                    | On `thr_krwr5cecd4`, request `creq_szjtzx5z74` had one matching delivery and one `C667B48463` reply in one completed turn.                                   |
| Scheduled continuation   | On `thr_krwr5cecd4`, one completed turn returned `40CE98C32B` once after steering on that same thread.                                                       |

### Defects to fix

- Fixed in [#133](https://github.com/invclaw/bb/issues/133): a private `antigravity-acp/bin/agy` at 1.5.24 previously took precedence over the explicit 1.5.28 fixture and hid both checkpoint and steering after healthy initialization. Private CLI download and private `bin/agy` lookup paths are now removed; `verifyRecovery` and `prepareBaseline` assert that a stale `antigravity-acp/bin/agy` cannot override the selected CLI and both checkpoint and steering remain enabled.
- An actual `agy acp` 1.6.1 initialize request in an empty home returned `fork: {}` and no top-level `_meta.midTurnSteering`. BB declares the native entry tip-only. Missing declarations prevent relying on historical forks and same-turn delivery. They do not establish what happened to any particular user's input. Do not preserve these gaps as successor requirements.
