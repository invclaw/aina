# CI selection and timing

## Aina PR verification

Keep GitHub-hosted usage small and predictable. For PRs into `invclaw/aina:main`,
check both Actions workflows and the local report.

- **GitHub Actions** runs [PR quick checks](../.github/workflows/ci-script-tests.yml)
  and [CI](../.github/workflows/ci.yml) on the proposed merge. CI selects jobs
  from the diff. Both workflows use self-hosted Roka runners for Linux PR jobs.
  Keep quick checks in one Linux job with a ten-minute timeout, queue PRs
  serially and cancel superseded runs of the same PR. Keep the repository
  checks and CI script tests dependency-free. Reuse the runner's Node tool
  cache and the job's temporary compile cache.
- **Local verification** covers the selected builds, type checks, test suites,
  rendering and packaging. Finish pre-push before starting [local CI](../CONTRIBUTING.md#run-local-ci)
  so the two runs do not compete for the host. Docker can run alongside Actions.
  Reuse local pnpm and Turbo caches within the existing resource budget. Keep
  the quick checks available locally for offline verification.
- **PR evidence** pairs the Actions results with the local report for the same
  PR head. Record the comparison base, skipped checks and platform gaps.
  A green quick check covers only its listed tasks. Reuse a matching report
  when publishing it. Refresh evidence when the head changes.

Selection fails when a changed path is unclassified or its evidence is unusable.
Follow [CI selector maintenance](ci-selector-guidelines.md) to resolve it. PR
quick checks, pre-push and local CI all apply this check.

The CI matrix saves pnpm stores separately for full workspace, desktop
(without mobile), app, demo and MCP installs. A filtered install can seed
a larger install through a restore key, but cannot claim an exact cache hit
for that larger selection. Dependency installs share the job deadline.
Linux server test shards and standalone plugin builds have a 60-minute
job budget including setup.

### When to stop retrying CI

Inspect the logs for each failed, timed-out or canceled job on the current
PR head. Assess each failure separately. Fix regressions caused by the PR
and verify the new head. A timeout or a local pass alone cannot establish
a platform fault.

Stop retrying a job when both conditions hold.

- Evidence ties the failure to infrastructure unrelated to the change. For
  example, the runner log shows a missing prerequisite also required on the
  unchanged base, or the same environment failure reproduces on that base.
- An equivalent local check passes on the same PR head with the same comparison
  base and covers the failing path. If the runner lacks `fusermount`, verify
  the native AppImage lifecycle. Building the package alone leaves a gap.

Under **How you verified**, link the failed job, explain the cause and include
the matching local result, head and base SHAs, and any coverage gaps. Keep the
Actions failure visible. Leave shared CI repairs to platform maintainers
outside the PR. Do not weaken tests or extend timeouts to get a green run.

Report unresolved failures and missing platform coverage. When all other
review and merge requirements are met, an authorized merge can proceed
without waiting for the platform repair. If a required check blocks the
merge, report it and never bypass it. Retry only the affected jobs to verify
a fix, answer a specific open question or satisfy a required check once its
blocker clears.

### Linux workspace checks in Actions

Choose a compatible Linux runner with `runs-on`. Shared workspace checks run
directly on that runner, regardless of its label or provider. The job sets up
Node and pnpm before the first check. The check runner verifies the non-root
Linux environment and both tool versions against `docker/local-ci/image.json`.
The two-worker budget applies per job. Browser and desktop checks require
display libraries, and the AppImage lifecycle check requires FUSE.

Local CI uses the Docker image by default. The bb-box workflow explicitly
requires Docker. A Docker failure never triggers native execution.

### Advisory coverage

Run `node scripts/local-ci.mjs --docker --stage fast --report-file report.json`
with the output path outside the checkout. Compare `ok` and `outcome` with
`shadow.verdict` in the v2 JSON or the **Shadow coverage** section in Markdown.
This view has no effect on exit codes, required checks, pre-push or merging.
Keep reviewing the original report and matching hosted checks manually.

- `shadow.candidate` identifies the local event, stage, purpose, comparison
  base, head, tested commit and tree, policy version, required IDs, exclusions
  and target platforms. A local run tests HEAD. It cannot certify a proposed
  merge tree, another PR head or a merge group.
- `shadow.checks` gives each check a reason and one state. A live command can
  earn `executed-pass`. Only a resumable receipt validated by the runner from
  a formal run under the same policy can earn `trusted-reuse`. Bump the local
  policy version when the evidence rules change. Cold runs disable reuse.
  Only an explicit selector exclusion with a reason earns
  `not-required-by-policy`. Other results are `failed` or `unverified`.
- `shadow.platformGaps` includes native work absent from Docker. Missing tasks,
  empty requirements, diagnostic runs and unexplained skips cannot pass.
  `shadow.warnings` separates Actions cache health from code coverage. The
  existing gate still applies. A warning cannot clear a native gap.
- Run `node scripts/local-ci.mjs --native-supplement --stage fast --report-file native.json`
  for a formal native supplement (only the native-only checks the Docker plan
  leaves unverified, through the normal exclusive native queue, on a clean
  checkout; cannot be combined with `--only`, `--native-diagnostics`,
  `--no-queue`, or `--skip-dirty-check`). A supplement report stays `unverified`
  on its own. `judgeCandidate(dockerReport, nativeReports)` in
  `scripts/lib/ci-shadow.mjs` combines a Docker report and matching native
  supplement report(s) for the exact same candidate (`baseSha`, `headSha`,
  `treeSha`, `policyVersion`, `platform`, `stage`, `purpose`) into one advisory
  per-check verdict. Mismatched, diagnostic, stale, expired, cold-forced,
  missing, cancelled, or failed native results keep the check `unverified` or
  `failed`. `actions-cache-usage` remains an operational warning. The scheduler
  uses `--native-supplement` on passing Docker batches and records the advisory
  combined `shadow` field without changing `validateReport` or exit codes.
- `node scripts/ci-status.mjs --pr NUMBER --repo invclaw/aina --json` keeps
  the existing SHA summary and reports missing evidence alongside it. Check
  names and conclusions alone cannot establish workflow origin or the tested
  tree. Even a successful snapshot stays unverified. Treat missing or null
  fields in older reports as unknown. Saved JSON, history and editable PR
  comments are for comparison only and cannot establish a new pass.

### Moving checks to a self-managed server

Move one group of heavy checks at a time using the existing check definitions
and Docker runner. Start with a representative workload that spends substantial
time in the local queue. Compare the same head, base and selection locally and
remotely. Check coverage and outcomes, then compare queue time, cold and warm
run times, cache hits and peak memory.

Once the server provides equivalent coverage within its resource budget, use
its report for that group and stop routine duplicate local runs. Keep the
remaining checks local. If the server is unavailable or results disagree, run
the affected group locally and record the gap. Keep the GitHub job small
throughout the migration.

## Actions workflow selection

Open **CI → Select CI checks → Summary** to see the comparison base, selection reason, filters and shards. The PR merge commit is compared with its first parent when its second parent matches the PR head. Superseded PR runs are canceled. The configuration defines checks for drafts and automated PRs as well.

- Known prose and the daily security and upstream review scripts get formatting, maintenance fixtures and repository checks. Documentation used by executable contracts stays outside the prose list. Mixed changes retain the code checks.
- Turbo supplies affected workspace tasks. UI changes retain rendering checks where applicable. PR quick checks include both version checks. Public plugin SDK changes also exercise plugin builds and packaging. Explicit global inputs such as the planner and lockfile retain the full Linux matrix. Unclassified paths, failed comparisons and unreadable task data fail the
  selection. See [CI selector maintenance](ci-selector-guidelines.md).
- When enabled, the four jobs in the separate `bb-box.yml` workflow skip setup only when a verified PR merge diff shows no change to `bb-box/` or its workflow. Missing comparison evidence keeps the work enabled.
- Main pushes run integration checks, including repository rules and maintenance fixtures. At 19:17 UTC daily, CI checks the main SHA against successful scheduled and manual CI history. A previously covered SHA gets integration checks only. Failure or unavailable history leaves full regression enabled. PR and push successes never count. Release validation remains separate.

## Request full coverage

In Aina, run `node scripts/local-ci.mjs --base origin/main --stage full`
from a clean checkout and report any platform gaps.

To diagnose a selection locally, run `pnpm exec turbo query affected --base BASE_SHA --head HEAD > affected.json` and `node scripts/plan-ci.mjs --base BASE_SHA --affected affected.json` from the checkout. Compare with `node scripts/plan-ci.mjs --full`.

## Measure feedback time

Record the head SHA, run URL and attempt for each workflow on a representative PR. Use `gh run view RUN_ID --json createdAt,startedAt,updatedAt,jobs` and the job step timestamps. Report queue delay separately. Sum job execution durations for runner-minutes. For feedback time, follow the longest dependency chain of required jobs and sum execution durations, excluding waits for runners. Count jobs that install dependencies, compile, package or run suites, excluding no-op contexts. Keep retries and canceled work separate.

The primary CI run for [#78](https://github.com/invclaw/bb/actions/runs/49962631429) took 53 minutes including waits and 184 successful runner-minutes. The new targets exclude queues. Aim for 1–2 heavy jobs in 1–3 minutes for prose, 2–4 in 3–5 minutes for maintenance, and 4–8 in 5–10 minutes for a localized change. Local plans predict selected jobs only. Report hosted timings separately and investigate misses before changing coverage.

## Staged verification and rollout

Local CI defaults to fast selection. [PR quick checks](#aina-pr-verification) run a fixed subset. When enabled, the Linux scheduler
uses incremental checks from the last green main SHA and full checks nightly.
Keep maintainer review separate from contributor verification.
Use `--stage incremental` for broader coverage without changing the default.
Compare plans from a clean, installed checkout with a pinned ancestor in BASE.

```sh
BASE=$(git merge-base origin/main HEAD)
node scripts/local-ci.mjs --base "$BASE" --stage fast --dry-run --json
node scripts/local-ci.mjs --base "$BASE" --stage incremental --dry-run --json
node scripts/local-ci.mjs --base "$BASE" --stage full --dry-run --json
node scripts/verify-ci-inputs.mjs
```

Remove `--dry-run --json` and add `--report-file /absolute/path/run.json`
for execution. Run Local CI directly so its queue can admit Docker and native checks.
The scheduler runs fork maintenance separately when selected.

The scheduler maps Docker's unverified `appimage-lifecycle` to native
`package-smoke` to rebuild on the host. The `afterPack` hook checks SQLite,
the file watcher and offline packaged npm against host libraries. The same
check also exercises the `bb-app` tarball under Node 24. Before switching to
one build, demonstrate equivalent host checks and Node 24 tarball coverage,
and verify that the full Xvfb/FUSE lifecycle runs on the exact AppImage from
the trusted build.

Full regression retains ordinary
integration tests and recorded provider fixtures. It does not exercise live models. The input probe uses the Git index and real Turbo dry runs.
Fast selection limits standalone tests and ordinary client or plugin leaf edits
to their owner. Declared plugin runtime entries and Harness inputs retain the
affected server check. A healthy fast run can omit the [Harness test group](ci-selector-guidelines.md#server-test-groups)
when only the broader plugin inputs affect that check. Helpers, shared packages,
mixed edits and risk paths retain affected coverage. Missing evidence stops
planning. Resolve unmapped paths using
[CI selector maintenance](ci-selector-guidelines.md). Both `--full` and
`--stage full` still check PR mappings before execution.
When a fast-stage change edits only standalone tests in one Vitest workspace
without deletes or renames, the test command passes those files to Turbo and
clears the Vitest shard. When it edits ordinary leaf sources (optionally with
tests) in one Vitest workspace and the Linux `ci-schedule` state reports both
`missing` and `nightlyMissing` as false, the plan defers file discovery to
`scripts/resolve-vitest-tests.mjs` inside the installed isolated environment:
it runs `vitest list --filesOnly --changed <baseSha> --json`, checks ownership,
merges directly changed tests, dedupes, and passes the resolved files to Turbo
(keeping task prerequisites and counting analysis time). Empty/invalid lists,
ownership violations, deletes/renames, or stale/missing schedule state fall back
to the whole owning package; mainline full runs never use file filters. Turbo
keys include test arguments and `BB_CI_TEST_SHARD`.

### Local run history

Each formal Local CI run writes one JSON summary to `.local/ci-history/` in the
main checkout, shared by its worktrees and kept when a worktree is removed. The
file is created with `status: running` before the run queues and replaced when
it ends. Reports carry the same run ID, so count a republished report once. A
record still `running` is either in progress or was cut off. Never count it as a
pass.

Previews, `--list-checks`, `--only`, `--no-queue`, `--skip-dirty-check`, native
runs and runs with `CI` set write nothing. Scheduled regression keeps its own
[batch records](#designated-linux-host), including the native supplement.
Summaries hold revisions, budget, timings, check outcomes, coverage gaps and the
failure phase and kind. They are for later analysis only and never skip a check
or approve a merge. A failed write prints one warning and leaves the CI result
unchanged.

For a dedicated server test command, `checks[].serverTestScope` records
the scope used for that check. `regular` excludes the Harness group, `full` has no
project filter and `files` targets specific tests. Read `status` and
`cacheSummary` alongside the scope. Cached task counts can include
prerequisites. Only logs can establish which test files actually ran. A missing field leaves the
scope unknown, including on older records.

Use the manual [`$ci-retro` skill](../.bb/skills/ci-retro/SKILL.md) after a PR
to compare actual coverage and time with the previous expectation. Give it a
PR number to revisit a merged change. The [shared retrospectives](../.bb/skills/ci-retro/references/retrospectives.md)
keep decisions and follow-up questions in Git so a fresh checkout can use them.
A review uses existing evidence. Request an optimization explicitly to change CI.

List unfinished local summaries separately. Delete finished summaries older than 90 days
when reviewing. Nothing prunes them automatically, and formal reports are stored
elsewhere.

```sh
HISTORY="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.local/ci-history"
grep -L '"status": "finished"' "$HISTORY"/*.json
find "$HISTORY" -name '*.json' -mtime +90 -exec grep -q '"status": "finished"' {} \; -delete
```

### Optional live provider checks

When a change warrants live verification, for example before shipping a provider
change, run the following separately on the candidate revision with configured
providers. Release and nightly verification do not require this run.

```sh
VITEST_MAX_WORKERS=1 scripts/run-resource-isolated --profile package -- \
  pnpm exec turbo run test:integration --filter=@bb/integration-tests --concurrency=2 --force
```

This includes the agent runtime provider tests. Record the revision, provider and
outcome separately. A green nightly report makes no claim about live providers.

### Designated Linux host

Use a persistent checkout of merged main with origin pointing at the fork,
a user systemd manager, and pnpm and Node on its PATH. No contributor install enables the timer.
From that checkout run the following one-shot checks before activation.

```sh
scripts/ci-schedule incremental
scripts/ci-schedule incremental
scripts/ci-schedule full
scripts/ci-schedule status
```

After verification use `scripts/ci-schedule enable` to install and start the
user timer. Use `scripts/ci-schedule disable` to prevent future starts while
allowing the current run to finish. Ordinary scheduler changes need no update of
the persistent checkout (see [scheduler deployment](#scheduler-deployment)).
Inspect `journalctl --user -u bb-ci-regression.service`
and `${XDG_STATE_HOME:-$HOME/.local/state}/bb-ci/linux`. Keep this state outside
any checkout. The disposable clone lives in the system temporary directory.
Use a temporary path that the non-root Docker user can traverse inside the
container (normally `/tmp`) so Git can read its worktree metadata.
Each attempt records its range, candidate commit subjects, plan,
results and prior green SHA. A running record without a live job indicates an
interruption. Failed batches identify the Docker or native step and its
diagnostic file beside the batch record. Preview failures use a separate
`.preview.json` file. Execution reports use `.report.json`. Look for
`failure.phase` and `failure.kind` in v2 failure reports. Raw command tails
and log paths stay in local stderr and the journal. A missing
poll for over an hour or a missing Shanghai nightly slot appears in status.
A failed setup may leave only the attempt record and journal.

#### Scheduler deployment

Batch logic follows the candidate commit, so it always matches the
`local-ci.mjs` it calls.

| Runs from the persistent root checkout                                                                   | Runs from the candidate's clone                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/ci-schedule`: environment, lock, priority, `enable`, `disable`, `status`                        | `scripts/ci-batch.mjs`: batch entry                                                                                                                                        |
| `scripts/ci-bootstrap.mjs`: fetch main, choose the head, clone it, call its entry, record entry failures | `scripts/ci-schedule.mjs` and its imports: stage and nightly choice, Local CI arguments, repeat handling, report validation, shadow verdict, green and nightly advancement |
| The installed systemd units                                                                              | `scripts/local-ci.mjs` and the checks                                                                                                                                      |

The bootstrap calls `scripts/ci-batch.mjs` with protocol 1: one JSON argument
`{protocol, state, mode, sha, result}`, with the clone as working directory. The
entry writes `{protocol, ok, failure?, error?}` to `result`, and sets `failure`
only when it could not write a batch record itself. The path and protocol span
two revisions, so a newer entry must keep accepting protocol 1. Entry
dependencies must load before `pnpm install`: use Node built-ins and repository
files only.

A candidate without that file, such as one predating this layout or reverting
it, runs with the root checkout's copy of the batch logic. That is the only case
where scheduler and Local CI versions can differ, and the journal says so. A
candidate entry that fails to load or ends without a result produces a failed
record with phase `scheduler-entry` and advances nothing. Every poll tries it
again, an identical failure adds no record, and the next commit recovers. An
entry that hangs holds the lock and needs a manual stop.

State records carry `schemaVersion` 2. Missing state or an older version means
a full baseline. A batch that reads corrupt JSON renames the file to
`<name>.corrupt-<milliseconds>` and continues as if it were missing, so nothing
advances from it. `status` lists these files under `corruptState` until they are
deleted. A newer version, as after a downgrade, fails the batch without touching
the file; `status` reports the error. Run the newer scheduler or move that file
to resume.

Changes to the root column take effect only after the persistent checkout is
fast-forwarded between ticks. Changes to the unit or timer text also need
`scripts/ci-schedule enable`. Adopting this layout needs one fast-forward and no
service change: `git -C <root checkout> pull --ff-only` while
`systemctl --user is-active bb-ci-regression.service` reports `inactive`.

For a local investigation, set `NODE_DEBUG=ci-queue` on the Local CI command.
It logs lock wait, time holding the lock, capacity waits and Docker probe
durations to stderr, with one `state-write` per completed state replacement.
A lock timeout alone does not identify what the lock holder was doing.

The half-hourly timer fetches main, pins a disposable clone and drains changes
arriving during a pass. Every poll clones, but an unchanged green revision
installs and runs nothing.
Absent or divergent history requires a full baseline. The first tick after
02:00 Asia/Shanghai catches up a missed nightly, including after initial setup.
Sunday slots set TURBO_FORCE=true. Manual full runs leave the nightly slot due.
A lock prevents concurrent batches. The scheduler uses idle I/O, lower host
priority and the shared Local CI queue. A failed reservation leaves the batch
pending. Incomplete results cannot advance green. To rebuild coverage after
state loss, run incremental again.

Local CI defaults to daily behavior, including manual full checks. After a
failure, remaining checks are unverified. Scheduled full checks use
`--purpose nightly` to continue independent work, including native checks
whose prerequisites passed. Cancellation, memory exhaustion, isolation
failure and an untrusted environment stop either run. A confirmed temporary
registry failure allows one retry of the read-only dependency audit. The
report retains the first attempt and both durations. Other command errors
without a recognized cause stay unknown.

Before dispatch, the scheduler compares the pinned preview, image, runtime,
parameters, base and candidate against failed batch records for the current
Shanghai slot. A matching poll, incremental or nightly, reports the original
failure and gaps in `poll.json` and exits unsuccessfully. Missing identity, such
as a report that does not name its image, permits fresh verification. A daily
preview or install failure is tried again on each poll, and an identical result
adds no new batch record. A new slot, changed inputs or a new candidate triggers
a fresh decision. `scripts/ci-schedule incremental` and `full` are manual
requests and are not suppressed.

Only a matching Linux SHA and completed scope count locally. A successful
nightly also covers incremental through that SHA. Check Actions separately for native platform coverage.
For releases, verify the exact release SHA on each required platform and
report any platform that could not be exercised.

### Measurement fixtures

Use one commit per case on each benchmark revision. Append prose to
`docs/ROADMAP.md`, add a test to `packages/text-utils/test/utf16.test.ts`,
change `apps/app/src/views/root-compose-initial-prompt.ts`, and exercise a stable API change in
`packages/plugin-sdk/src` as a blocking control. Include the GitHub issue and
PR templates for the mixed documentation case. From each checkout run the
staged hook before committing, then feed the outgoing range to the push hook.

```sh
git hook run pre-commit
printf 'refs/heads/topic %s refs/heads/topic %s\n' "$(git rev-parse HEAD)" "$BASE" | node scripts/safari/push.mjs
```

Record setup and hosted runs separately. Use an empty TURBO_CACHE_DIR for cold
runs and share that directory only across matching warm trials. Repeat warm
trials at least three times in the same and a second worktree. Report median,
range, platform, SHA, worker limits, wall and execution times, queue delay,
cache summaries, selections, actual checks and failures. Record the shared queue wait from the report. Record refusals separately. Check the
10 s commit, 30 s push and 180 s PR targets against actual successful runs.

## Local CI parity and adaptive scheduling

Local CI resolves checks from `scripts/lib/ci-checks.mjs`.
[PR quick checks](../.github/workflows/ci-script-tests.yml) select a subset via
`scripts/ci-check-runner.mjs`. The parity check compares the checked-in
definitions, including the CI workflow and its job dependencies.
Use the Actions log to establish what actually ran. Keep platform-only and
host-only gaps visible in the local report.

Preview scope and scheduling before a long run:

```sh
node scripts/local-ci.mjs --base origin/main --dry-run
node scripts/local-ci.mjs --base origin/main --dry-run --json
```

The preview shows selection reasons, Docker mode and image identity, the
effective CPU/memory budget, queue position and reusable receipts. It never
acquires a queue slot or starts a container.

Docker is the default Linux execution mode. It uses the image built from the
shared `docker/local-ci/Dockerfile` and its digest-pinned base, runs as the host
non-root UID/GID (`1000:1000` on a root host) with a clean HOME, a controlled
environment, bounded CPU/memory/swap/PIDs and isolated outputs, while sharing
pnpm, Turbo and image/Node-keyed Vitest module caches (mounted at
`/vitest-cache` with `VITEST_FS_MODULE_CACHE_PATH=/vitest-cache/workspace` so
Vitest can atomically replace the cache directory on lockfile changes, and
pruned with the other Docker caches). Local builds are fully identical only when
`docker/local-ci/image.json` records a published image digest; without one they
share the Dockerfile and base digest, and receipts bind the locally built image
ID. `--native-diagnostics` runs on the host for investigation and is
reported separately; it is not equivalent coverage. `docker/local-ci/README.md`
documents the reproducible build and shared-digest update process.

Local CI reserves capacity through `scripts/ci-queue.mjs`, a host-wide queue
shared by all worktrees. A capable host may admit two heavy Docker verification
jobs. Small hosts start with one heavy slot. Native verification is exclusive
and waits for the fixed `bb-local-verification` scope. Package runs serialize
with each other and with heavy checks.

For a lightweight documentation or maintenance plan, Docker installs only root
dependencies with install scripts disabled. Safari, the provider ratchet,
repository rules, fixtures, formatting, lint and the other mandatory checks still
run. If any check requires broader dependencies, the plan keeps its heavy or
package reservation. A light run needs one CPU and 1 GiB and can share a host
with Docker packaging when both fit. A waiting job that fits goes first. One
that cannot fit may be bypassed at most twice, and a waiting exclusive native
job reserves the next slot. The preview uses the same admission rules.
Capacity comes from
effective CPU, memory and ancestor limits and never treats an unknown limit as
unlimited. Cancellation and crashed owners release reservations; a surviving
container keeps its reservation until it exits. `node scripts/ci-queue.mjs
status` shows the queue and measured reservations.

Use the current wrapper in every worktree. Admission waits for an already
populated legacy native scope. An older wrapper that starts later cannot see
Docker reservations and can overlap them. Check the scope during measurements
and record any overlap before attributing changes to concurrency.

Retries reuse validated stage receipts only for checks marked resumable
(for example fork checks and MCP gateway conformance). Receipts
bind the revision, base, tree, lockfile, image, execution mode, check definition,
effective worker configuration and declared outputs. Turbo remains the first
recovery mechanism for its own tasks; receipts do not duplicate it. A dirty
checkout cannot produce reusable clean evidence, and changed inputs or missing or
modified outputs invalidate the receipt. `--no-resume` forces execution.

Report selection reasons, execution mode, image identity, revisions, logical
coverage, queue and run durations, measured resource peaks when the container
cgroup exposes them, and reused stages. A local
Docker pass does not establish that GitHub-hosted execution passed; record real
Actions runs separately when they are available. Tune concurrency from measured
queue wait and peak usage, not from a fixed assumption about the host.

### Server Harness selection

We replayed the four-file [composer patch (#83)](https://github.com/invclaw/aina/pull/83)
on `6545e598ac` and `7fce0c2ef5` by reversing it and reapplying it on each
tree. Linux Docker fast runs used the same image (`sha256:1f9f08292b1f`),
1600% CPU, four server workers and eight app workers. The queue varied the
memory cap from 19.5 to 22.3 GiB. Each diagnostic ran all 25 planned checks
with `--no-resume` and `--only`, without prior test results. Timings exclude
queue wait. The only command change was the server project filter.

| Cache at start                       | Paired runs | Before (s)       | After (s)        | Saved (s)     |
| ------------------------------------ | ----------- | ---------------- | ---------------- | ------------- |
| Before the CI change, median (range) | 3           | 1622 (1606–1642) | 1348 (1344–1429) | 275 (177–298) |
| Both pre-PR trees warmed             | 1           | 1630             | 1304             | 326           |

The first three pairs alternated the starting version. Changing `turbo.json`
reduced build cache hits from 74/80 to 20/80. One pair missed the three-minute
target by three seconds. Warming both pre-PR trees brought both builds to
74/80 and both server checks to 10/12. One more warm run of the new version
took 1270 seconds. Its counterpart was stopped and is excluded. These are
observations for one patch. More PRs are needed to assess consistency.

The regular run kept the cross-plugin suite, app and browser tests. It
omitted 21 Harness files and added a collection check. The complete suite
collected 495 files. Revisit the split if comparable runs repeatedly save
less than three minutes or it needs recurring exceptions. Restore full
coverage immediately for missed requirements or incompatible cache reuse.

### App test worker scaling

On a 32-CPU, 62 GiB Linux host with app sources from `32bf978876`, the grouped `@bb/app` check ran
cold (`TURBO_FORCE=true`) under the verification budget (1600% CPU,
19.8–22.1 GiB). The four-worker trial used `78a4055170`. The six- and
eight-worker trials used `7341c812ad`, which also changed the pre-push hook
and its tests. The app source and test command stayed the same.

| Workers | Check duration | Peak memory | Average cores | Result |
| ------- | -------------- | ----------- | ------------- | ------ |
| 4       | 7m48s          | 2.92 GiB    | 4.68          | passed |
| 6       | 6m10s          | 3.07 GiB    | 6.16          | passed |
| 8       | 5m32s          | 4.08 GiB    | 7.32          | passed |

The two-worker reference from #155 (a different branch) was 12m37s. Eight
workers cut the check to 5m32s; peak memory stayed below 4.1 GiB and sampled CPU
use stayed below the 1600% quota. A warm follow-up hit the Turbo cache in 4.0s
at eight workers and 4.2s at four workers because `VITEST_MAX_WORKERS` is a pass-through variable
and does not change the task hash, so cold comparisons use `TURBO_FORCE=true`.

The verification budget now allocates one Vitest worker per two CPU cores,
still bounded by the 2 GiB-per-worker memory floor. Local app tests use the
allocated budget up to eight workers. The Linux Actions app matrix uses
two workers per shard. Server and integration tests cap workers at two below
16 GiB and four otherwise, subject to the available worker budget.

### Docker build measurements

On a 32-CPU, 62 GiB Linux host at `2beaa96002`, one warm-up and six measured
`--full --docker --only build --no-resume` requests passed. Each used a private
cache seeded with the pnpm store and executed 73 of 79 Turbo tasks. We cleared
Turbo caches between batches and sampled container memory every 200 ms.

| Submissions | Concurrent builds | Wall (s) | Builds/min | Mean latency (s) | Longest wait (s) | Peak GiB including install |
| ----------- | ----------------- | -------- | ---------- | ---------------- | ---------------- | -------------------------- |
| 1           | 1                 | 213.9    | 0.280      | 213.9            | 0.075            | 9.56                       |
| 2           | 2                 | 274.0    | 0.438      | 273.3            | 0.074            | 12.71                      |
| 3           | 2                 | 815.6    | 0.221      | 453.5            | 582.675          | 13.48                      |

The queue capped simultaneous builds at two. Legacy native tasks overlapped
nearly the entire two-build phase and delayed the third admission. These single
batches support keeping the two-slot ceiling on this host. Repeat on an idle
host before estimating the speedup or raising the ceiling.
