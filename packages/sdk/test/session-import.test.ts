import { describe, expect, it, vi } from "vitest";
import { createBbSdk } from "../src/core.js";
import { createHttpTransport } from "../src/transport-http.js";

describe("session import SDK", () => {
  it("posts providers, sessions, and commit requests to v1 session-import routes", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const body =
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
        calls.push({ url, method: init?.method ?? "GET", body });
        if (url.endsWith("/api/v1/session-import/providers")) {
          return Response.json({
            hostId: "host_1",
            hostName: "local",
            providers: [
              {
                providerId: "demo-agent",
                displayName: "Demo Agent",
                icon: null,
                logoUrl: null,
                iconTint: null,
                pluginId: "provider-demo",
                supported: true,
                sources: [
                  {
                    id: "default",
                    path: "/tmp/demo",
                    configured: true,
                    hasNames: true,
                  },
                ],
              },
            ],
          });
        }
        if (url.endsWith("/api/v1/session-import/sessions")) {
          return Response.json({
            available: true,
            sessions: [
              {
                sessionId: "sess_1",
                cwd: "/tmp/project",
                title: "First chat",
                updatedAt: "2026-04-02T00:00:00.000Z",
                createdAt: "2026-04-02T00:00:00.000Z",
                nativeProject: null,
                imported: false,
                importedThreadId: null,
              },
            ],
            nextCursor: null,
          });
        }
        if (url.endsWith("/api/v1/session-import/sync-status")) {
          return Response.json({
            threads: [
              {
                threadId: "thr_1",
                providerId: "demo-agent",
                hostId: "host_1",
                sessionId: "sess_1",
                nativeUpdatedAt: "2026-04-03T00:00:00.000Z",
                localUpdatedAt: "2026-04-02T00:00:00.000Z",
                title: "Updated chat",
              },
            ],
          });
        }
        if (url.endsWith("/api/v1/session-import/sync")) {
          return Response.json({
            threadId: "thr_1",
            addedTurns: 2,
            addedItems: 4,
            updatedTitle: "Updated chat",
            updatedAt: "2026-04-03T00:00:00.000Z",
            upToDate: false,
          });
        }
        return Response.json({
          imported: [
            {
              sessionId: "sess_1",
              threadId: "thr_1",
              projectId: "proj_1",
              projectCreated: true,
              alreadyImported: false,
            },
          ],
          failed: [],
        });
      },
    );

    const sdk = createBbSdk({
      transport: createHttpTransport({
        baseUrl: "http://bb.test",
        runtime: "node",
        fetch,
      }),
    });

    const providers = await sdk.experimental_sessionImport.providers({
      hostId: "host_1",
    });
    expect(providers.hostId).toBe("host_1");
    expect(providers.providers).toHaveLength(1);

    const sessions = await sdk.experimental_sessionImport.sessions({
      hostId: "host_1",
      providerId: "demo-agent",
      sourceId: "default",
    });
    expect(sessions.sessions).toHaveLength(1);

    const committed = await sdk.experimental_sessionImport.commit({
      hostId: "host_1",
      providerId: "demo-agent",
      sourceId: "default",
      sessions: [
        {
          sessionId: "sess_1",
          cwd: "/tmp/project",
          title: "First chat",
        },
      ],
    });
    expect(committed.imported).toHaveLength(1);
    expect(committed.failed).toEqual([]);

    const syncStatus = await sdk.experimental_sessionImport.syncStatus({
      threadIds: ["thr_1"],
    });
    expect(syncStatus.threads).toHaveLength(1);

    const synced = await sdk.experimental_sessionImport.sync({
      threadId: "thr_1",
    });
    expect(synced.addedTurns).toBe(2);
    expect(synced.upToDate).toBe(false);

    expect(calls).toEqual([
      {
        url: "http://bb.test/api/v1/session-import/providers",
        method: "POST",
        body: { hostId: "host_1" },
      },
      {
        url: "http://bb.test/api/v1/session-import/sessions",
        method: "POST",
        body: {
          hostId: "host_1",
          providerId: "demo-agent",
          sourceId: "default",
        },
      },
      {
        url: "http://bb.test/api/v1/session-import/import",
        method: "POST",
        body: {
          hostId: "host_1",
          providerId: "demo-agent",
          sourceId: "default",
          sessions: [
            {
              sessionId: "sess_1",
              cwd: "/tmp/project",
              title: "First chat",
            },
          ],
        },
      },
      {
        url: "http://bb.test/api/v1/session-import/sync-status",
        method: "POST",
        body: { threadIds: ["thr_1"] },
      },
      {
        url: "http://bb.test/api/v1/session-import/sync",
        method: "POST",
        body: { threadId: "thr_1" },
      },
    ]);
  });
});
