import { threadActionsI18n } from "@/lib/i18n/thread-actions";
import { useMemo } from "react";
import type { PendingInteractionUserQuestionQuestion } from "@bb/domain";
import { QuestionForm } from "@bb/shared-ui/question-form";
import { useResolveThreadPendingInteraction } from "@/hooks/mutations/thread-interaction-mutations";
import { usePendingInteractionCancel } from "@/components/thread/pending-interactions/usePendingInteractionCancel";
import { getMutationErrorMessage } from "@/lib/mutation-errors";

interface UserQuestionAnswerFormProps {
  interactionId: string;
  isResolving: boolean;
  questions: readonly PendingInteractionUserQuestionQuestion[];
  threadId: string;
}

export function UserQuestionAnswerForm({
  interactionId,
  isResolving,
  questions,
  threadId,
}: UserQuestionAnswerFormProps) {
  const { t: translateThreadActions } = threadActionsI18n.useTranslate();

  const normalizedQuestions = useMemo(
    () =>
      questions.map((question, index) => ({
        ...question,
        shortLabel:
          question.shortLabel ??
          translateThreadActions("question", { index: index + 1 }),
        options: question.options ?? [],
      })),
    [translateThreadActions, questions],
  );
  const resolvePendingInteraction =
    useResolveThreadPendingInteraction(threadId);
  const { cancel, isStopping } = usePendingInteractionCancel({
    interactionId,
    threadId,
    origin: "provider",
  });
  const disabled = resolvePendingInteraction.isPending || isResolving;
  const error = resolvePendingInteraction.error
    ? getMutationErrorMessage({
        error: resolvePendingInteraction.error,
        fallbackMessage: translateThreadActions("submit"),
        lifecycleOperation: "resolve_interaction",
      })
    : null;
  return (
    <div>
      <QuestionForm
        key={interactionId}
        draftKey={`${threadId}:${interactionId}`}
        questions={normalizedQuestions}
        disabled={disabled}
        cancelDisabled={disabled || isStopping}
        onSubmit={(answers) => {
          return resolvePendingInteraction
            .mutateAsync({
              threadId,
              interactionId,
              resolution: { kind: "user_answer", answers },
            })
            .then(() => {});
        }}
        onCancel={async () => {
          await cancel();
        }}
      />
      {error ? (
        <div className="mt-2 shrink-0 rounded-md border border-surface-destructive-border bg-surface-destructive px-3 py-2 text-xs text-destructive-text">
          {error}
        </div>
      ) : null}
    </div>
  );
}
