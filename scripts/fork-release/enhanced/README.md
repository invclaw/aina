# Enhanced Linux installation

Choose x64 for x86_64 or arm64 for aarch64 on glibc 2.35 or later. Download the
archive and its adjacent checksum. Run `sha256sum -c bb-<tag>-linux-<arch>.tar.gz.sha256`
with the actual filename, extract the archive and run `bin/bb-app` inside it.
Keep the directory intact. Node, adapters, hook and built-in plugins ship
together. The Antigravity adapter runs on BB's bundled Node runtime; the archive
contains no Bun. Installation needs no npm or GitHub access after download.
Sign-in and model requests need network access.

- Install and sign in to the official AGY CLI for Full access. Check
  `bin/bb-agy status`. History forking needs version 1.5.28 or newer. Restart
  after CLI upgrades. Back up any manual hook before `bin/bb-agy repair`.
- For Cursor Auto Review, use `bin/bb-cursor login` and `bin/bb-cursor status`.
  SDK sign-in works without cursor-agent.
- Control each provider independently in Settings → Providers. Keep existing
  custom agents and disabled providers across upgrades. Antigravity owns
  `acp-agy` independently of ACP providers. To switch a custom Cursor SDK
  agent to the bundled adapter, remove its conflicting entry and restart when idle. BB verifies the original history
  before resuming migrated Antigravity threads.

Check Settings → Updates or `bin/bb updates app status`. Use
`bin/bb updates app apply --when-idle` to install and restart. Older installations
showing npm need a manual upgrade first. Keep the old directory for rollback.
Configure agents on the host even when connecting from mobile.

## Optional plugins

Bookmarks ships as an independent official plugin. Existing installations keep
their data. For a new installation, run `bin/bb plugin install bookmarks` to
enable it.

To download a file, open the built-in preview and choose **Download** from
its menu. This works without installing a plugin.

For optional external plugins such as `todo` and `machine-gateway`, install
them from the [external collection](https://github.com/invclaw/bb-plugins).
Existing `builtin:todo` installations keep their stored database when switching
to the external `todo` plugin.

## Package sources

The verified bb checkout owns the wrappers, the Antigravity ACP launcher,
adapter, hooks, and AGY quota query. Staging builds `packages/antigravity-acp`
and bundles `plugins/provider-acp/src/agy-usage.ts` with the Plugin SDK process
helper. The release manifest records that checkout as `source` and copies the
[adapter pins](versions.json) into `adapters`.

| Component                                                   | Source of truth                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Antigravity launcher, ACP adapter, steering hooks, notices  | `packages/antigravity-acp` in the verified bb checkout (imported from `hxy91819/antigravity-acp` and `invclaw/bb-plugins`; licenses ship as `ANTIGRAVITY-ACP-LICENSE`, `ANTIGRAVITY-ACP-NOTICE`, `BB-PLUGINS-LICENSE`). |
| Cursor adapter, auth, attribution patch, LICENSE and NOTICE | [cursor-acp](https://github.com/hxy91819/cursor-acp/tree/d1cbf7dd1a4d5d7fcf99ef87cb59a41e8910cd5d), pinned by `cursor`.                                                                                                 |
| Cursor SDK, ACP SDK and esbuild                             | [Enhanced npm lockfile](package-lock.json) in the verified checkout.                                                                                                                                                    |
