# Rows under the thread header

`app.slots.experimental_threadHeaderRow({ id, order?, component })` adds a
full-width row directly under the header of every thread pane, split panes
included, above the conversation. Rows stack by `order` ascending (unset last,
ties in registration order).

```tsx
app.slots.experimental_threadHeaderRow({
  id: "sibling-tabs",
  order: 0,
  component: SiblingTabs,
});
function SiblingTabs({
  threadId,
  environment,
}: ExperimentalThreadHeaderRowProps) {
  const { threads } = experimental_useSidebarThreads();
  const navigate = useBbNavigate();
  if (environment === null) return null;
  const siblings = threads.filter(
    (thread) => thread.environment?.id === environment.id,
  );
  if (siblings.length < 2) return null;
  return (
    <TabStrip
      threads={siblings}
      activeId={threadId}
      onSelect={(id) => navigate.toThread(id)}
    />
  );
}
```

The component receives `{ threadId, projectId, environment }` and mounts once
per visible thread; `environment` is `{ id }` taken from the thread, null when
it has none. Return null to take no space. Plugin hooks work as in any slot:
`experimental_useAppPanel()` and `experimental_usePanelTabs()` act on that
thread's side panel. A crash removes only that row for that thread.

## Replacing the thread title

`app.slots.experimental_threadHeaderTitle({ id, component })` replaces the
thread title text in the header of every thread pane, split panes included.
The component receives `{ threadId, projectId, environment }` plus optional
chrome context and controls (`ExperimentalThreadHeaderTitleProps`):

- `headerStyle`: `"floating"` when the pane uses the translucent floating glass
  header, or `"bar"` for the classic full-width header bar.
- `threadTitle`: resolved display title of the thread (useful for tooltips or
  fallback text).
- `isSecondaryPanelOpen`: whether the thread's right-hand secondary panel or
  compact drawer is currently open.
- `onToggleSecondaryPanel`: callback routed through bb's core panel toggle
  handler so a floating header pill can open or close the secondary panel.

Use it when a header row already shows the thread title, or to render a compact
header pill or breadcrumb instead:

```tsx
app.slots.experimental_threadHeaderTitle({
  id: "breadcrumb",
  component: Breadcrumb,
});
function Breadcrumb({
  projectId,
  environment,
}: ExperimentalThreadHeaderTitleProps) {
  const navigate = useBbNavigate();
  const names = useWorkspaceNames(projectId, environment);
  return (
    <span className="flex min-w-0 items-center gap-1 truncate">
      <button type="button" onClick={() => navigate.toProject(projectId)}>
        {names.project}
      </button>
      {environment ? <span>› {names.workspace}</span> : null}
    </span>
  );
}
```

`useWorkspaceNames` stands for your own lookup through the SDK.

bb keeps everything else in the header: the Thread actions menu right after
the title, header actions, pane controls, the right-panel toggle and the
window drag region. While the user renames the thread, bb shows its rename
field in place of your title. Double-click does not start a rename on a
plugin title, and in a split layout dragging the pane starts only from parts
of the title that are not links, buttons or inputs. The window title stays
the thread title. One title wins, by the exclusive-slot rule
(`threadHeader.titleProvider`; see exclusive-slots.md):
the user's pick, else the first plugin the user installed by plugin id. A crash
shows bb's title for that thread.

For a plugin page that should look like a thread page, give the navPanel an
`experimental_headerTitle` with the same breadcrumb and set
`experimental_hideFromNavigation: true` (see frontend-core-slots.md).
