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

| Category      | Checks                                                                           | Use for                                                                         |
| ------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `repository`  | Turbo-affected tasks and repository checks                                       | Scripts, configuration, actions and patches. The default choice.                |
| `maintenance` | Formatting, maintenance fixtures and repository checks. Turbo tasks are ignored. | Tooling that the fixed maintenance fixtures or its own workflow already verify. |
| `docs`        | Formatting and repository checks                                                 | Documents that no build or test reads.                                          |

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
   those checks and explain why skipping Turbo tasks is appropriate.
3. Reuse an existing rule or directory. Add a directory rule only when its files
   share a responsibility and required checks, including a new tool directory
   that has one file so far. Use an exact rule for a file in a mixed directory
   such as `scripts/`. Do not add a new category or mechanism for a hypothetical need.
4. If a Turbo task reads the file from outside its package, declare the input in
   `turbo.json`. A rule does not create that dependency.
5. Add a positive and a negative case, compare the plans, then resume the feature.

Whole-package or full coverage is valid when it matches the risk: record why.
It is not a way to leave a path unexplained.

## Selection boundaries (keep rules simple and graph-driven)

Keep CI selection maintainable for a long-lived fork. Do not grow parallel
selection engines outside the build graph:

- **Rely on Turbo for package selection**: use `turbo query affected`,
  `package.json` dependencies, and explicit `turbo.json` `inputs` to determine
  affected packages and cache reuse. Do not work around package boundaries by
  layering path-guessing rules on top.
- **No custom static analyzers or ad-hoc path blocklists**: do not add
  hand-written import, glob, or `tsconfig` parsers to
  `scripts/safari/related.mjs`, and do not scatter hardcoded plugin or file
  exception lists across `scripts/plan-ci.mjs`. Keep routine path rules
  declaratively in `scripts/ci-path-mappings.json` and structural dependencies
  in `package.json` / `turbo.json`.
- **Prefer converging specialized checks into Turbo tasks**: when reducing CI
  overhead without creating upstream merge conflicts, move standalone checks
  into standard Turbo tasks (so they inherit graph selection and content-hash
  caching) rather than adding external `if/else` trigger scripts. Keep heavy
  tasks separately named so local CI can still bound their concurrency and
  memory profile.
- **Use proven tools for file-level test narrowing**: keep
  `scripts/safari/related.mjs` to trivial sibling matching. If finer
  file-level test narrowing is needed later, evaluate Vitest's native
  `vitest related` (backed by Vite's module graph) instead of maintaining a
  custom parser.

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
