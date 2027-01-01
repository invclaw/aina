import type { Hono } from "hono";
import {
  publicApiRoutes,
  sessionImportCommitRequestSchema,
  sessionImportProvidersRequestSchema,
  sessionImportSessionsRequestSchema,
  sessionImportSyncRequestSchema,
  sessionImportSyncStatusRequestSchema,
  typedRoutes,
  type PublicApiSchema,
} from "@bb/server-contract";
import { browserRequestProblem } from "../browser-request-guard.js";
import { ApiError } from "../errors.js";
import { getRequestUser } from "../request-context.js";
import {
  commitSessionImport,
  getSessionImportSyncStatus,
  listSessionImportProviders,
  listSessionImportSessions,
  syncImportedThread,
} from "../services/session-import.js";
import type { AppDeps } from "../types.js";

export function registerSessionImportRoutes(app: Hono, deps: AppDeps) {
  const { post } = typedRoutes<PublicApiSchema>(app, {
    onValidationError: (message) =>
      new ApiError(400, "invalid_request", message),
  });
  const routes = publicApiRoutes.sessionImport;
  for (const route of Object.values(routes)) {
    app.use(route.path, async (context, next) => {
      const problem = browserRequestProblem(context, deps, {
        requireJsonForMutation: true,
      });
      if (problem) {
        throw new ApiError(problem.status, problem.code, problem.error);
      }
      await next();
    });
  }

  post(routes.providers, async (c, input) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await listSessionImportProviders(
        deps,
        sessionImportProvidersRequestSchema.parse(input),
        c.req.raw.signal,
      ),
    );
  });

  post(routes.sessions, async (c, input) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await listSessionImportSessions(
        deps,
        sessionImportSessionsRequestSchema.parse(input),
        c.req.raw.signal,
      ),
    );
  });

  post(routes.commit, async (c, input) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await commitSessionImport(
        deps,
        sessionImportCommitRequestSchema.parse(input),
        {
          createdByUserId: getRequestUser(c),
          signal: c.req.raw.signal,
        },
      ),
    );
  });

  post(routes.syncStatus, async (c, input) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await getSessionImportSyncStatus(
        deps,
        sessionImportSyncStatusRequestSchema.parse(input),
        c.req.raw.signal,
      ),
    );
  });

  post(routes.sync, async (c, input) => {
    c.header("Cache-Control", "no-store");
    return c.json(
      await syncImportedThread(
        deps,
        sessionImportSyncRequestSchema.parse(input),
        c.req.raw.signal,
      ),
    );
  });
}
