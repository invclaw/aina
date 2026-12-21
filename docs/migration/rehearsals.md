# Mainline rehearsal, 17 December 2026

[Issue #64](https://github.com/invclaw/bb/issues/64) checks the integration branch against [#52](https://github.com/invclaw/bb/issues/52). The initial product was `2fa852811c81d1fb2de6113fbe897a6ad8234779`. The retest used `5289e1be032bb7e57098aa87e6ecaa1732d5289c`, including Account Pool #67 at `5dcf802b9f`. The verification record itself comes later. No live release, tag, installation, scheduler change or main push was part of this exercise.

## Platform coverage

| Platform        | Coverage                                     | Evidence                                                                                                                        | Not covered                                                                                                           |
| --------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Linux x86-64    | Covered for local upgrade and backup restore | Published enhanced release, built branch app, CLI, server and daemon on loopback. Real copied database and offline ACP turns.   | Publishing, automatic update delivery, a newly packaged standalone archive, live credentials and external model calls |
| Linux ARM64     | Partially covered                            | Release fixtures assembled synthetic ARM64 runtime metadata and checked source, architecture, missing files and digests on x64. | Native build, launch, update, migration and rollback                                                                  |
| Windows x64     | Partially covered                            | Desktop version, bundle validation, manifest promotion, repair and ordering fixtures on Linux                                   | Windows build, signing, installation, update and rollback                                                             |
| Other platforms | Not covered                                  | No device run                                                                                                                   | Browser interaction on mobile, iOS Simulator, other architectures and operating systems                               |

The Linux and Windows release jobs require their respective runners. The release workflow checks the runner architecture before packaging. Earlier ARM results in #39 and #40 concern a different upgrade.

## Existing data and rollback

The source installation reported `fork-v0.52.0-20261215.4`, earlier than the requested starting build. I used its data with the published **20261216.3** Linux x64 release, verified by the adjacent SHA-256 and extracted `release.json` (source `4909806832737a1332a0f2edb9d640218100f9f3`, Node 24.15.0). Both app versions report 0.52.0. The candidate used the built `packages/bb-app/dist` entries with the release's Node and enhanced adapters. Their version pins match.

1. Take an SQLite backup under a read transaction from a read-only mount. The snapshot began at 04:23:44 UTC+8. Copy configuration, plugin stores including WALs, plugin caches, artifacts and attachments into private storage. Exclude process locks, managed worktrees and the external thread-storage symlink. This tests database history, not recovery of external workspace files. The separate files are not an atomic snapshot of the entire host.
2. Use bubblewrap with private network, PID namespace, home, temp and run directories, a read-only host filesystem, a writable copy at the data path and private writable copies of path plugins that stage builds. Without these copies, the release and candidate reported read-only staging errors. Defer scheduled runs on the copy. Keep only loopback connectivity. Add a unique-session offline ACP echo agent to the copied predecessor settings, with session loading enabled. Select a synthetic account and Pi preference on the release for the final pass.
3. Run the release, create an ordinary thread and a parent and child, and wait for each to become idle. Save the stopped data directory as the restore point. Start the candidate on a copy. Continue each thread, restart the candidate and compare the logs. Stop the isolated candidate and restore the entire pre-upgrade copy with the previous program. The restore point precedes the candidate replies. Continue each restored thread again.
4. Use a different loopback port pair for each build. The launch pattern below assumes the isolated environment above and a private working directory. Set `entry` to the release's `node_modules/bb-app/dist` or the candidate's `packages/bb-app/dist`. Use the corresponding CLI inside that namespace.

```bash
gh release download fork-v0.52.0-20261216.3 -R invclaw/bb -p '*linux-x64.tar.gz*'
sha256sum -c bb-fork-v0.52.0-20261216.3-linux-x64.tar.gz.sha256
tar xzf bb-fork-v0.52.0-20261216.3-linux-x64.tar.gz
# In the sandbox, use 39170/39171, 39172/39173 and 39174/39175 in turn.
export BB_DATA_DIR="$copy" BB_SERVER_URL="http://127.0.0.1:$port" BB_HOST_DAEMON_PORT="$((port+1))"
node "$entry/bb-app.js" --bundled --no-in-app-updates --data-dir "$copy" \
  --server-bind-host 127.0.0.1 --server-port "$port" --host-daemon-port "$BB_HOST_DAEMON_PORT"
# From the same isolated environment while that instance is running
candidate() { node "$entry/bb.js" "$@"; }
candidate plugin list --json
candidate provider list --all --json
candidate todo list --json
candidate bookmarks list --json
candidate thread spawn --project "$project" --environment "$workspace" --provider acp-mc64 --prompt before-normal --json
# For a child add --parent-thread "$parent". Continue by saved ID after changing builds.
candidate thread tell "$id" after-normal --json
candidate thread wait "$id" --timeout 30s --json
candidate thread log "$id" --all --json
```

The snapshot had 8,869 threads and 185 migration records. SQLite quick check returned OK, foreign key check returned no rows, and both indexes from `0181_fork_activity_indexes.sql` existed. The release and restarted candidate returned identical raw JSON for up to 50 events per thread from an archived parent-child sample. For synthetic threads the comparison used the complete CLI logs. An unrestricted fake agent stalled on its first prompt. Restricting the test agent to the synthetic prompt tokens isolated the echo scenario. No real conversation was sent to a model.

The upgrade transferred 21 sidebar preference values byte for byte, replacing nine older values on the official list. Both ACP settings matched the predecessor, including the eight existing custom entries plus the test agent. The predecessor settings remained intact. Disabling the new thread list survived another restart. The active AGY and Cursor SDK choices and disabled legacy Cursor remained distinct. Todo and Bookmarks each returned identical CLI data with the other plugin disabled.

### Final pass

For the retest, the stopped release copy contained the original 8,869 threads and the three synthetic threads. The 8,872 thread records (including 6,842 parent links and 6,805 archived rows), 185 migration records, seven plugin schedule definitions and 251 automation definitions matched after upgrade. I compared ordered SHA-256 digests for thread identity, parent, source, lifecycle owner, archival and deletion fields. No claim of a full event-table comparison is implied. Server and daemon health checks passed. Wait for plugin startup to settle before reading status.

| Check                | Observation                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation history | Normal, parent and child all returned to idle. Each old reply preceded the new reply. The complete upgraded logs matched on restart.                                                                                                                                                                                                                                                           |
| Predecessors         | `thread-list-extras`, `acp-extensions`, `composer-tools` and `thread-search` disabled. Official Thread List, ACP and Composer ran. The lists contained 63 distinct plugin IDs and 22 distinct provider IDs, with no duplicates.                                                                                                                                                                |
| Todo and Bookmarks   | The CLI reported path sources changing to bundled sources for Todo 0.1.0 and Bookmarks 0.1.3. No reinstall was needed. All 107 Todo item rows and 28 bookmark rows matched by digest. CLI output also matched. Neither plugin had an explicit settings override.                                                                                                                               |
| Other plugins        | Account Limits 0.4.0 came from a local path, unlike the Git example in #40. Account Pool, Provider Retry, Side Chat, Pi and Automations were bundled 0.1.0. Returned configuration values matched. Pi retained `long`. The offline Account Pool entry remained enabled at priority 17. Its service reported needs-configuration immediately after adding the fixture and ran on the candidate. |

On restore, the full logs of all three threads matched the saved release logs byte for byte. The candidate replies were absent as expected. Each thread accepted a fresh turn. The release again ran the external predecessors, found both stores and returned the same settings, provider selections, account priority, Pi preference and schedule definitions. The real archived pair returned identical samples. The saved Account Pool entry was running after restart.

For same-ID plugins, the legacy installation rows still contain path metadata. The live CLI reports the effective bundled source. The rollback check uses the stopped backup, not a promise that older code can open every future schema in place.

The final pass compared `bb plugin config <id> --json` values, `bb pool account list --json`, available plugin and provider IDs, the two CLI item lists and ordered digests from the copied stores. The host tests also exercised the plugin succession retry and user override paths. No external account was contacted.

## Mainline and release

A temporary bare origin received the initial product as its only branch. A fresh `git clone --no-tags` showed just main and its tracking refs. Frozen install and the full Turbo build passed (80 tasks). Reproduce the Git portion with disposable paths.

```bash
git init --bare --initial-branch=main "$tmp/remote"
git push "$tmp/remote" HEAD:refs/heads/main
git clone --no-tags "$tmp/remote" "$tmp/clean"
cd "$tmp/clean"
scripts/run-resource-isolated -- pnpm install --frozen-lockfile
scripts/run-resource-isolated -- pnpm exec turbo run build --concurrency=3
git worktree add -b routine "$tmp/routine" origin/main
```

I simulated PRs with branches and squash merges on the bare remote. I used the fake audit and PR recorder pattern from `scripts/daily-security.test.mjs` for the actual `scripts/daily-security` entry point. A routine change advanced main to `c21421a61`. A lockfile proposal started there and advanced it to `c3c8d334a` only after merge. Both remote branches were deleted. A fresh worktree contained both changes. The no-change daily pass left only main, with no tags or extra PR. Git declined local deletion of the squashed routine branch by ancestry. Its disposable clone was removed. No aggregation, baseline reset or branch synchronization invocation appeared in the scripts or workflow search. The fork release trigger is manual.

A separate fixture merged the pinned release and main, aborted and retried, imported a later patch with provenance and raced a concurrent main update. The stale push failed. Merging the newer main retained both ancestors, the late patch, concurrent file and main documentation. An unfinished worktree retained its untracked edit. For three synthetic `GITHUB_ACTOR` values (new contributor, owner and automation), `NEEDS` fixtures passed `node scripts/required-checks.mjs` with all successes and failed for each selected test result of failed, skipped or absent. Live branch protection, workflow dispatch and external jobs remain unverified.

```bash
scripts/run-resource-isolated --profile package -- node --test \
  scripts/{resource-profile,upstream-review,fork-maintenance,fork-flow,daily-security}.test.mjs \
  scripts/fork-release/{enhanced/launch,windows-desktop}.test.mjs
```

All 28 tests passed. The release fixture advances main after pinning the source, represents interrupted packaging with incomplete ARM64 bytes and an absent checksum, and removes individual runtime and SDK assets. Incomplete input caused no tag or publication calls. Retry tagged the original SHA on the disposable remote. An incomplete draft stayed private, a complete draft could finish and published assets were not overwritten. The Windows tests also rejected stale feed promotion. These tests simulate publication. Installation evidence comes from the separate Linux run.

## Upstream

`gh release list -R get-bb/bb` showed no later stable desktop version. Only disposable clones fetched upstream. With Git 2.43.7 the following operations ran on separate temporary branches, using the initial and retest commits as project inputs.

```bash
tag=desktop-v0.52.0
release=d7a3c5d715c00f32decdbaf309e9b74e1ae89de7
git fetch --no-tags https://github.com/get-bb/bb.git \
  "refs/tags/$tag:refs/tags/$tag" refs/heads/main:refs/remotes/up/main
git switch -c trial "$project"
git merge --no-autostash --no-ff "$tag"
node scripts/upstream-review.mjs "$(git rev-parse HEAD)" "$tag" "$release"
git switch -c select "$project"
git cherry-pick -x 37bbb56193d4eed58330854025cc1f3b9ccb4ca0
node scripts/upstream-review.mjs "$(git rev-parse HEAD)" "$tag" "$release"
scripts/run-resource-isolated -- pnpm exec turbo run test --filter=@bb/thread-view -- test/thinking-status-line.test.ts
```

The tag was already an ancestor. Both reviews gave that merge base, no upstream patch, candidate fixes, overlap or conflicts. The project side includes the extensions in [plugin compatibility](../plugin-compatibility.md). Two clones produced byte-identical JSON for matching inputs. The selective import from upstream main retained author and source trailer, changed only the thinking-status parser and its tests and passed 11 tests. The retest import had the same thread-view tree. Main and shared refs compared equal before and after. The directory-split fixture also exercised a failed trial. Keep the existing baseline. The import needs no other patch and remains a trial.

## Monorepo checks

Linux x86-64, Node 24.22.1, pnpm 12.26.0, Turbo 2.11.13, SDK 0.6.256. Run one scoped job at a time. The final run used an empty home, a private temp directory, a non-root UID in a user namespace and 12 CPUs of affinity. Turbo reused cached results.

```bash
for task in build typecheck lint; do
  scripts/run-resource-isolated -- pnpm exec turbo run "$task" --continue --concurrency=2
done
scripts/run-resource-isolated -- pnpm exec turbo run test --continue --concurrency=1 '--filter=!@bb/provider-parity'
scripts/run-resource-isolated -- pnpm exec turbo run test --filter=@bb/provider-parity -- --maxConcurrency=3 --maxWorkers=1
node scripts/check-repo-rules.mjs --base origin/main
node scripts/check-provider-literal-ratchet.mjs --base origin/main
GITHUB_BASE_REF=main node .github/workflows/check-plugin-sdk-version.mjs
```

Final results were 80/80 build tasks, 129/129 typecheck tasks, 67/67 lint tasks and 132/132 test tasks outside parity. The separate parity run passed 75 tests. The app reported 6,723 passes and 20 skips, the server 4,955 passes and three skips, the SDK 515 passes and integration 80 passes. The final sidebar test passed again. Formatting, targeted Oxlint, repo rules, the provider ratchet and version lockstep passed.

The original run found stale ACP provider counts and an unbound loopback SDK in plugin tests, incorrect marketplace setup for Todo and Bookmarks, an effect updating search state synchronously, a plugin ID counted as a provider literal and the Account Pool process import fixed in #67. The fixes retain the original provider check and baseline. The SDK version check passed against `69acb2f0ff` with five changed files and a bump. It does not establish contract compatibility. See [the baseline evidence and controls](../plugin-compatibility.md) for unchanged upstream consumers and experimental differences.

A root UID, an existing Git marker in the system temp directory and local Codex writable roots affected the initial environment. Concurrent workers hit the scope's task limit. Lower concurrency and the isolated environment cleared these failures on targeted runs. The maintainer reported orphaned npm queries for Pi occupying the verification scope. The exact initiating test was not established. I also observed Pi and Codex npm version queries surviving the isolated daemon during offline shutdown and a subsequent scope refusal. Retrying after scope exit succeeded. Network-dependent discovery remains a hang risk. The #58 sidebar sorting failure did not reproduce in the full initial run or eight uncached repetitions of `PluginThreadList.row-isolation.test.tsx` with `--force --only --filter=@bb/app`. The fixed 50 ms wait remains timing-sensitive.

### Limits of the passing result

Three OpenCode ACP recordings drifted on both the candidate and release `4909806832`. I repeated the control in a disposable release checkout with `--filter=@bb/provider-parity -- src/scenarios.self.test.ts -t 'acp-opencode/(provider-exit|settings-steer|settings-follow-up)' --maxConcurrency=3 --maxWorkers=1`. Both runs skipped the follow-up rules for carrying input, settling turns and forwarding reasoning. The release control also skipped the steering rule for accepting each message once. A green parity task cannot verify those rules.

This report uses [the capability inventory](capability-disposition.md) and earlier ticket evidence for native UI interactions, the ACP Registry, domain boundaries and plugin compatibility. It does not certify those workflows on a real phone, enforce a new compatibility analyzer or replace the maintainer's domain review of the consolidated PR.
