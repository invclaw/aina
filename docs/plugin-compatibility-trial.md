# Plugin compatibility trial

This is the original fork's trial plan. Aina keeps the hosted trial disabled.
Follow [Aina PR verification](ci-performance.md#aina-pr-verification) and
report any unverified compatibility checks explicitly.

The maintainer approved [option 2](plugin-compatibility-proposal.md) for [#71](https://github.com/invclaw/bb/issues/71). In that trial the **Plugin compatibility** job runs on every pull request, outside **Required PR checks**. During the trial the workflow tolerates a failed job. Use the verdict in its summary and artifact. A successful workflow alone says nothing about compatibility. The SDK version bump check remains independent.

## Reading a run

Download `plugin-compatibility-<run>-<attempt>` from Actions. Match `report.json` → `inputs.candidate` to the PR head before interpreting it.

- `symbols` records resolution of public package entry points, runtime names and type/value assignments. A lost stable export or member is a break. Independent additions, distribution extensions and experimental differences are separate. For a review, read the old and new signatures and reproduce the smallest affected call against both archives. Follow the [baseline audit](plugin-compatibility.md) even if a candidate relabels an API. A preview used in a stable path cannot excuse a stable regression.
- `scenarios` records milliseconds, observed results and diagnostics. The released host supplies reference behavior before candidate runs. A stable mismatch with that reference is evidence of a break. Mixed plugin failures, ambiguous variance, new union variants and unresolved types need maintainer investigation. A baseline failure, missing input, timeout, cancellation, skipped probe or absent report is inconclusive. Neither a break nor an inconclusive run can pass. Retain the first failing run when retrying.
- `controls.log` shows the #63 mutations in disposable SDKs. Renaming storage must lose `BbPluginApi.storage`, adding `ProbeLabel` must be additive and renaming `experimental_threadDisplayTitle` must be experimental. The fixtures never modify shipped packages. The stable fixture also compiles the exhaustive #66 bridge lookup table.
- For an isolated replay, use a clean checkout of the reported SHA, Linux x64, Node 24.22.1 and pnpm 12.26.0. Fetch both source revisions as in [the workflow](../.github/workflows/plugin-compatibility.yml), then run the following commands. Set `COLLECTION` to the bb-plugins repository containing the pinned commit.

```bash
pnpm install --frozen-lockfile
node --test scripts/plugin-compat/*.test.mjs
scripts/run-resource-isolated -- pnpm exec turbo run build build:types --filter=bb-app --filter=@get-bb/plugin-sdk --concurrency=3
scripts/run-resource-isolated -- node --max-old-space-size=6500 scripts/plugin-compat/run.mjs .local/compatibility "$COLLECTION"
```

## Scope

The runner checks SHA-256 of the published SDK 0.6.255 and bb-app 0.52.0 tarballs, packs both candidate artifacts from the same checkout and records their digests. It extracts unchanged plugin sources by Git object ID. External locks identify the samples. The fixture installations share dependencies resolved by the frozen pnpm lock, including the host's native modules and React peers. They use separate extracted SDK packages with no workspace SDK or path aliases. The external plugins have no production npm dependencies. The candidate bundler builds both sets of sample sources. Only the official bundles taken directly from the released host establish prebuilt compatibility.

Strict TypeScript validates the original declarations, then compares host-provided values in the direction a baseline consumer requires. Independent package identities prevent equal-version redirection. The comparison records and projects out changed experimental interface members and models generic types with generic return signatures. Identical declaration graphs resolve nominal identity differences. Member probes expand common host surfaces two levels, including method parameter direction. Ambiguous assignments go to review. This is not a proof for all generic instantiations, overload resolution, contextual inference or application behavior.

| Probe                                              | Observable result                                                                                                                                                                                                                                                 |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Custom Instructions 0.1.0 and Provider Retry 0.1.0 | Default settings, CLI writes, persisted instructions and empty retry queue                                                                                                                                                                                        |
| File Download 0.1.0 and Composer Tools 0.1.0       | Third-party path installation, native preview rendering and clear-draft action through the testing SDK in jsdom                                                                                                                                                   |
| Stable fixture 1.0.0                               | Valid manifest and engine floor, ordered bridge batch, steering rejection, RPC responses, SQLite migration and activation/disposal history                                                                                                                        |
| Upgrade and fresh installation                     | Released host restart and candidate upgrade over identical seeded state, plus fresh candidate installs of old and rebuilt bundles. Each ID appears once. On upgrade the [retired Composer Tools](migration/rehearsals.md) is disabled and official Composer runs. |

Review behavior outside the corpus manually. Real browser interactions, provider sessions, desktop binaries and the full official and platform matrix are outside this PR job. Establish separate nightly and baseline-change coverage before extending those claims.

## Promotion

Run for **at least 14 consecutive days and 30 distinct completed PR heads**, extending the trial until both hold. The steward records the run URL, SHA, input hashes, attempt, outcome, triage and timings in #71 weekly. Retain the artifact for each exception. Count missing and cancelled runs separately, including superseded heads. Rerun unexpected failures on identical inputs. A flake is an unexplained outcome change on the same inputs. Report flaky heads divided by attempted heads, retry count, inconclusive rate, confirmed breaks and false alarms. Record runner minutes and median and p95 elapsed seconds from Actions job timestamps, including setup and build. Also sum contract/consumer and host scenario times separately.

Promote only after the maintainer agrees the corpus and gaps, every sampled head has a conclusive result, all controls classify correctly, no unexplained flakes, false alarms or unresolved stable findings remain, and p95 stays within five minutes for contract and consumers and ten minutes for hosts. Restart measurement after a substantive checker or baseline change. Record the evidence and decision in #71.

In a separate PR remove job-level failure tolerance. The maintainer then adds the exact GitHub Actions check **Plugin compatibility** to the main ruleset. Open a disposable stable-break PR with a version bump, verify this check fails and the ruleset blocks merging, then close it unmerged. Record the blocked PR and a passing compatible control in #71 before claiming enforcement under #52.
