---
name: upstream-review
description: Compare a pinned stable get-bb/bb release with a project revision for a maintainer or local automation.
---

# Upstream review

Accept a full project commit, an upstream stable tag and its full peeled commit. Resolve these once for each run. Verify the tag against the get-bb/bb release record (exclude drafts and prereleases) and its commit against the upstream tag. Record both SHAs. Use a complete clone with both histories and the tag. If inputs are missing, prepare a disposable clone and fetch there only. Never update shared refs, merge, import or publish during review.

From the clone root run the following with Node and Git 2.38+ on Linux. Local automation can supply the same arguments directly and retain stdout as JSON. A nonzero exit means the comparison failed.

```sh
node scripts/upstream-review.mjs "$project" "$tag" "$release"
```

## Facts

Report the pins and merge base. Inspect both patches (`apiDiff` upstream and `localApiDiff` project) for exports, signatures, defaults and event changes in the SDK, contracts, provider bridge protocol and supporting packages. Trace re-exports such as provider types from `@bb/domain`. Check for new dependencies outside the tool’s path list. Identify public changes separately from internal edits and distinguish stable from experimental behavior. Source diffs alone cannot prove compatibility.

Report `conflicted` and any affected paths in `conflicts` from the isolated merge-tree trial and `overlap` from paths changed on both sides. A directory split can block merging even with an empty path list. Look for the same behavior under different names. Inspect `candidateFixes` by SHA, including dependencies and equivalent local fixes. This list filters upstream-only non-merge subjects for fix, bugfix, regression, revert, security or hotfix wording. Check release notes for omissions.

## Recommendations

In a separate section, weigh benefit, semantic conflicts, compatibility risk and maintenance cost using the [development principles](../../../docs/DEVELOPMENT.md). Recommend a whole release trial, selected commits with source SHAs and prerequisites, or deferral. Name the local behavior, plugins and upgrades to verify. Return the report to the caller.

## Keep the product name

When integrating upstream, resolve conflicts that differ only in the product name
by taking upstream's text. After the merge:

1. Run `node scripts/check-product-name.mjs --write`.
2. Review the diff for commands or identifiers that must stay bb.
3. Run `node scripts/check-product-name.mjs` again; it must pass.

Never rename identifiers, packages, environment variables or data paths to
resolve a conflict.
