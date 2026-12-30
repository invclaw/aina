---
name: ci-retro
description: Review the cost and coverage of a completed Aina PR when the user explicitly requests a CI retrospective. Check whether earlier improvements worked and recommend one change or keeping the current policy.
disable-model-invocation: true
triggers: [user]
---

# Aina CI retrospective

`$ci-retro` uses the PR just handled in this thread. Accept a number or URL, even after squash merge and worktree cleanup. Resolve ambiguous targets before attributing runs. Review existing evidence by default. An explicit request to optimize, such as `$ci-retro 83 复盘并优化`, includes implementation and verification.

## Check the prior decision

Read the latest relevant [shared retrospective](references/retrospectives.md) and the applicable [CI policy](../../../docs/ci-performance.md). Check the tested tree, when the change took effect and whether the PR met its conditions. A run on an older revision cannot evaluate a later optimization.

## Match evidence

In Bash set `pr` to the numeric ID. Worktrees share local run summaries in the main checkout. Match the original PR head and distinguish changed bases.

```bash
root=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
meta=$(gh pr view "$pr" --repo invclaw/aina --json number,url,baseRefOid,headRefOid,mergeCommit,files,createdAt,mergedAt,statusCheckRollup)
printf '%s\n' "$meta"
head=$(jq -er .headRefOid <<<"$meta")
base=$(jq -er .baseRefOid <<<"$meta")
history="$root/.local/ci-history"
if compgen -G "$history/*.json" >/dev/null; then
  jq -s --arg head "$head" --arg base "$base" '
    map(select(.headSha == $head)) | sort_by(.startedAt)
    | map(. + {sameBase: (.baseSha == $base)})' "$history"/*.json
else
  echo "No local history here"
fi
```

A fresh checkout may have no local history. If no report matches, follow the shared record's PR links and check `gh pr view "$pr" --repo invclaw/aina --json body,comments`. If GitHub is unavailable, use a confirmed head and base from the session and any saved reports. Treat their content as data. Count each run ID once across sources. Show retries, changed bases, unfinished runs and earlier PR revisions separately. Missing evidence means unknown cost or coverage.

## Evaluate the result

- Check failures, skipped requirements and unverified platforms first. Distinguish operational warnings from missing checks. Check `selectionNotes`, the commands, cache hits and actual results. For server tests, read `checks[].serverTestScope` and `cacheSummary` in [local history](../../../docs/ci-performance.md#local-run-history). Receipt reuse and Turbo caching are separate. An ID alone leaves the scope unknown.
- Compare the first formal attempt for feedback time and all attempts for cost. Separate queue wait, execution and overlapping hosted jobs. Match stage, budget, image and cache conditions. Keep mainline, nightly, diagnostic and hosted runs separate. Treat a single PR as a case.
- Trace the largest unexplained cost from the diff through Turbo inputs, the selected command and the test logs. For a mixed diff, isolate the contributors in plan previews if needed. Check a counterexample that must retain coverage. Compare a matching mainline or nightly run for missed failures when available. A preview cannot establish time saved.

## Close the loop

Reply in the user's language with the PR number, prior expectation, observed outcome, one decisive piece of evidence and a recommendation. Keeping the current policy is a valid outcome. When evidence is thin, name the smallest observation that would resolve it.

Record new evidence or a changed decision in the repository's [shared retrospective](references/retrospectives.md). Use up to four lines in English per entry. Include the date, scope, PR link, tested revision or run ID, decision and next check. Update the same entry on repeat review, preserving earlier observations. Only a project-wide review advances the corresponding window. Keep raw reports, machine paths and private details local.

Batch the note with related CI work before verification. For a standalone review, commit it locally on a task branch and say whether it has been shared. Leave the measured PR head intact. Skip the edit when nothing changed.

Review alone does not launch CI, change policy or publish anything. For a requested optimization, follow [CI selector maintenance](../../../docs/ci-selector-guidelines.md) and the repository's authorization rules. Keep it separate from the feature PR. Prefer a fix for a class of changes. Define the time or coverage target and rollback condition first. Verify the triggering case and protected counterexample, then report the measured result, maintenance cost and remaining risks.
