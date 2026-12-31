# Aina CI retrospectives

Use these decisions to review the next comparable change. Follow PR links for published evidence. Run IDs identify original reports on the machine that ran them. A past result cannot verify a new revision.

## Review windows

The first local window starts at the merge of [#61](https://github.com/invclaw/aina/pull/61) on 2026-12-26 at 03:56:59 UTC. Count hosted jobs created after [run 51895893964](https://github.com/invclaw/aina/actions/runs/51895893964) at 04:20:08 UTC that day. Reconcile late results and retries by run, attempt and job. The individual cases below leave both boundaries unchanged.

## 2026-12-26 · Baseline and coverage

- Before [#61](https://github.com/invclaw/aina/pull/61), 24 published samples had a median wait plus execution time of 26 minutes and a P90 of 45m 44s. The sample omits unpublished runs. Keep queue time separate from execution.
- On `f267b7aee7`, file selection caught two of four injected failures. Vitest dependency discovery caught three. The full reference caught all four, including a runtime import.
- Keep full coverage for required dependencies and fall back to package tests when nightly coverage lapses. Check full-only failures against the same tree before changing selection.

## 2026-12-27 · File selection and retries

- From `bad0b53b64` to [#78](https://github.com/invclaw/aina/pull/78) (`dc4517ab16`), warm median time excluding queue fell from 411s to 229s for [#25](https://github.com/invclaw/aina/pull/25) and rose from 151s to 223s for [#59](https://github.com/invclaw/aina/pull/59). Each case had six warm runs per revision.
- Keep [file selection (#67)](https://github.com/invclaw/aina/pull/67) under observation. Check maintenance fixtures and app time on small changes. Separate cold starts from warm results.
- Five full runs failed in one nightly slot before [#79](https://github.com/invclaw/aina/pull/79). The next successful batch established recovery. Check the next deterministic failure for repeated dispatch within the same slot.

## 2026-12-28 · Server Harness selection

- [#83](https://github.com/invclaw/aina/pull/83) took 26m 21s in run `20261228T071012023Z-1f0cb342`. Both the CSS-only and component-only previews selected the full app and server suites.
- [Paired replays](../../../../docs/ci-performance.md#server-harness-selection) saved a median 275s across three pairs excluding queue. One pair saved 177s. With both sides warmed, a separate pair took 27m 10s and 21m 44s.
- Keep the [Harness split](https://github.com/invclaw/aina/pull/96). Check the actual test list on a plugin change and a server dependency change. Restore full coverage if a required test is missed or a cached result is invalid.

## 2026-12-29 · Six replays after the Harness split

- After [#96](https://github.com/invclaw/aina/pull/96) (`d275a0e6d1`), five replays passed required code checks. The [#83 replay](https://github.com/invclaw/aina/pull/83) kept 474 of 495 server files including cross-plugin tests. [#89](https://github.com/invclaw/aina/pull/89) reused the result, so it offers no independent timing.
- [#85](https://github.com/invclaw/aina/pull/85) correctly widened to the whole app package during a nightly gap. Shared dependencies in [#90](https://github.com/invclaw/aina/pull/90) and [#91](https://github.com/invclaw/aina/pull/91) retained the full server suite independently of scheduler health.
- The [#88 replay](https://github.com/invclaw/aina/pull/88) exposed five fixture failures in 1 GiB. Fix `9580b09227` passed 13 Docker checks under the same limit (run `20261229T061918052Z-8963d2f4`) and the native check. Recheck the limit after Node or resource detection changes.

## 2026-12-29 · Dependency and queue decisions

- [#99](https://github.com/invclaw/aina/pull/99) (run `20261229T085259908Z-12f2376c`) cleared the dependency audit. [#101](https://github.com/invclaw/aina/pull/101) (run `20261229T095120069Z-252106d4`) isolated the fixture, handled disappearing cache entries and moved the diff formatter to text-utils.
- Both passed 32 local checks and hosted quick checks. The extra full workflow failed on both PRs and their bases because TypeScript was missing.
- The #90 preview selected 2 plugin test packages instead of 46 after shared-ui dropped its thread-view dependency. Fork checks and the exclusive queue remained. Measure the next real thread-view PR before claiming time savings.
- Of 24 ordinary runs, 17 waited less than a second. All four waits over five minutes overlapped scheduled work. Keep the queue policy unless ordinary PRs repeatedly block each other on fork checks alone.

## 2026-12-30 · Fast preference and CLI guide

- [#113](https://github.com/invclaw/aina/pull/113) (`e10ceee970`, run `20261230T052629060Z-583c3630`) spent 643s on the full local server check. [Actions](https://github.com/invclaw/aina/actions/runs/52686721256/attempts/1) ran all 21 Harness files and the cross-plugin suite. The guide alone selected 16 shards and 42 plugin forks. The app alone selected eight shards and no forks. Keep full coverage for shared inputs ([#96](https://github.com/invclaw/aina/pull/96)).
- The host skill test failed under umask 077 and passed under 022 on the base. Setting exact fixture modes passed both locally and still caught a lost executable bit. Check the next hosted run for the same catalog mismatch.
