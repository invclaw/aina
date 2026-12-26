---
name: thread-list
description: "Inspect or change the sidebar thread list's layout preferences: organization mode, sort, section order, hidden groups, collapsed groups, and thread row actions."
---

# Thread list preferences

The Thread list plugin owns the sidebar's layout state. Read it with
`bb thread-list prefs list --json`; keys are `showProviderIcons`, `showRowMetadata`, `showProjectNames`, `showEmptyProjects`, `threadLifecycles`, `organizationMode`,
`dateGrouping`, `separateAutomationThreads`, `environmentGrouping`, `groupByReadStatus`, `chronologicalSort`, `sortDirection`, `sectionOrder`,
`manualSectionOrder`, `machineSectionOrder`, `contributionGroupOrder`, `hiddenGroups` (including the
built-in `threads` group), `rowActions`,
`collapsedSections`, `collapsedProjects`, `collapsedThreads`,
`collapsedEnvironments`, `collapsedThreadSections`, `collapsedMachines`, and `collapsedContributionGroups`.

```sh
bb thread-list prefs list [--json]
bb thread-list prefs get <key> [--json]
bb thread-list prefs set <key> <value> [--json]
bb thread-list prefs reset <key> [--json]
```

`set` takes JSON; a bare word is read as a string, so
`bb thread-list prefs set organizationMode machine` and
`bb thread-list prefs set manualSectionOrder '["pinned","sections","threads"]'`
both work. A value the key's schema rejects fails with
`invalid_preference_value` and leaves the stored value alone. Every open
window applies a change immediately. Sections themselves and a thread's
section are bb core state: use `bb thread section` and `bb thread update`.

On first load the plugin copies any non-default `sidebar.*` values from
`bb settings ui` once; after that the two are independent.

Collapsed groups stay collapsed when background threads appear or become
unread. Their headers retain activity indicators. Opening a thread reveals
its containing groups in that window only; neither opening a thread nor
background activity changes collapse preferences.

`environmentGrouping` decides whether sibling threads sharing one worktree
collapse into a single row: `"auto"` (default) groups them in every
organization except chronological, `false` never groups, and `true` always
groups. Children sharing their parent’s worktree stay directly beneath the
parent without another worktree header. `sortDirection` is `default` (each field's natural order: newest first
for dates, A–Z for titles), `ascending`, or `descending`.

With the default direction in Updated at order, active threads come first
(newest-created first). Inactive
roots use their latest attention time; inactive children use the later of their
attention time and last status change, so successful completion moves a child
above older activity without making it unread. This applies at every nesting
level and beneath pinned roots. Reading or renaming does not move a child.

`hiddenGroups` (default `[]`) moves groups into More, the same as a group
menu's Hide from list. Keys are `threads`, `project:<projectId>`,
`section:<sectionId>`, and `machine:<hostId>` (`machine:no-machine` for the
unassigned group); `threads` applies in every organization. Pinned cannot be
hidden, hiding keeps a group's threads, order, and collapse state, and IDs that
no longer exist stay saved without producing rows. `set` replaces the whole
list across organizations, so include existing keys to keep them hidden;
`reset` shows every group:

```sh
bb thread-list prefs set hiddenGroups '["threads","project:proj_example"]'
```

The header's Filter menu selects Active, Archived, or both; at least one must
remain selected. `bb thread-list prefs set threadLifecycles '["archived"]'`
shows archived threads, and `'["active","archived"]'` shows both. The default
is `'["active"]'`. Archived results load in pages; use Show more at the end
of the list. The same preference is available through `setPreference` RPC.

Organized by project, the Filter menu's Empty projects item toggles
`showEmptyProjects` (default `true`). With
`bb thread-list prefs set showEmptyProjects false`, project groups with no
visible threads are left out; hidden threads and threads shown under Pinned
do not count. A project reappears once it has a visible thread.

Every write is broadcast on the plugin's `preferences` realtime channel as
`{ key, value, origin }`. `setPreference` takes an optional `origin` string
that the broadcast repeats, so an open window can ignore the echo of its own
write; CLI writes and resets broadcast `origin: null`.

`rowActions` picks up to three quick-action buttons a thread row shows on
hover, left to right before its actions menu, as thread action keys: bb's
`bb--core/split`, `bb--core/copyLink`, `bb--core/read`, `bb--core/pin`,
`bb--core/rename`, `bb--core/archive`, `bb--core/delete`, the list's
`thread-list/move` (opens a section menu), or another plugin's
`<pluginId>/<actionId>`. Bare legacy ids such as `archive` and `core/<id>`
keys still work. The default is `'["bb--core/archive"]'` and `'[]'` leaves
only the menu. For example,
`bb thread-list prefs set rowActions '["bb--core/pin","bb--core/archive"]'`.
In the app, a thread
row's actions menu has Customize actions, which turns that row's quick
actions into three editable slots in place; each slot picks an action, a filled
slot can Hide, and filled slots drag to reorder. Done, Escape, or a click
elsewhere finishes.

Organize → Rows → Provider icons toggles the icon before each thread title.
`showProviderIcons` defaults to `true`; use
`bb thread-list prefs set showProviderIcons false` to hide them. Unknown
provider ids have no icon.

Organize → Rows → Metadata adds a line under each thread's title where plugins
draw metadata, such as GitHub PR Status's pull request number. Rows grow to
two lines only when a plugin shows something for them. `showRowMetadata` defaults to `false`; use
`bb thread-list prefs set showRowMetadata true` to turn it on.

Organize → Rows → Project names toggles the project name badge on thread rows in
Custom and automation views. `showProjectNames` defaults to `true`; use
`bb thread-list prefs set showProjectNames false` to hide them.

Organize → Groups → By read status lists threads that show the unread dot above
the rest, keeping the selected sort within each group. `groupByReadStatus`
defaults to `false`; use `bb thread-list prefs set groupByReadStatus true` to
turn it on. Parents start collapsed while it is on, without changing
`collapsedThreads`, and `environmentGrouping` is ignored. The open thread keeps
its place until another thread is opened.

New threads inherit the sidebar group where creation was invoked. Pinned
creates pinned threads; custom sections supply their section; project, machine,
and general thread groups start unsectioned and unpinned. Environment rows
reuse their environment and the containing group's placement. In Pinned,
they retain the group's common underlying section for unpinning; mixed-section
groups use no underlying section.

Organization defaults to `chronological`. Organize → Sections also lists registered
plugin grouping providers. Select one with
`bb thread-list prefs set organizationMode <pluginId>/<registrationId>`.
Only the selected provider reads all candidate root IDs, before folding and
windowing. Installing a provider does not change the selection. If it is absent
or fails, the list uses chronological temporarily and preserves the preference
for recovery. Row additions from enabled plugins compose in stable owner/key
order in every mode; they do not replace titles, status, navigation or actions.

Contributed groups keep complete parent trees; a child can show different row
information. Environment groups stay inside the root group. Their headers are
read-only metadata projections: dropping across groups does not change metadata.
`hiddenGroups`, `collapsedContributionGroups` and `contributionGroupOrder` use
canonical keys: `contribution:` followed by
`encodeURIComponent(JSON.stringify([providerKey, kind, groupKey]))`. `kind` is
`group`, `ungrouped` or `loading`; the latter two use an empty `groupKey`.
Use IDs returned by preferences rather than constructing keys by joining
delimiters. Renaming a label keeps its state; other providers retain their state.

In Custom, `bb thread-list prefs set dateGrouping true` groups loose threads by local calendar day when sorted by update or creation time. Enabling read grouping disables date grouping and vice versa. Use `bb thread-list prefs set separateAutomationThreads false` to mix automation runs and their descendants back into the main list. Both settings also accept the plugin's `setPreference` RPC.

Use `bb thread list --include-hidden --json` or SDK `threads.list` with `includeHidden: true`, `archived: false`, `originKind: "fork"` and `originPluginId: "side-chat"` to inspect side chats by source thread. Opening Side chats lists them. Selecting a chat opens ThreadChat for read tracking. Reduce motion in Thread list settings is local to this device.
