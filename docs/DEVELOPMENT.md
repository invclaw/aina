# Developing bb

[invclaw/aina](https://github.com/invclaw/aina) sets its own [direction](VISION.md), [priorities](ROADMAP.md) and release cadence. Users should be able to upgrade bb and keep using their plugins. See the [glossary](../GLOSSARY.md) for ownership and compatibility terms.

## Integrate early on one mainline

A checkout of `main` should build the complete product. Follow [Contributing](../CONTRIBUTING.md) for every change, including tooling and documentation. [ADR 0002](adr/0002-mainline.md) explains the merge strategy.

- Start from current main. Split large features into short-lived changes with independently verifiable outcomes. Cover the original failure for fixes and exercise interacting modules together.
- Record motivation, trade-offs and verification in the commit, issue or PR. Remove branches and worktrees after integration once no work or builds depend on them. Rebase only unshared work.
- Verify security fixes independently and prioritize their PRs. Decide whether to release separately based on impact, without waiting for features or an upstream release.
- Tag a verified mainline commit on demand. Keep artifacts and release notes traceable to that revision. Revert regressions or ship a fix while preserving shared history and published tags.

## Decide where behavior belongs

Use the [feature maintenance index](feature-index.md) and [glossary](../GLOSSARY.md) to check current ownership across the three layers:

- **Core** (`apps/`, `packages/`): Shared workspace behavior, domain object lifecycles, and native shell/editor rendering that must work even when optional plugins are disabled.
- **Official plugins** (`plugins/`): Product capabilities isolated behind public plugin contracts and maintained, tested, and released with `invclaw/aina` (including built-in providers such as `provider-codex`, `provider-claude-code`, `provider-pi`, and `provider-acp`, plus `thread-list`, `composer`, and `bookmarks`).
- **Third-party plugins** (external repos such as `bb-plugins`): Personal workflows, private protocol adapters, optional integrations, and shared-instance tooling ([ADR 0005](adr/0005-personal-workspace.md)) that evolve independently over the public SDK.

Prefer public extension points for independently useful customizations. Integrate enhancements into the existing implementation, preserving upstream behavior, plugin IDs, preferences and data. Check upgrades for duplicate activation.

Before merging, invoke [domain review](../.bb/skills/domain-review/SKILL.md) as described in [ADR 0004](adr/0004-maintainer-review.md).

## Preserve upstream plugin compatibility

Plugins using the stable public API of the [verified baseline](adr/0003-plugin-compatibility.md) should run unchanged. Identify distribution extensions explicitly and document when plugins require them.

1. Prefer optional additions with capability detection and a working fallback. Preserve entry points, defaults, event semantics and lifecycle. Route core and plugin actions through the same public implementation.
2. For manifest, loader, SDK, protocol or extension changes, check the public contract and build relevant unchanged upstream plugins against the candidate SDK. Exercise installation, loading and key actions on the candidate host with upstream and local plugins. Verify existing settings and stored data after upgrades.
3. Record upstream, artifact and plugin versions, results and coverage gaps. Matching versions, successful builds and type checks alone cannot establish runtime compatibility. Report experimental changes separately.
4. Breaking a promised stable contract blocks merge. Keep old entry points or adapt in core. If compatibility cannot be preserved, resolve the baseline decision before merging, identify affected plugins, alternatives and migration steps, and document the boundary in release notes.

## Evaluate upstream changes

Use [upstream review](../.bb/skills/upstream-review/SKILL.md) to assess stable releases, significant fixes and API changes from [get-bb/bb](https://github.com/get-bb/bb). Use [upstream intake](../.bb/skills/upstream-intake/SKILL.md) for a one-off or scheduled pass over upstream main and for porting selected fixes. Prioritize security and compatibility. Weigh user benefit, dependencies, overlap and ongoing maintenance.

- Prefer a trial integration of a stable tag on a temporary branch from main when adaptation is manageable. Even a clean merge needs semantic review and tests for local features, conversation data, plugin contracts, upgrades and release channels.
- For selected fixes, identify prerequisites and apply them in order with `git cherry-pick -x`. Preserve source SHAs through conflicts and record adaptations.
- When designs diverge, clarify the problem before choosing a partial port, keeping local behavior or deferring. Retain attribution and licenses.
- Where upstream covers local work, compare behavior and regressions before removing duplicates. Verify existing users and plugins retain their workflows.

Direct contributions to [invclaw/aina](https://github.com/invclaw/aina/issues). Do not open, update or reopen upstream PRs or maintain submission branches.
