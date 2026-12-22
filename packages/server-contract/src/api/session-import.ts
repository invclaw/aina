import { z } from "zod";

const boundedIdSchema = z.string().min(1).max(256);

export const nativeSessionProjectSchema = z
  .object({
    id: z.string().min(1).max(512),
    name: z.string().min(1).max(256),
    position: z.number().int().nonnegative(),
  })
  .strict();
export type NativeSessionProject = z.infer<typeof nativeSessionProjectSchema>;

export const nativeSessionSourceSchema = z
  .object({
    id: boundedIdSchema,
    path: z.string().min(1).max(4096),
    configured: z.boolean(),
    hasNames: z.boolean(),
  })
  .strict();
export type NativeSessionSource = z.infer<typeof nativeSessionSourceSchema>;

export const nativeSessionWatchTargetSchema = z
  .object({
    rootPath: z.string().min(1).max(4096),
    ignoredPaths: z.array(z.string().min(1).max(4096)).max(64).optional(),
  })
  .strict();
export type NativeSessionWatchTarget = z.infer<
  typeof nativeSessionWatchTargetSchema
>;

export const nativeSessionSummarySchema = z
  .object({
    sessionId: boundedIdSchema,
    cwd: z.string().min(1).max(4096),
    title: z.string().max(512).nullable(),
    updatedAt: z.string().nullable(),
    createdAt: z.string().nullable(),
    nativeProject: nativeSessionProjectSchema.nullable(),
  })
  .strict();
export type NativeSessionSummary = z.infer<typeof nativeSessionSummarySchema>;

export const nativeSessionUserContentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }).strict(),
  z.object({ type: z.literal("image"), url: z.string().min(1) }).strict(),
  z.object({ type: z.literal("localImage"), path: z.string().min(1) }).strict(),
]);
export type NativeSessionUserContent = z.infer<
  typeof nativeSessionUserContentSchema
>;

export const nativeSessionItemStatusSchema = z.enum([
  "completed",
  "failed",
  "interrupted",
]);
export type NativeSessionItemStatus = z.infer<
  typeof nativeSessionItemStatusSchema
>;

export const nativeSessionItemSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("userMessage"),
      id: z.string().min(1),
      content: z.array(nativeSessionUserContentSchema),
    })
    .strict(),
  z
    .object({
      type: z.literal("agentMessage"),
      id: z.string().min(1),
      text: z.string(),
    })
    .strict(),
  z
    .object({
      type: z.literal("reasoning"),
      id: z.string().min(1),
      summary: z.array(z.string()),
      content: z.array(z.string()),
    })
    .strict(),
  z
    .object({
      type: z.literal("commandExecution"),
      id: z.string().min(1),
      command: z.string(),
      cwd: z.string(),
      status: nativeSessionItemStatusSchema,
      aggregatedOutput: z.string().optional(),
      exitCode: z.number().int().optional(),
      durationMs: z.number().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("toolCall"),
      id: z.string().min(1),
      server: z.string().optional(),
      tool: z.string().min(1),
      arguments: z.record(z.string(), z.unknown()).optional(),
      status: nativeSessionItemStatusSchema,
      result: z.unknown().optional(),
      error: z.string().optional(),
      durationMs: z.number().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("webSearch"),
      id: z.string().min(1),
      queries: z.array(z.string()).min(1),
      resultText: z.string().nullable(),
    })
    .strict(),
  z
    .object({
      type: z.literal("imageView"),
      id: z.string().min(1),
      path: z.string().min(1),
    })
    .strict(),
]);
export type NativeSessionItem = z.infer<typeof nativeSessionItemSchema>;

export const nativeSessionTurnSchema = z
  .object({
    id: z.string().min(1),
    status: nativeSessionItemStatusSchema,
    startedAtMs: z.number().int().nonnegative().nullable(),
    completedAtMs: z.number().int().nonnegative().nullable(),
    items: z.array(nativeSessionItemSchema),
  })
  .strict();
export type NativeSessionTurn = z.infer<typeof nativeSessionTurnSchema>;

export const nativeSessionTranscriptSchema = z
  .object({
    sessionId: boundedIdSchema,
    cwd: z.string().min(1).max(4096),
    title: z.string().max(512).nullable(),
    createdAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
    turns: z.array(nativeSessionTurnSchema),
  })
  .strict();
export type NativeSessionTranscript = z.infer<
  typeof nativeSessionTranscriptSchema
>;

export const nativeSessionImportSourcesHostInputSchema = z
  .object({
    providerId: boundedIdSchema,
    providerOptions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const nativeSessionImportSourcesHostOutputSchema = z
  .object({
    supported: z.boolean(),
    sources: z.array(nativeSessionSourceSchema),
    watchTargets: z.array(nativeSessionWatchTargetSchema).max(32).optional(),
  })
  .strict();

export const nativeSessionImportListHostInputSchema = z
  .object({
    providerId: boundedIdSchema,
    providerOptions: z.record(z.string(), z.unknown()).optional(),
    sourceId: boundedIdSchema.optional(),
    cursor: z.string().min(1).max(2048).optional(),
  })
  .strict();

export const nativeSessionImportListHostOutputSchema = z
  .object({
    available: z.boolean(),
    sessions: z.array(nativeSessionSummarySchema),
    nextCursor: z.string().nullable(),
  })
  .strict();

export const nativeSessionImportReadHostInputSchema = z
  .object({
    providerId: boundedIdSchema,
    providerOptions: z.record(z.string(), z.unknown()).optional(),
    sessionId: boundedIdSchema,
    sourceId: boundedIdSchema.optional(),
    cwd: z.string().min(1).max(4096).optional(),
  })
  .strict();

export const nativeSessionImportReadHostOutputSchema =
  nativeSessionTranscriptSchema;

export const sessionImportProvidersRequestSchema = z
  .object({
    hostId: boundedIdSchema.optional(),
  })
  .strict();
export type SessionImportProvidersRequest = z.infer<
  typeof sessionImportProvidersRequestSchema
>;

export const sessionImportProviderSummarySchema = z
  .object({
    providerId: boundedIdSchema,
    displayName: z.string().min(1),
    icon: z.string().nullable(),
    logoUrl: z.string().min(1).nullable(),
    iconTint: z
      .object({
        light: z.string(),
        dark: z.string(),
      })
      .nullable(),
    pluginId: boundedIdSchema,
    supported: z.boolean(),
    sources: z.array(nativeSessionSourceSchema),
  })
  .strict();
export type SessionImportProviderSummary = z.infer<
  typeof sessionImportProviderSummarySchema
>;

export const sessionImportProvidersResponseSchema = z
  .object({
    hostId: boundedIdSchema.nullable(),
    hostName: z.string().nullable(),
    providers: z.array(sessionImportProviderSummarySchema),
  })
  .strict();
export type SessionImportProvidersResponse = z.infer<
  typeof sessionImportProvidersResponseSchema
>;

export const sessionImportSessionsRequestSchema = z
  .object({
    hostId: boundedIdSchema,
    providerId: boundedIdSchema,
    sourceId: boundedIdSchema.optional(),
    cursor: z.string().min(1).max(2048).optional(),
  })
  .strict();
export type SessionImportSessionsRequest = z.infer<
  typeof sessionImportSessionsRequestSchema
>;

export const sessionImportListEntrySchema = nativeSessionSummarySchema.extend({
  imported: z.boolean(),
  importedThreadId: boundedIdSchema.nullable(),
});
export type SessionImportListEntry = z.infer<
  typeof sessionImportListEntrySchema
>;

export const sessionImportSessionsResponseSchema = z
  .object({
    available: z.boolean(),
    sessions: z.array(sessionImportListEntrySchema),
    nextCursor: z.string().nullable(),
  })
  .strict();
export type SessionImportSessionsResponse = z.infer<
  typeof sessionImportSessionsResponseSchema
>;

export const sessionImportSelectionSchema = z
  .object({
    sessionId: boundedIdSchema,
    cwd: z.string().min(1).max(4096),
    title: z.string().max(512).nullable().optional(),
    createdAt: z.string().nullable().optional(),
    updatedAt: z.string().nullable().optional(),
  })
  .strict();
export type SessionImportSelection = z.infer<
  typeof sessionImportSelectionSchema
>;

export const sessionImportCommitRequestSchema = z
  .object({
    hostId: boundedIdSchema,
    providerId: boundedIdSchema,
    sourceId: boundedIdSchema.optional(),
    sessions: z.array(sessionImportSelectionSchema).min(1).max(100),
  })
  .strict();
export type SessionImportCommitRequest = z.infer<
  typeof sessionImportCommitRequestSchema
>;

export const sessionImportCommitSuccessSchema = z
  .object({
    sessionId: boundedIdSchema,
    threadId: boundedIdSchema,
    projectId: boundedIdSchema,
    projectCreated: z.boolean(),
    alreadyImported: z.boolean(),
  })
  .strict();
export type SessionImportCommitSuccess = z.infer<
  typeof sessionImportCommitSuccessSchema
>;

export const sessionImportCommitFailureSchema = z
  .object({
    sessionId: boundedIdSchema,
    error: z.string(),
  })
  .strict();
export type SessionImportCommitFailure = z.infer<
  typeof sessionImportCommitFailureSchema
>;

export const sessionImportCommitResponseSchema = z
  .object({
    imported: z.array(sessionImportCommitSuccessSchema),
    failed: z.array(sessionImportCommitFailureSchema),
  })
  .strict();
export type SessionImportCommitResponse = z.infer<
  typeof sessionImportCommitResponseSchema
>;

export const sessionImportSyncStatusRequestSchema = z
  .object({
    threadIds: z.array(boundedIdSchema).max(200).optional(),
  })
  .strict();
export type SessionImportSyncStatusRequest = z.infer<
  typeof sessionImportSyncStatusRequestSchema
>;

export const sessionImportSyncStatusEntrySchema = z
  .object({
    threadId: boundedIdSchema,
    providerId: boundedIdSchema,
    hostId: boundedIdSchema,
    sessionId: boundedIdSchema,
    nativeUpdatedAt: z.string(),
    localUpdatedAt: z.string(),
    title: z.string().nullable(),
  })
  .strict();
export type SessionImportSyncStatusEntry = z.infer<
  typeof sessionImportSyncStatusEntrySchema
>;

export const sessionImportSyncStatusResponseSchema = z
  .object({
    threads: z.array(sessionImportSyncStatusEntrySchema),
  })
  .strict();
export type SessionImportSyncStatusResponse = z.infer<
  typeof sessionImportSyncStatusResponseSchema
>;

export const sessionImportSyncRequestSchema = z
  .object({
    threadId: boundedIdSchema,
  })
  .strict();
export type SessionImportSyncRequest = z.infer<
  typeof sessionImportSyncRequestSchema
>;

export const sessionImportSyncResponseSchema = z
  .object({
    threadId: boundedIdSchema,
    addedTurns: z.number().int().nonnegative(),
    addedItems: z.number().int().nonnegative(),
    updatedTitle: z.string().nullable(),
    updatedAt: z.string(),
    upToDate: z.boolean(),
  })
  .strict();
export type SessionImportSyncResponse = z.infer<
  typeof sessionImportSyncResponseSchema
>;
