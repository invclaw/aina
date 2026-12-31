import { toast } from "sonner";
import {
  experimental_MESSAGE_ACTION_GROUPS as GROUPS,
  type ComposerAttachment,
  type ExperimentalMessageActionDataInput,
  type PluginComposerApi,
  type ThreadChatMessageReference,
} from "@get-bb/plugin-sdk";
import {
  definePluginApp,
  experimental_appendQuoteToDraft,
  experimental_copyToClipboard,
  experimental_showErrorToast,
  experimental_useProviders as useProviders,
  experimental_useThread as useThread,
} from "@get-bb/plugin-sdk/app";
import { COMPACT_VIEWPORT_QUERY } from "@bb/shared-ui/hooks/use-compact-viewport";
import {
  createSharedTranslator,
  getDocumentLocale,
} from "@bb/shared-ui/lib/document-locale";

const messageActionsI18n = createSharedTranslator(
  "core-contributions-message-actions",
  {
    en: {
      copied: "Copied",
      copiedTextOnly: "Copied text; image could not be copied",
      failedToCopy: "Failed to copy",
      copyLink: "Copy link",
      messageLinkCopied: "Message link copied",
      failedToCopyMessageLink: "Failed to copy message link",
      copyMessage: "Copy message",
      editMessage: "Edit message",
      addToChat: "Add to chat",
      forkIntoNewThread: "Fork into new thread",
      failedToForkThread: "Failed to fork thread.",
    },
  },
);

const tMessageAction = (
  key: keyof typeof messageActionsI18n.catalog.en & string,
) => messageActionsI18n.translate(getDocumentLocale(), key);

function copyableText(message: ThreadChatMessageReference): string {
  return message.role === "user" ? message.text.trim() : message.text;
}

function hasCopyableContent(message: ThreadChatMessageReference): boolean {
  return (
    copyableText(message).length > 0 ||
    message.experimental_imageUrls.length > 0
  );
}

async function copyMessage(
  message: ThreadChatMessageReference,
  announceSuccess: boolean,
): Promise<boolean> {
  const text = copyableText(message);
  const imageUrls = message.experimental_imageUrls;
  const firstImageUrl = imageUrls[0];
  if (
    await experimental_copyToClipboard(
      firstImageUrl === undefined
        ? { text }
        : imageUrls.length === 1
          ? { text, imageUrl: firstImageUrl }
          : { text, imageUrl: firstImageUrl, imageUrls },
    )
  ) {
    if (announceSuccess) toast.success(tMessageAction("copied"));
    return true;
  }
  if (
    firstImageUrl !== undefined &&
    text.length > 0 &&
    (await experimental_copyToClipboard({ text }))
  ) {
    toast.success(tMessageAction("copiedTextOnly"));
    return true;
  }
  toast.error(tMessageAction("failedToCopy"));
  return false;
}

function addToChat(
  composer: PluginComposerApi,
  text: string,
  attachments: readonly ComposerAttachment[] = [],
): void {
  if (
    window.matchMedia(COMPACT_VIEWPORT_QUERY).matches &&
    document.activeElement instanceof HTMLElement
  ) {
    document.activeElement.blur();
  }
  composer.replace((current) =>
    experimental_appendQuoteToDraft(current, text, attachments),
  );
  composer.focus();
}

function useForkable({ threadId }: ExperimentalMessageActionDataInput) {
  const { thread } = useThread(threadId);
  const { providers } = useProviders();
  return (
    thread !== null &&
    thread.environmentId !== null &&
    thread.archivedAt === null &&
    providers.some(
      (provider) =>
        provider.id === thread.providerId && provider.capabilities.supportsFork,
    )
  );
}

const forksInFlight = new Set<string>();

export default definePluginApp((app) => {
  app.slots.messageAction({
    id: "copyLink",
    title: "Copy link",
    icon: "Link",
    experimental_placement: "menu",
    experimental_group: GROUPS.copy,
    experimental_order: 10,
    experimental_item: ({ message, navigate }) =>
      message.experimental_settled
        ? {
            label: tMessageAction("copyLink"),
            async run() {
              const url = new URL(
                navigate.experimental_threadHref(message.threadId, {
                  messageSeq: message.experimental_messageSeq,
                }),
                window.location.origin,
              ).toString();
              if (await experimental_copyToClipboard({ text: url })) {
                toast.success(tMessageAction("messageLinkCopied"));
              } else {
                toast.error(tMessageAction("failedToCopyMessageLink"));
              }
            },
          }
        : null,
  });
  app.slots.messageAction({
    id: "copy",
    title: "Copy message",
    icon: "Copy",
    experimental_group: GROUPS.copy,
    experimental_order: 20,
    experimental_item: ({ message }) =>
      hasCopyableContent(message)
        ? {
            label: tMessageAction("copyMessage"),
            async run({ invokedFrom, confirm }) {
              if (await copyMessage(message, invokedFrom !== "button")) {
                confirm();
              }
            },
          }
        : null,
  });
  app.slots.messageAction({
    id: "edit",
    title: "Edit message",
    icon: "Edit",
    experimental_group: GROUPS.edit,
    experimental_order: 10,
    experimental_item: ({ requestEdit }) =>
      requestEdit === null
        ? null
        : {
            label: tMessageAction("editMessage"),
            run: () => requestEdit(),
          },
  });
  app.slots.messageAction({
    id: "addToChat",
    title: "Add to chat",
    icon: "MessageSquarePlus",
    experimental_placement: "menu",
    experimental_group: GROUPS.compose,
    experimental_order: 10,
    experimental_item: ({ message, composer }) =>
      composer !== null &&
      (hasCopyableContent(message) ||
        message.experimental_attachments.length > 0)
        ? {
            label: tMessageAction("addToChat"),
            run: () =>
              addToChat(
                composer,
                copyableText(message),
                message.experimental_attachments,
              ),
          }
        : null,
  });
  app.slots.messageAction({
    id: "addSelectionToChat",
    title: "Add to chat",
    icon: "MessageSquarePlus",
    experimental_group: GROUPS.compose,
    experimental_order: 10,
    experimental_selectionItem: ({ selection, composer }) =>
      composer === null
        ? null
        : {
            label: tMessageAction("addToChat"),
            run: () => addToChat(composer, selection.markdown),
          },
  });
  app.slots.messageAction({
    id: "fork",
    title: "Fork into new thread",
    icon: "Fork",
    experimental_placement: "menu",
    experimental_group: GROUPS.branch,
    experimental_order: 10,
    experimental_useData: useForkable,
    experimental_item: ({ message, composer, data: forkable, sdk, navigate }) =>
      message.role !== "assistant" ||
      message.experimental_turnCompleted !== true ||
      composer === null ||
      !forkable
        ? null
        : {
            label: tMessageAction("forkIntoNewThread"),
            async run() {
              const threadId = message.threadId;
              if (forksInFlight.has(threadId)) return;
              forksInFlight.add(threadId);
              try {
                const fork = await sdk.threads.fork({
                  sourceThreadId: threadId,
                  sourceSeqEnd: message.sourceSeqEnd,
                  origin: "app",
                });
                navigate.toThread(fork.id);
              } catch (error) {
                experimental_showErrorToast({
                  error,
                  fallbackMessage: tMessageAction("failedToForkThread"),
                });
              } finally {
                forksInFlight.delete(threadId);
              }
            },
          },
  });
});
