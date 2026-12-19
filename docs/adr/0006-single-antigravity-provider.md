# Maintain one Antigravity provider in the fork

The fork will maintain Antigravity as an independent official plugin, with its launcher, adapter, hooks and tests in the BB repository. It will reuse the shared ACP bridge and the Bun runtime already shipped in the enhanced distribution so the generic ACP plugin can be disabled and users need no system Bun. A single Antigravity provider (`acp-agy`) keeps checkpoint forks and mid-turn steering consistent across installations and preserves existing adapter threads. The adapter can call the official CLI internally, including for checkpoint forks.

## Consequences

- Retire the native provider registration, duplicate selection rules, launcher switches, AGY-specific custom launch settings and separate adapter release chain. Preserve third-party licenses and attribution.
- Migrate legacy native threads once using verified conversation mappings. Preserve unmappable histories as read-only. Keep Full access as the sole execution mode and require an explicit choice before broadening access on migrated threads.
- Use the user-installed official CLI. Resolve the explicit path first, otherwise use the execution host's PATH. Use the same binary for discovery, execution, forks and hook checks. Remove adapter downloads and private CLI copies.
- BB owns installation, upgrades and repair of its hooks, including one-time adoption of identified matching manual installations. Preserve unrelated hooks. Surface capability failures and distinguish queued input from confirmed steering.
- Require fresh signed-in real-host delivery evidence on AGY-changing releases and allow reuse only for unaffected releases. See [Antigravity setup](../agy-acp.md) and [delivery evidence](../antigravity-baseline.md).
