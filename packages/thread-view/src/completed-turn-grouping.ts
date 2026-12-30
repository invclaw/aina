import type {
  EventProjectionAssistantTextMessage,
  EventProjectionMessage,
  EventProjectionTurn,
} from "./event-projection-types.js";
import { getProjectionSummaryCount } from "./apply-turn-message-detail.js";
import { getMessageStartedAt } from "./format-helpers.js";
import {
  findLastTerminalTimelineMessage,
  isSingletonContextManagementOperation,
  isTimelineUngroupableMessage,
} from "./timeline-message-helpers.js";

interface CompletedTurnSummaryGroup {
  kind: "summary";
  startedAt: number;
  completedAt: number | null;
  segmentIndex: number | null;
  sourceMessages: EventProjectionMessage[];
  summaryCount: number;
}

interface CompletedTurnUngroupedMessage {
  kind: "ungrouped-message";
  message: EventProjectionMessage;
}

export type CompletedTurnSummaryItem =
  | CompletedTurnSummaryGroup
  | CompletedTurnUngroupedMessage;

export interface CompletedTurnMessageGroups {
  summaryItems: CompletedTurnSummaryItem[];
  terminalMessages: EventProjectionMessage[];
  trailingMessages: EventProjectionMessage[];
}

interface CompletedTurnMessageSlices {
  summaryMessages: EventProjectionMessage[];
  terminalMessages: EventProjectionMessage[];
  trailingMessages: EventProjectionMessage[];
}

interface SummaryMessageBounds {
  startedAt: number;
}

function isCompletedTurnSummaryGroup(
  item: CompletedTurnSummaryItem,
): item is CompletedTurnSummaryGroup {
  return item.kind === "summary";
}

function unwrapSingletonContextManagementGroups(
  items: readonly CompletedTurnSummaryItem[],
): CompletedTurnSummaryItem[] {
  return items.map((item) => {
    if (
      item.kind !== "summary" ||
      !isSingletonContextManagementOperation(item.sourceMessages)
    ) {
      return item;
    }

    const onlyMessage = item.sourceMessages[0];
    if (!onlyMessage) {
      throw new Error("Singleton context-management group has no message");
    }
    return { kind: "ungrouped-message", message: onlyMessage };
  });
}

function getSummaryMessageBounds(
  sourceMessages: readonly EventProjectionMessage[],
): SummaryMessageBounds {
  const firstMessage = sourceMessages[0];
  if (!firstMessage) {
    throw new Error("Cannot derive summary message bounds from no messages");
  }

  let startedAt = getMessageStartedAt(firstMessage);
  for (const message of sourceMessages.slice(1)) {
    startedAt = Math.min(startedAt, getMessageStartedAt(message));
  }
  return { startedAt };
}

function applySingleSummaryTurnBounds(
  turn: EventProjectionTurn,
  items: readonly CompletedTurnSummaryItem[],
): CompletedTurnSummaryItem[] {
  const summaryGroups = items.filter(isCompletedTurnSummaryGroup);
  if (summaryGroups.length !== 1) {
    return [...items];
  }

  const onlySummaryGroup = summaryGroups[0];
  return items.map((item) =>
    item === onlySummaryGroup
      ? {
          ...item,
          startedAt: turn.startedAt,
          completedAt: turn.completedAt,
        }
      : item,
  );
}

function splitCompletedTurnMessages(
  messages: readonly EventProjectionMessage[],
  terminalMessage: EventProjectionMessage | undefined,
): CompletedTurnMessageSlices {
  if (!terminalMessage) {
    return {
      summaryMessages: [...messages],
      terminalMessages: [],
      trailingMessages: [],
    };
  }

  const terminalIndex = messages.findIndex(
    (message) => message.id === terminalMessage.id,
  );
  if (terminalIndex === -1) {
    return {
      summaryMessages: [...messages],
      terminalMessages: [terminalMessage],
      trailingMessages: [],
    };
  }

  const terminalMessageAtIndex = messages[terminalIndex];
  if (!terminalMessageAtIndex) {
    throw new Error(
      `Cannot split completed turn messages at index ${terminalIndex}`,
    );
  }

  return {
    summaryMessages: messages.slice(0, terminalIndex),
    terminalMessages: [terminalMessageAtIndex],
    trailingMessages: messages.slice(terminalIndex + 1),
  };
}

const CJK_CHAR_PATTERN =
  /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/;
const FENCED_CODE_BLOCK_PATTERN = /^\s*(?:```|~~~)/m;
const MARKDOWN_HEADING_PATTERN = /^\s*#{1,6}\s+\S/m;
const MARKDOWN_TABLE_SEPARATOR_PATTERN =
  /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const MARKDOWN_LIST_ITEM_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\S/;
const SUBSTANTIVE_HEADING_MIN_WEIGHT = 80;
const SUBSTANTIVE_LIST_MIN_ITEMS = 3;
const SUBSTANTIVE_THREE_ITEM_LIST_MIN_WEIGHT = 80;
const SUBSTANTIVE_TWO_ITEM_LIST_MIN_WEIGHT = 140;
const SUBSTANTIVE_MULTI_PARAGRAPH_MIN_WEIGHT = 140;
const SUBSTANTIVE_SINGLE_PARAGRAPH_MIN_WEIGHT = 280;

function weightedVisibleTextLength(text: string): number {
  const normalized = text.trim().replace(/\s+/g, " ");
  let weight = 0;
  for (const character of normalized) {
    weight += CJK_CHAR_PATTERN.test(character) ? 2 : 1;
  }
  return weight;
}

function hasMarkdownTable(lines: readonly string[]): boolean {
  for (let index = 1; index < lines.length; index += 1) {
    const previous = lines[index - 1];
    const current = lines[index];
    if (
      previous !== undefined &&
      current !== undefined &&
      previous.includes("|") &&
      MARKDOWN_TABLE_SEPARATOR_PATTERN.test(current)
    ) {
      return true;
    }
  }
  return false;
}

function countMarkdownListItems(lines: readonly string[]): number {
  let count = 0;
  for (const line of lines) {
    if (MARKDOWN_LIST_ITEM_PATTERN.test(line)) {
      count += 1;
    }
  }
  return count;
}

function countTextParagraphs(text: string): number {
  let count = 0;
  for (const part of text.split(/\r?\n\s*\r?\n/)) {
    if (part.trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

export function isSubstantiveAssistantResponseText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (FENCED_CODE_BLOCK_PATTERN.test(trimmed)) {
    return true;
  }
  const lines = trimmed.split(/\r?\n/);
  if (hasMarkdownTable(lines)) {
    return true;
  }
  const weight = weightedVisibleTextLength(trimmed);
  if (weight >= SUBSTANTIVE_SINGLE_PARAGRAPH_MIN_WEIGHT) {
    return true;
  }
  if (
    weight >= SUBSTANTIVE_HEADING_MIN_WEIGHT &&
    MARKDOWN_HEADING_PATTERN.test(trimmed)
  ) {
    return true;
  }
  const listItemCount = countMarkdownListItems(lines);
  if (
    (listItemCount >= SUBSTANTIVE_LIST_MIN_ITEMS &&
      weight >= SUBSTANTIVE_THREE_ITEM_LIST_MIN_WEIGHT) ||
    (listItemCount >= 2 && weight >= SUBSTANTIVE_TWO_ITEM_LIST_MIN_WEIGHT)
  ) {
    return true;
  }
  return (
    weight >= SUBSTANTIVE_MULTI_PARAGRAPH_MIN_WEIGHT &&
    countTextParagraphs(trimmed) >= 2
  );
}

function isAssistantResponseMessage(
  message: EventProjectionMessage | undefined,
): message is EventProjectionAssistantTextMessage {
  return (
    message?.kind === "assistant-text" && message.isLegacyUserMessage !== true
  );
}

function isReasoningOperationMessage(
  message: EventProjectionMessage | undefined,
): boolean {
  return message?.kind === "operation" && message.opType === "reasoning";
}

function isQuestionOrFormMessage(
  message: EventProjectionMessage | undefined,
): boolean {
  return (
    message?.kind === "user-question-lifecycle" ||
    message?.kind === "plugin-form-lifecycle"
  );
}

function nextVisibleTriggerMessage(
  summaryMessages: readonly EventProjectionMessage[],
  startIndex: number,
  terminalMessage: EventProjectionMessage | undefined,
): EventProjectionMessage | undefined {
  for (let index = startIndex; index < summaryMessages.length; index += 1) {
    const candidate = summaryMessages[index];
    if (!isReasoningOperationMessage(candidate)) {
      return candidate;
    }
  }
  return terminalMessage;
}

function findVisibleResponseMessageIds(
  summaryMessages: readonly EventProjectionMessage[],
  terminalMessage: EventProjectionMessage | undefined,
): Set<string> {
  const visibleIds = new Set<string>();
  for (let index = 0; index < summaryMessages.length; index += 1) {
    const message = summaryMessages[index];
    if (!isAssistantResponseMessage(message)) {
      continue;
    }
    if (isSubstantiveAssistantResponseText(message.text)) {
      visibleIds.add(message.id);
      continue;
    }
    const nextMessage = nextVisibleTriggerMessage(
      summaryMessages,
      index + 1,
      terminalMessage,
    );
    if (
      isAssistantResponseMessage(nextMessage) ||
      isQuestionOrFormMessage(nextMessage)
    ) {
      visibleIds.add(message.id);
    }
  }
  return visibleIds;
}

function groupCompletedTurnSummaryMessages(
  turn: EventProjectionTurn,
  summaryMessages: EventProjectionMessage[],
  terminalMessage: EventProjectionMessage | undefined,
): CompletedTurnSummaryItem[] {
  const externalBoundarySeqs = (turn.externalUserBoundarySeqs ?? []).filter(
    (sequence) =>
      terminalMessage === undefined ||
      sequence < terminalMessage.sourceSeqStart,
  );
  const visibleResponseIds = findVisibleResponseMessageIds(
    summaryMessages,
    terminalMessage,
  );
  if (
    externalBoundarySeqs.length === 0 &&
    visibleResponseIds.size === 0 &&
    !summaryMessages.some(isTimelineUngroupableMessage)
  ) {
    return [
      {
        kind: "summary",
        startedAt: turn.startedAt,
        completedAt: turn.completedAt,
        segmentIndex: null,
        sourceMessages: summaryMessages,
        summaryCount: turn.summaryCount,
      },
    ];
  }

  const items: CompletedTurnSummaryItem[] = [];
  let groupedMessages: EventProjectionMessage[] = [];
  let segmentIndex = 0;
  let externalBoundaryIndex = 0;

  function appendSummaryGroup(sourceMessages: EventProjectionMessage[]): void {
    if (sourceMessages.length === 0) {
      return;
    }

    const bounds = getSummaryMessageBounds(sourceMessages);
    items.push({
      kind: "summary",
      startedAt: bounds.startedAt,
      completedAt: null,
      segmentIndex,
      sourceMessages,
      summaryCount: getProjectionSummaryCount(sourceMessages, undefined),
    });
    segmentIndex += 1;
  }

  function flushGroupedMessages(preserveLastTerminalMessage = false): void {
    if (groupedMessages.length === 0) {
      return;
    }

    const sourceMessages = groupedMessages;
    groupedMessages = [];
    const terminalMessage = preserveLastTerminalMessage
      ? findLastTerminalTimelineMessage(sourceMessages)
      : undefined;
    if (!terminalMessage) {
      appendSummaryGroup(sourceMessages);
      return;
    }

    appendSummaryGroup(
      sourceMessages.filter((message) => message.id !== terminalMessage.id),
    );
    items.push({
      kind: "ungrouped-message",
      message: terminalMessage,
    });
  }

  function flushExternalBoundariesBefore(
    message: EventProjectionMessage,
  ): void {
    while (
      externalBoundaryIndex < externalBoundarySeqs.length &&
      (externalBoundarySeqs[externalBoundaryIndex] ?? 0) <
        message.sourceSeqStart
    ) {
      flushGroupedMessages(true);
      externalBoundaryIndex += 1;
    }
  }

  for (const message of summaryMessages) {
    flushExternalBoundariesBefore(message);
    if (visibleResponseIds.has(message.id)) {
      flushGroupedMessages();
      items.push({
        kind: "ungrouped-message",
        message,
      });
      continue;
    }
    if (isTimelineUngroupableMessage(message)) {
      flushGroupedMessages(
        message.kind === "user" && message.initiator === "user",
      );
      items.push({
        kind: "ungrouped-message",
        message,
      });
      continue;
    }
    groupedMessages.push(message);
  }

  while (externalBoundaryIndex < externalBoundarySeqs.length) {
    flushGroupedMessages(true);
    externalBoundaryIndex += 1;
  }
  flushGroupedMessages();
  return applySingleSummaryTurnBounds(turn, items);
}

export function groupCompletedTurnMessages(
  turn: EventProjectionTurn,
): CompletedTurnMessageGroups {
  const messages = turn.messages ?? [];
  const { summaryMessages, terminalMessages, trailingMessages } =
    splitCompletedTurnMessages(messages, turn.terminalMessage);
  return {
    summaryItems: unwrapSingletonContextManagementGroups(
      groupCompletedTurnSummaryMessages(
        turn,
        summaryMessages,
        terminalMessages[0],
      ),
    ),
    terminalMessages,
    trailingMessages,
  };
}
