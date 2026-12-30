# Contributing

Open issues and PRs against [invclaw/aina](https://github.com/invclaw/aina).
Start a short-lived branch from current `main`. See the [development setup](README.md#development)
and [development principles](docs/DEVELOPMENT.md).

## Before you start

Routine fixes (including UI fixes), tests and documentation can go straight
to a PR without a linked issue or prior approval. For a **new feature or
architecture change**, discuss scope in an [issue](docs/filing-issues.md)
first and link it in the PR. A short proposal can answer these questions:

- What workflow fails today, and what should users or agents be able to do?
- Which part belongs in core? What can a plugin own and upgrade independently?
- What alternatives did you consider, including existing libraries? Who
  maintains the result, and how will existing users and plugins keep working?
- What observable behavior will demonstrate success?

Core owns shared state and lifecycles. Keep plugin-specific behavior and
resources with the plugin. For example, a plugin should be able to rename a
command without changing a translation table in core. Use a shared contract
for extensions and show how an existing consumer behaves without the new
capability.

## What to include in your PR

Explain the problem, the behavior change and how you verified it. For a large
change, give reviewers a reading order that separates shared contracts from
call sites and generated changes. Run [local CI](#run-local-ci) and include
evidence for each applicable row. Omit unrelated rows.

| Change                     | Evidence to include                                                                                                             |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Bug fix                    | Reproduction and a regression test showing the failure before and success after the fix.                                        |
| End-user feature           | Behavior tests, equivalent CLI and SDK usage, and the updated in-CLI guide or plugin skill.                                     |
| UI                         | Key interactions and layouts checked, including narrow screens where relevant. Distinguish device tests from browser emulation. |
| Plugin or SDK              | Public contracts affected, plugin versions and actions tested, fallback when disabled or unsupported, and any migration steps.  |
| Settings or storage        | Read existing data, upgrade, save and reopen. Explain rollback behavior and any limits.                                         |
| Shared infrastructure      | Show how a second consumer or extension uses it. Explain how tests or automated checks catch future regressions.                |
| Performance-sensitive work | Attach or link the [before-and-after report](#when-to-include-a-performance-report).                                            |

## Run local CI

Follow the [Aina PR verification policy](docs/ci-performance.md#aina-pr-verification).
Finish the push before starting Docker verification. GitHub quick checks can
run alongside Docker.

Use the target repository's `main` as your base. If `origin` points to your
fork, add `invclaw/aina` as a remote once (for example,
`git remote add bb-target https://github.com/invclaw/aina.git`) and use
`bb-target` in place of `origin` below. If you already have that remote, use
its name. Install dependencies and commit your changes first. The runner
checks the committed diff from the merge base and expects a clean checkout.

```sh
pnpm install --frozen-lockfile
git fetch origin main
node scripts/local-ci.mjs --base origin/main --dry-run
node scripts/local-ci.mjs --base origin/main
```

Local CI defaults to fast selection. Use `--stage incremental` or `--stage full`
for broader coverage. Save the report outside the checkout with
`--report-file <path.md>` and paste or link it under **How you verified**.
For an existing PR, add `--post-pr <number>` to the first run to publish the
report directly. The remote PR head must match your local commit.
If a run or push fails with a `CI_` error, follow
[CI selector maintenance](docs/ci-selector-guidelines.md).

Report failed or skipped checks and any unverified platforms. If you lack
a required environment, identify the gap so a maintainer can arrange coverage.
When Actions is unavailable, use the same local report.

## When to include a performance report

Include a before-and-after report under **How you verified** in the PR or link
it there when you claim a performance improvement or change any of the following:

- Startup work, initial bundle loading, or dependencies loaded by default.
- Work on frequent interactions such as typing, scrolling, searching, rendering
  thread lists, or processing streamed updates.
- Queries, I/O, subscriptions, polling, or other repeated work whose cost grows
  with workspace size or event rate.

Documentation, tests, and copy-only edits can skip the report unless they
change runtime behavior or make a performance claim.

Measure the affected path. Reuse an existing benchmark where possible:

- The [sidebar benchmark](apps/app/src/components/sidebar/sidebar.bench.test.tsx)
  (`pnpm --filter @bb/app bench:sidebar`, which sets `BB_SIDEBAR_BENCH=1`).
- The [thread search palette benchmark](apps/app/src/components/commands/ThreadSearchPaletteMode.bench.test.tsx)
  (`pnpm --filter @bb/app bench:palette`, which sets `BB_PALETTE_BENCH=1`). It
  times rendering the results, expanding a group and each arrow key.
  `BB_PALETTE_BENCH_RESULTS` sets the results per group (default `20,50`).

Set `BB_SIDEBAR_BENCH_OUT` or `BB_PALETTE_BENCH_OUT` to save the JSON results.
To compare against a base that predates a benchmark, copy the benchmark file
into a worktree of the base. Alternate base and head runs. Otherwise describe a
repeatable scenario.
Compare the PR base and head on the same machine with the same build settings
and representative data. For a new feature, compare the existing path with the
feature off and report the cost of enabling it separately when possible.

Record both commit SHAs, environment, workload, command or steps, and metrics
with units. For timings, repeat the run and give the sample count, median and
spread. Show the change from baseline, explain any regressions or inconclusive
results, and note any gaps in coverage.

## Before merge

Maintainers check the evidence against the PR head and follow up on gaps.
Maintainers apply the same verification policy to owners and automation.
Check the Actions results and matching local evidence before merging.
For [confirmed platform failures](docs/ci-performance.md#when-to-stop-retrying-ci),
link the failed job and include the passing equivalent local result for the
same head under **How you verified**. Explain why the failure is unrelated
to the change and stop retrying that job. Platform maintainers handle the
repair separately.

Maintainers handle the separate [plugin compatibility trial](docs/plugin-compatibility-trial.md).
Its hosted job is disabled in Aina. A confirmed break of the
[stable plugin contract](docs/plugin-compatibility.md) blocks merging even
if the SDK version check passed.

A maintainer runs the [domain review](.bb/skills/domain-review/SKILL.md) and
posts the reviewed revision, rules, evidence and conclusion under their own
identity. Revisit affected findings after updates. No second human approval
is required. Squash routine changes and use merge commits for migrations and
upstream releases. Merging does not publish a release.
