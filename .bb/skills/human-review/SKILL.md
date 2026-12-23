---
name: human-review
description: Help a person review someone else's PR by explaining the top-level design, challenging whether the need is real and the complexity is justified, then judging platform fit and release risk. Excludes implementation-level bug hunting.
disable-model-invocation: true
triggers: [user]
---

# Human Review

Start with `$human-review <PR link, number or branch range>`. Help the reviewer answer three questions in order: Is this need worth serving? Should the platform carry this design long term? Is this change ready to release?

**Stay at the level of top-level design.** Do not hunt bugs line by line, check code edge cases, pick at style or review tests at implementation level, and do not hand off to a bug-finding workflow. Trace only the code needed to explain responsibilities, dependency direction, public contracts and runtime behavior. Raise an issue only if it would remain with a perfectly correct implementation.

**The review ends with the reply. Never apply changes automatically after reviewing.** List the suggested changes for the user and start only once they confirm specific ones. Asking for a review is not confirmation.

## Reconstruct the proposal and the current platform

- Confirm the target repository, target branch and revision under review. Read the proposal, linked needs, key discussion and the diff against the target branch. Establish who has what problem, why existing mechanisms fall short and how far the author promises to solve it. Separate the author's claims from your inferences.
- On the target branch, find the root and module-level rules, architecture decisions, glossary, extension guides and compatibility policy. Pick one comparable existing capability along the affected public interface or extension point and check the documents against the actual division of work. List conflicts and gaps. Treat convention only as grounds for inference. Rules added by this change are part of the proposal under review.
- Follow one representative user path before and after the change. State the entry point, who decides, who owns state and who consumes the result, and name each responsibility or contract that moves. Draw a small diagram when the relationships across components are complex.

## Challenge the need and the complexity first

Reach this section's conclusion before judging design details. A thorough proposal, finished code or a completed merge does not prove the need.

- **Is the need real?** Who hits the problem, in what situation, how often, and on what evidence? What happens if nothing is done? Can an existing capability, setting or document solve it? Separate real pain from speculative needs and scope added along the way. Say so when evidence is thin.
- **Is the complexity necessary?** Map each new state, abstraction, public interface, setting and parallel path to the problem it solves, and list anything unmatched as removable. Compare with doing nothing, reusing an existing mechanism and shipping the smallest useful scope, and state what each gives up. If no simpler path works, explain why the complexity is worth it.

Choose one conclusion: worth doing, reduce the scope, use a simpler approach, take the upstream implementation, or do not do it now. If the need does not hold up, lead with that and keep only what still affects the decision.

### Forks: compare with upstream

When the target repository is a fork, refresh the upstream refs, answer both questions and name the upstream revision checked. If upstream is unreachable, say this is unverified.

- **Does upstream have an equivalent?** Search upstream's default branch, recent releases and open PRs by behavior, not just by name. Report equivalent, partly equivalent or none found, with commits or PRs. If something usable exists, compare picking it directly, picking it with small adaptations and building separately, including prerequisite commits and behavior differences.
- **Will this make future upstream picks harder?** Check whether the change touches files upstream edits often, changes the meaning of an upstream interface, or takes version numbers or migration indexes that upstream also increments. Name the specific conflict points and consequences, and ways to diverge less, such as a separate plugin or new files.

Present both conclusions, the options, their costs and your recommendation as a separate decision for the user. The user decides whether to take upstream's version or accept the divergence.

## Judge the design

**Domain and ownership.** Map new concepts to existing terms, identities, lifecycles and rules. Look for one name with two meanings, two names for one meaning, or two places that can decide the same fact. Decide whether core, a plugin, the caller or another repository should own the capability, based on who owns the rules, which consumers share it and what evolves independently. Name the best home and why. A request from one plugin may still reveal a missing general extension point in core, so judge ownership of the mechanism and of the specific policy separately.

**Long-term cost.** How many places change for the next similar need, and who maintains them? If the design relies on unpromised behavior or bypasses an existing mechanism, explain the obstacle, the alternative and when the workaround can be removed.

**Compatibility and release.** Check the behavior of existing callers, plugins, settings and stored data in proportion to the actual impact. For staged upgrades or persisted state, trace mixed versions, upgrade order and whether existing state still works after rollback. Judge release risk from the scope of impact, observable signals and means of recovery, and name the users or deployments exposed.

**Performance regression.** Judge from the design whether the change adds work to startup, frequent interactions or paths that grow with data size, such as always-on subscriptions, repeated queries or full fetches. Follow the target repository's rule for when a performance report is required. Without one, expect a before-and-after comparison for affected paths. Check the report's revisions, environment, data scale and repetitions, whether it measures the cost actually added, and which metrics got slower and by how much. Conclude no apparent risk, regression or insufficient evidence. If a needed report is missing, name the scenario and metrics to measure.

**Test sufficiency.** Start from the product promise and affected contracts. Check what existing and new tests actually verify, and the CI and manual evidence for this revision. Separate existing coverage, confirmed passes and what cannot be verified. Conclude sufficient, partly sufficient or insufficient evidence. For gaps, give the scenarios most likely to change the decision and their expected results. Green CI alone does not prove a migration or compatibility promise.

## Reply to the reviewer

Open with the background, purpose and top-level design so someone who has not read the diff can restate the proposal. Follow immediately with whether the need is worth serving and the complexity necessary. For a fork, include the upstream comparison and the trade-offs awaiting the user's decision. Then judge platform fit, ownership and maintenance cost, followed by performance, tests, compatibility and release risk. Cite the target repository's documents, contracts or verification records beside each key judgment and explain how they support it.

End with separate recommendations on merging and releasing, and the conditions that would change them. Keep only disputes that affect the decision, each with a recommendation and reason. Phrase clarifications as questions the user can send directly to the author. If there is no substantive conflict, say so. On a repeat review, check the latest revision and focus on why the previous conclusion changed.

## Maintaining this skill

This skill comes from [`common-skills/human-review`](https://github.com/hxy91819/mason-skills/tree/main/common-skills/human-review) in mason-skills, which keeps the Chinese original. When you update this copy, port the change back there as part of the same task.
