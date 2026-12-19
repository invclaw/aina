import {
  getAntigravityUpgrade,
  getEnvironment,
  getThread,
  setAntigravityAccess,
  type DbQueryConnection,
} from "@bb/db";
import type { ThreadTimelineSessionOption } from "@bb/server-contract";
import type { SessionOptionSelectionPatch, Thread } from "@bb/domain";
import { ApiError } from "../../errors.js";

const OPTION = "antigravity-access";
function refuse(reason: string): never {
  throw new ApiError(
    409,
    "provider_session_unavailable",
    `Antigravity history is read-only. ${reason}`,
  );
}

export function checkAntigravityAccess(
  db: DbQueryConnection,
  threadId: string,
  hostId?: string | null,
) {
  const state = getAntigravityUpgrade(db, threadId);
  if (!state) return;
  if (state.failure) refuse(state.failure);
  const environmentId = getThread(db, threadId)?.environmentId;
  if (
    !state.hostId ||
    !environmentId ||
    getEnvironment(db, environmentId)?.hostId !== state.hostId ||
    (hostId !== undefined && hostId !== state.hostId)
  )
    refuse("The original execution host is required.");
  if (state.access !== "full")
    refuse(
      `To grant Full access, choose it in thread options or run bb thread options ${threadId} --set ${OPTION}=full.`,
    );
  return state;
}

export function adapterSessionId(
  state: ReturnType<typeof checkAntigravityAccess>,
  id: string,
): string {
  return state?.nativeId === id ? `native:${id}` : id;
}

export function withAntigravityAccess(
  db: DbQueryConnection,
  thread: Pick<Thread, "id" | "providerId">,
  options: ThreadTimelineSessionOption[] | null,
): ThreadTimelineSessionOption[] | null {
  if (thread.providerId !== "acp-agy") return options;
  const state = getAntigravityUpgrade(db, thread.id);
  if (!state) return options;
  const values = [
    {
      id: "read-only",
      label: "Keep read-only",
      description: null,
      group: null,
    },
  ];
  if (!state.failure)
    values.push({
      id: "full",
      label: "Grant Full access",
      description: null,
      group: null,
    });
  if (state.access === "pending" && !state.failure)
    values.unshift({
      id: "pending",
      label: "Choose access",
      description: null,
      group: null,
    });
  return [
    {
      id: OPTION,
      type: "select",
      label: "Antigravity history",
      description:
        state.failure ??
        "Continuing this conversation grants Full access on the execution host.",
      category: null,
      value: state.failure ? "read-only" : state.access,
      pendingValue: null,
      values,
    },
    ...(options ?? []).filter((option) => option.id !== OPTION),
  ];
}

export function applyAntigravityAccess(
  db: DbQueryConnection,
  thread: Thread,
  patch: SessionOptionSelectionPatch,
) {
  if (thread.providerId !== "acp-agy" || !Object.hasOwn(patch, OPTION))
    return false;
  const state = getAntigravityUpgrade(db, thread.id);
  const value = patch[OPTION];
  if (
    !state ||
    Object.keys(patch).length !== 1 ||
    (value !== "full" && value !== "read-only")
  )
    throw new ApiError(
      400,
      "invalid_request",
      "Choose Full access or read-only separately.",
    );
  if (state.failure) refuse(state.failure);
  setAntigravityAccess(db, thread.id, value);
  return true;
}
