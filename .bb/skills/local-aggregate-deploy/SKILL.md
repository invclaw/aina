---
name: local-aggregate-deploy
description: Build a verified BB main commit and replace a configured local service with health checks and rollback. Use for requested deployment or replacement validation.
---

# Local BB deployment

Start with the [verified release](../../../docs/fork-maintenance.md) and finish with a healthy service and matching machine CLI. Replacing the running service requires authorization for that target. Reuse authorization already granted in the session.

## 1. Select the target

Use the ignored `config/local-aggregate-web.json`, or `config/local-aggregate-web.<target>.json` when the request names a target. It holds the service unit, repo path, data directory, Node executable, bind host, ports, and CLI account settings. For a machine installer shim set `machineCli.home` and `machineCli.dataDir` to the CLI user's home and enrollment directory. For a direct Release wrapper use the service data directory and the wrapper owner's home. Omit `machineCli` only when generating the plan as that Release user. Stop if the file is missing. Never copy it, its data, or secrets into Git or between targets. Service model and first-time setup: [docs/local-aggregate-web-maintenance.md](../../../docs/local-aggregate-web-maintenance.md).

Compare the selected config with the actual system unit's ExecStart, WorkingDirectory, environment and drop-ins. The unit is authoritative for the installed target; an old config is a build input, not permission to replace the service with that old checkout. Preserve the unit's data directory, arguments, environment and mount requirements.

Every authorized environment upgrade also follows the [external plugin update checklist](../../../docs/feature-index.md#updating-external-plugins). Inspect actual sources and remote revisions, including local path plugins that `bb plugin update --all` skips. Prepare compatible updates before cutover and finish deferred updates after the new server is healthy; retain settings, data and enabled states.

## 2. Build (old service keeps running)

Record the old running SHA and the full new SHA from the successful release run. Check the public release body and tag against that SHA. For a source unit, fetch origin and use `git worktree add --detach <path> <verified-sha>`. Run the following commands inside this clean checkout. For an installed unit, download and check the corresponding release package instead.

```bash
scripts/run-resource-isolated --profile package -- <nodeExecutable> <node-bin>/pnpm install --frozen-lockfile
scripts/run-resource-isolated --profile package -- \
  <nodeExecutable> .bb/skills/local-aggregate-deploy/scripts/build-runtime.mjs --repo . --source <verified-sha>
<nodeExecutable> scripts/ensure-native-modules.mjs --check
```

`build-runtime.mjs` refuses a dirty tree or a checkout that differs from the supplied SHA or is outside the fetched main history, then builds only the SDK, app, server, host daemon, and bundled plugins with one Turbo task at a time. If the build is OOM-killed, leave the service running and retry after reducing competing load; never kill unrelated user processes. Before the first cutover on a machine, install `assets/oom-policy-continue.conf` as a drop-in for the unit and run `node .bb/skills/local-aggregate-deploy/scripts/test-resource-isolation.mjs`.

Include the release URL and verified SHA in the handoff. Deployment does not create a tag or publish anything.

For the first consolidated upgrade, check whether the installation uses DSH Auto Review. Verify its independent external adapter before upgrading those installations. The official ACP provider takes over from the external copy on first start.

Include a stopped backup in the cutover script for schema changes and plugin succession. `local-release.mjs --install` backs up only `bb.db`, and only when migrations changed; add plugin stores and external stores yourself. After stopping the old unit and before starting the new one, save the data directory including the database and sidecars, configuration and plugin stores, plus any external stores affected by the upgrade. Verify the backup before continuing. Succession changes settings and enablement even without schema changes. See the [restore rehearsal](../../../docs/migration/rehearsals.md).

## 3. Cutover from BB or an external agent

A BB thread may initiate an authorized service replacement and finish verification after it resumes. The running turn is interrupted during cutover. The server can [resume interrupted turns](../../../apps/server/src/services/threads/restart-resume.ts) after startup. It skips turns waiting for user input and limits repeated retries. Give the service manager the complete stop, backup, replacement, start, verification and rollback sequence before stopping BB.

Provider settings, named account bindings and dispatch aliases that take effect without a service restart can be configured and verified directly inside BB within the user's existing authorization. Use the provider's own skill and core CLI for those changes.

### Prepare while BB is running

1. Select the same installation model as the old unit: a built source checkout for a source unit, or a downloaded, checksum-verified and smoke-tested Release package for an installed launcher. Run `node scripts/fork-cutover.mjs <target-config.json> <target-directory> <verified-source-sha>` to generate the read-only replacement and rollback plan. The generator checks the actual unit against the selected drop-in and changes both ExecStart and WorkingDirectory; it does not execute the cutover. Preserve the original drop-in and both source SHAs. Run the plan’s CLI `check` as the configured account before scheduling. Choose an unused absolute `CLI_BACKUP` path under a private directory writable by that account.
2. Check `bb settings show --json | jq -e '.generalSettings.resumeThreadsAfterRestart == true'` on the target instance. To enable automatic recovery, run `bb settings general resumeThreadsAfterRestart true` and repeat the check. If recovery is disabled or unavailable, arrange external verification.
3. Stage the self-contained cutover script and paths for logs and results outside checkouts that packaging or cleanup may remove. The stop-through-start sequence must finish independently of an agent or a live BB API: stop, back up, run CLI `install` as the configured account before startup can regenerate the app launcher, apply the replacement, daemon-reload, start, poll health and identity, run CLI `verify` as the same account, and write the outcome. On a failed runtime gate, follow section 4 and record whether the old service started.
4. Pause new dispatches. Record the IDs of threads expected to continue, including the initiating thread, alongside a unique cutover ID, script, logs, result paths, unit, old/new directories and expected SHA. Schedule immediately.

### Schedule the independent cutover

Launch the prepared script as a separate systemd service. A delayed start leaves time to confirm the job was accepted and record its identity before the initiating thread is interrupted. For the system units used by the target configuration:

```bash
sudo -n systemd-run --unit=bb-cutover-<cutover-id> --on-active=10s \
  --property=Type=oneshot --property=RemainAfterExit=yes \
  /bin/bash <absolute-cutover-script>
```

Replace placeholders with the recorded cutover ID and script path. Use the manager and privileges matching the target service. The cutover script checks its own `/proc/self/cgroup` against the target unit's `ControlGroup` before stopping it: it must not be the target cgroup or a descendant. A regular `nohup`, `setsid` or background shell remains in the caller's cgroup. Use service mode so systemd launches and owns the cutover process. Keep the stop-through-start and rollback steps in the same independent task; issuing `systemctl stop` in the BB thread and planning to issue `start` afterwards cannot finish.

Confirm the timer/service was accepted and retain its name and journal. An external terminal agent remains a valid execution path when independent scheduling or automatic thread recovery is unavailable.

### Verify after BB returns

Read the saved result and `journalctl -u <cutover-unit>` before taking further action. If cutover is still running, follow that task; do not submit it a second time. A missing result requires checking the actual unit and thread state before retrying.

1. Poll server `/health` and host-daemon `/health`; check the target unit is `active`, actual ExecStart and WorkingDirectory identify the intended source/package, `/api/v1/system/version` matches the intended version, the plan’s CLI `verify` reports the same version from both the machine entry and `bb --version` in a clean environment with only `HOME` and `PATH=$HOME/.local/bin:/usr/bin:/bin`, and `NRestarts=0` after a short interval. For a Release package, require `release.json.source` to equal the verified release SHA. The independent script uses these same gates before reporting success; health alone cannot distinguish a healthy old package from the new one.
2. Check the recovery preference again. Inspect `bb thread show <id> --json` and `bb thread log <id> --limit 10` for each recorded thread. Allow time for startup retries and check queued work before manually continuing a turn. Report any gaps and keep the healthy server running while investigating them. Resume normal dispatches when ready. If the task rolled back, verify the old version and report the failed deployment instead of automatically repeating the switch.
3. Finish the external plugin checklist, including path-source builds/reloads and real configuration/data readback. Report per-plugin source revisions and outcomes with the BB release identity. For changes touching persistence or provider parameters, run one real API-level check against the service. Remove the completed transient timer/service and temporary script only after retaining any needed diagnosis and confirming no cutover work remains.

## 4. Failure and rollback

On a failed health or identity gate: stop the new unit, keep the data directory and unit journal, run the plan’s CLI `restore` to reinstate the previous machine entry and shim, restore the saved old drop-in including both pointers, and daemon-reload. If the new service could have run succession or migrations, preserve its data separately and restore the stopped backup before starting the old unit. Verify the previous plugin states, settings and conversations after restart. Otherwise start the old unit with its existing data. Record a failed CLI restore separately and still attempt to bring back the old service. Fix the problem in the owning branch and deploy again. Never run two BB instances on the same data directory.

### Repair the CLI without a cutover

When the CLI has drifted and the service version is already correct, identify the running build from the unit and its source SHA or Release manifest. Run `scripts/fork-machine-cli.mjs` with the configured CLI account and absolute config/target paths: `check <config> <target>`, then `install <config> <target> <backup>`, then `verify <config> <target>`. If verification fails, run `restore <config> <target> <backup>`. These commands do not manage systemd or enroll a machine; verify the unit invocation did not change.

## 5. Cleanup

After verification, remove superseded clean deployment worktrees with `git worktree remove` only when they are no longer in use or needed for rollback. Preserve dirty and unpublished work.
