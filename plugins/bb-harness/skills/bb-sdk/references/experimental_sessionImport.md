# bb SDK: experimental_sessionImport

5 methods of `experimental_sessionImport`: experimental_sessionImport.
Call one from a script with `await tools.bb({ method, args })`. Never pass `signal`.
Generated from the SDK's types by `scripts/generate-sdk-catalog.mjs`; do not edit.

## experimental_sessionImport.commit

`args`:

```ts
{
  hostId: string;
  providerId: string;
  sessions: {
    createdAt?: string | null;
    cwd: string;
    sessionId: string;
    title?: string | null;
    updatedAt?: string | null;
  }[];
  sourceId?: string;
}
```

Returns: `{ imported: { sessionId: string; threadId: string; projectId: string; projectCreated: boolean; alreadyImported: boolean; }[]; failed: { sessionId: string; error: string; }[]; }`

## experimental_sessionImport.providers

`args` (optional):

```ts
{
  hostId?: string;
}
```

Returns: `{ hostId: string | null; hostName: string | null; providers: { providerId: string; displayName: string; icon: string | null; logoUrl: string | null; iconTint: { light: string; dark: string; } | null; pluginId: string; supported: boolean; sources: { id: string; path: string; configured: boolean; has…`

## experimental_sessionImport.sessions

`args`:

```ts
{
  cursor?: string;
  hostId: string;
  providerId: string;
  sourceId?: string;
}
```

Returns: `{ available: boolean; sessions: { sessionId: string; cwd: string; title: string | null; updatedAt: string | null; createdAt: string | null; nativeProject: { id: string; name: string; position: number; } | null; imported: boolean; importedThreadId: string | null; }[]; nextCursor: string | null; }`

## experimental_sessionImport.sync

`args`:

```ts
{
  threadId: string;
}
```

Returns: `{ threadId: string; addedTurns: number; addedItems: number; updatedTitle: string | null; updatedAt: string; upToDate: boolean; }`

## experimental_sessionImport.syncStatus

`args` (optional):

```ts
{
  threadIds?: string[];
}
```

Returns: `{ threads: { threadId: string; providerId: string; hostId: string; sessionId: string; nativeUpdatedAt: string; localUpdatedAt: string; title: string | null; }[]; }`

## Types named above

### ExperimentalSessionImportCommitArgs

```ts
{
  hostId: string;
  providerId: string;
  sessions: {
    createdAt?: string | null;
    cwd: string;
    sessionId: string;
    title?: string | null;
    updatedAt?: string | null;
  }[];
  sourceId?: string;
}
```

### ExperimentalSessionImportProvidersArgs

```ts
{
  hostId?: string;
}
```

### ExperimentalSessionImportSessionsArgs

```ts
{
  cursor?: string;
  hostId: string;
  providerId: string;
  sourceId?: string;
}
```

### ExperimentalSessionImportSyncArgs

```ts
{
  threadId: string;
}
```

### ExperimentalSessionImportSyncStatusArgs

```ts
{
  threadIds?: string[];
}
```
