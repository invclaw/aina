# CI selector maintenance

Read this when a check fails with a `CI_` error, or before changing how paths
select CI checks. A `CI_MAPPING_REQUIRED` failure is part of the current task:
resolve it, verify, and continue the feature.

## Errors

| Error                       | Meaning                                                        | Action                                                              |
| --------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| `CI_MAPPING_REQUIRED`       | A changed path has no classification.                          | Add a rule, as below.                                               |
| `CI_MAPPING_INVALID`        | The mapping data is malformed, conflicts, or reduces coverage. | Correct the rule. Ask the user about any reduction.                 |
| `CI_EVIDENCE_INVALID`       | Git history, the Turbo query or its result is unusable.        | Fix the checkout, base or query. Leave the mappings alone.          |
| `CI_REQUIRED_CHECK_MISSING` | A classified change lost a required task.                      | Fix the Turbo task graph or the selector. Leave the mappings alone. |

A failed selection produces no plan. `--full`, `--only` and manual tests do not
clear a failure for a PR. Full-stage runs of a commit already on `origin/main`
(scheduled regression) skip the diff classification and are not PR evidence.

## Where the rules live

| Concern                                            | Location                                           |
| -------------------------------------------------- | -------------------------------------------------- |
| Routine path rules                                 | `scripts/ci-path-mappings.json`                    |
| Built-in classification, protection and validation | `scripts/lib/ci-paths.mjs`                         |
| Check selection                                    | `scripts/plan-ci.mjs`, `scripts/lib/ci-checks.mjs` |
| Rule and validation tests                          | `scripts/ci-mappings.test.mjs`                     |
| Plan and entry-point tests                         | `packages/scripts/test/ci-selection.test.mjs`      |

Built-in rules win over data. Workspace directories, documentation listed in
`ci-paths.mjs`, maintenance tooling, global inputs and the CI execution chain are
built in. Changing them is a selector change: it gets the checks that protected
code gets, and a review of its own. The classifier and mapping CLI run
Turbo-affected checks and the selector contract suite. Only editing those
files does not force the full Linux matrix.

Data may add three categories, each as an exact path or a directory ending in
`/`:

| Category      | Checks                                                                      | Use for                                                                         |
| ------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `repository`  | Turbo-affected tasks and repository checks                                  | Scripts, configuration, actions and patches. The default choice.                |
| `maintenance` | Formatting, maintenance fixtures, repository checks and affected root lint. | Tooling that the fixed maintenance fixtures or its own workflow already verify. |
| `docs`        | Formatting and repository checks                                            | Documents that no build or test reads.                                          |

Data cannot name commands, exclusions, priorities or wildcards. A rule cannot
overlap another rule or a built-in path, and a new rule must match a tracked or changed
path, including the old path of a deletion. The inventory command reports
unused mappings on stderr without blocking unrelated changes.
Routine changes only add rules. A rule may be removed once no file needs it.

## Decide

1. Read what the file does, who runs or imports it, and what can break. Check
   that the failure is a classification gap and not a query or base failure.
2. Pick the smallest category whose checks cover those risks. When unsure, use
   `repository`. You can classify a new tool as `maintenance` without waiting
   for approval when established checks already cover it. At delivery, name
   those checks and explain why skipping workspace package tasks is appropriate.
3. Reuse an existing rule or directory. Add a directory rule only when its files
   share a responsibility and required checks, including a new tool directory
   that has one file so far. Use an exact rule for a file in a mixed directory
   such as `scripts/`. Do not add a new category or mechanism for a hypothetical need.
4. If a Turbo task reads the file from outside its package, declare the input in
   `turbo.json`. A rule does not create that dependency.
5. Add a positive and a negative case, compare the plans, then resume the feature.

Whole-package or full coverage is valid when it matches the risk: record why.
It is not a way to leave a path unexplained.

## Selection boundaries

Package selection belongs to Turbo's task graph (`package.json` and
`turbo.json`), not parallel heuristics in CI scripts:

- Do not add custom code or config parsers to infer affected packages or
  related tests; if finer narrowing is ever needed, use the build or test
  tool's own graph instead.
- Do not add ad-hoc path or plugin blocklists in selector scripts to skip
  checks; fix package boundaries or `turbo.json` inputs instead.

Keep the root `//#lint:type-aware` task when Turbo selects it for a
non-documentation change, including maintenance scripts mixed with fast
owner checks. Declare its inputs in `turbo.json`. Root-only lint uses
`--filter=//` and needs only root dependencies. A docs-only plan stays
lightweight even if Turbo reports all root tasks as affected.

## Verify

Commit the rule with the change, since validation reads committed trees.

```sh
BASE=$(git merge-base origin/main HEAD)
node scripts/check-ci-mappings.mjs --base "$BASE" --head HEAD
node --test scripts/ci-mappings.test.mjs
scripts/run-resource-isolated -- pnpm exec turbo run test --filter=@bb/scripts
node scripts/local-ci.mjs --base "$BASE" --dry-run
```

The first command lists each changed path with its category, rule and checks.
To compare plans, save the `--dry-run --json` output before and after the rule.
When the base already blocks, compare the original diagnostic with the new plan
and check that a neighbouring unrelated path still fails.
`node scripts/check-ci-mappings.mjs --list-unmapped --tree HEAD` lists the
backlog of a whole tree. Untouched files there do not block a change.

## Examples

**A maintenance checker (the i18n checker).** `scripts/check-i18n.mjs`, its test
and baseline share one job: validating translations. The maintenance plan runs
the checker test and the i18n guardrail, so it covers them. A neighbouring
`scripts/build-utils.mjs` is a build input of several packages: classifying it as
`maintenance` would drop those Turbo tasks, so it is `repository`. Ignoring new
files, or treating all of `scripts/` as lightweight, hides exactly that case.

**A new script family.** `scripts/monthly-email/` is one tool with its own
directory, so one `repository` directory rule covers its next file too. The
sibling `scripts/monthly-report.mjs` still fails until it is classified.

**Protected coverage.** A planner change stays global: a wrong planner can skip
any other check. A public plugin SDK change keeps its consumer, packaging and
fork checks even when the diff looks small. Neither is narrowed through
mapping data.

## Server test groups

`@bb/server#test` runs every server test by default. Only a fast plan can
exclude the Harness projects, and only if it would run the server suite,
Turbo attributes the change to the broad plugin inputs alone, and both the
poll and nightly slot are current. A missing or changed reason, a workspace
deletion or rename, or an unavailable schedule keeps the suite intact.
Direct test files still run by name. A plugin's declared `bb.server` or
`bb.host` entry and changes affecting Harness keep Turbo's server check
even when the owner also qualifies for file selection. A change only in
an indirectly imported plugin module can still run just the owner's tests.
The mainline incremental plan retains affected server tests. Check runtime
dependencies when reviewing a failure found only on mainline.

- Put ordinary server tests in the regular suite. Reserve
  `test/providers/bb-harness-*.test.ts` for tests whose runtime inputs are
  covered by `@bb/server#test:inputs` in `turbo.json`. That shared task supplies
  both test commands with the server, its prerequisites, providers and SDK.
  The default command additionally tracks every plugin.
- Keep cross-plugin tests in the regular suite. The existing
  `bb-harness-plugin-tools.test.ts` loads other built-ins at runtime and stays
  there. Give new cross-plugin suites a name outside the Harness pattern.
  When the entire group gains a dependency, declare it in the shared task.
  Ordinary plugin and UI changes need no CI edits.
- After changing the boundary, check Vitest collection in
  `apps/server/test/server-test-coverage.test.ts`, then run the scripts tests
  and `node scripts/verify-ci-inputs.mjs`. The server selector tests exercise
  a plugin UI change, real runtime entries, protected inputs and cache keys.
  Inspect the final commands as well as the affected graph. If a required
  test is missed or an incompatible result is reused, restore the full
  command first and investigate the dependency.

## Self-check

Use this while working. Report only the differences that matter.

- Why did no existing rule cover this change?
- Can an existing rule be reused or improved?
- Which other files will the new rule match?
- Why are the selected checks enough for the real risk?
- Will a similar file need another rule, and why?
- Which similar files must stay outside the rule, and how is that verified?

Programs block missing mappings, conflicts, missing targets and attempts to drop
required checks. Whether an abstraction is worth having, and whether the checks
are sufficient, is your judgment, backed by tests.

## Report

With the normal delivery, state the triggering files, the rule change, the checks
before and after, what is still required, the regression results and anything the
user should review. Routine additions need no interruption. Example: "Classified
the new report script as `repository`; it keeps Turbo-affected tasks and
repository checks. A second file in the same directory matches, an adjacent
script still blocks."

To reduce coverage, stop and tell the user which checks would be removed, the
risk and the options. Continue the undisputed work meanwhile. Data has no
approval field: an approved reduction is a reviewed selector change.
