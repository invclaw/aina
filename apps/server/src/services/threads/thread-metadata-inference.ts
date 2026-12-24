import { getAiServiceSelections, getEnvironment, getThread } from "@bb/db";
import type { PromptInput } from "@bb/domain";
import type {
  AppDeps,
  LoggedPendingInteractionWorkSessionDeps,
} from "../../types.js";
import {
  applyGeneratedThreadTitle,
  clearAgentThreadTitleState,
  clearDeferredAgentTitle,
  generateThreadMetadataWithOutcome,
  getAgentAppliedTitle,
  hasInjectedInstructionTitleSignature,
  isInjectedInstructionLeakTitle,
  readThreadUserPromptText,
  readTitleInput,
  rememberAgentAppliedTitle,
  sanitizeGeneratedTitle,
  setDeferredAgentTitle,
  takeDeferredAgentTitle,
} from "./title-generation.js";
import { dispatchThreadRenameCommand } from "./thread-commands.js";
import { runtimeErrorLogFields } from "../lib/error-log-fields.js";
import { perDbRegistry } from "../lib/per-db-registry.js";

const pendingTitles = new WeakMap<object, Map<string, Promise<void>>>();

interface ThreadTitleGenerationArgs {
  input: PromptInput[];
  projectId: string;
  threadId: string;
}

interface ApplyAgentThreadTitleArgs {
  threadId: string;
  threadName: string;
}

export function applyAgentThreadTitle(
  deps: Pick<AppDeps, "db" | "hub">,
  args: ApplyAgentThreadTitleArgs,
): boolean {
  if (getAiServiceSelections(deps.db)["thread-title"].mode === "off") {
    return false;
  }
  const title = sanitizeGeneratedTitle(args.threadName);
  if (title === null) {
    return false;
  }
  const thread = getThread(deps.db, args.threadId);
  if (!thread) {
    return false;
  }
  if (
    hasInjectedInstructionTitleSignature(title) &&
    isInjectedInstructionLeakTitle(
      title,
      readThreadUserPromptText(deps, thread),
    )
  ) {
    return false;
  }

  const previousAgentTitle = getAgentAppliedTitle(deps, args.threadId);
  const canReplaceCurrent =
    thread.title === null ||
    (previousAgentTitle !== undefined && thread.title === previousAgentTitle);
  if (!canReplaceCurrent) {
    return false;
  }

  if (perDbRegistry(pendingTitles, deps.db).has(args.threadId)) {
    setDeferredAgentTitle(deps, args.threadId, title);
    return false;
  }

  const applied = applyGeneratedThreadTitle(deps, {
    threadId: args.threadId,
    title,
    replaceExistingTitle: previousAgentTitle,
  });
  if (!applied) {
    return false;
  }
  rememberAgentAppliedTitle(deps, args.threadId, title);
  return true;
}

async function inferThreadTitle(
  deps: LoggedPendingInteractionWorkSessionDeps,
  args: ThreadTitleGenerationArgs,
): Promise<void> {
  const outcome = await generateThreadMetadataWithOutcome(deps, {
    input: await readTitleInput(deps, args),
    threadId: args.threadId,
  });
  const deferredTitle = takeDeferredAgentTitle(deps, args.threadId);
  const previousAgentTitle = getAgentAppliedTitle(deps, args.threadId);

  const title = outcome.metadata?.title;
  if (!title) {
    if (
      deferredTitle !== undefined &&
      getAiServiceSelections(deps.db)["thread-title"].mode !== "off" &&
      applyGeneratedThreadTitle(deps, {
        threadId: args.threadId,
        title: deferredTitle,
        replaceExistingTitle: previousAgentTitle,
      })
    ) {
      rememberAgentAppliedTitle(deps, args.threadId, deferredTitle);
    }
    return;
  }

  const applied = applyGeneratedThreadTitle(deps, {
    threadId: args.threadId,
    title,
    replaceExistingTitle: previousAgentTitle,
  });
  if (
    applied ||
    (previousAgentTitle !== undefined &&
      getThread(deps.db, args.threadId)?.title === title)
  ) {
    clearAgentThreadTitleState(deps, args.threadId);
  }
  if (!applied) return;
  const thread = getThread(deps.db, args.threadId);
  const environment = thread?.environmentId
    ? getEnvironment(deps.db, thread.environmentId)
    : null;
  if (
    !thread ||
    !environment ||
    (thread.status !== "active" && thread.status !== "idle")
  )
    return;
  dispatchThreadRenameCommand(deps, {
    environment: { id: environment.id, hostId: environment.hostId },
    providerId: thread.providerId,
    threadId: thread.id,
    title,
  });
}

export function startThreadTitleGeneration(
  deps: LoggedPendingInteractionWorkSessionDeps,
  args: ThreadTitleGenerationArgs,
): void {
  const pending = perDbRegistry(pendingTitles, deps.db);
  if (pending.has(args.threadId)) return;
  const settled = inferThreadTitle(deps, args)
    .catch((error) =>
      deps.logger.warn(
        {
          threadId: args.threadId,
          ...runtimeErrorLogFields(deps.config, error),
        },
        "Failed to generate thread title",
      ),
    )
    .finally(() => {
      pending.delete(args.threadId);
      clearDeferredAgentTitle(deps, args.threadId);
    });
  pending.set(args.threadId, settled);
}

export async function threadTitleSettled(
  deps: Pick<LoggedPendingInteractionWorkSessionDeps, "db">,
  threadId: string,
): Promise<void> {
  await perDbRegistry(pendingTitles, deps.db).get(threadId);
}
