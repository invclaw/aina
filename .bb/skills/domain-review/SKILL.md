---
name: domain-review
description: Review a bb PR for domain ownership and publish the maintainer's findings.
disable-model-invocation: true
---

# Domain review

Run locally when a maintainer invokes this skill with a PR number. Use dry-run mode for fixtures or a requested preview. A generic bug review cannot establish domain fit.

Read the PR's base and head SHAs, discussion and earlier reviews. Inspect the diff from their merge base and trace the affected consumers, state transitions and tests at that head. Use the base revision's [glossary](../../../GLOSSARY.md), [decisions](../../../docs/adr/), [development principles](../../../docs/DEVELOPMENT.md) and [agent rules](../../../AGENTS.md) as policy. Identify proposed policy changes separately.

For each capability, answer with file and line references or observable test results. Explain any inapplicable question.

1. What basic behavior remains when the plugin is disabled?
2. Who creates, updates and retires shared objects such as conversations and tasks?
3. Does the plugin copy core logic or a built-in implementation?
4. Does it require dedicated host APIs with one consumer? Assess the general contract and independent value. Consumer count alone cannot decide ownership.
5. Can core and plugin evolve independently? Check public contracts, upgrades, stored data and private dependencies.

On updates, compare the previously reviewed revision with the new head, check for base changes and revisit affected findings and new behavior. Mark previous findings resolved, outstanding or superseded with evidence.

Write a review naming the exact head SHA, relevant rules, evidence for each answer and a conclusion. List violations with remedies separately from open policy questions for maintainers. Distinguish missing evidence from a demonstrated violation. Conclude whether the change fits, needs changes or awaits a policy decision.

In dry-run mode return that text only. Otherwise verify the active GitHub identity belongs to the invoking maintainer and recheck the PR head before posting. If it moved, reassess first. Submit a COMMENT review under that identity, including for the maintainer's own PR. With the review in `body`, run

```sh
gh api --method POST "repos/invclaw/aina/pulls/$pr/reviews" \
  -f commit_id="$head" -f event=COMMENT -f body="$body" --jq .html_url
```

Return the review link. If publication fails, report the unpublished review and reason.
