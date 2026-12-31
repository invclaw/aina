import {
  resolveTimelineText,
  type TimelineTextKey,
  type TimelineTextTranslate,
} from "./timeline-text.js";

export const EXACT_SYSTEM_TITLE_KEYS: Readonly<
  Record<string, TimelineTextKey>
> = {
  "Compacting context": "system.compaction.pending",
  "Configuration warning": "system.warning.config",
  "Context clear interrupted": "system.contextClear.interrupted",
  "Context cleared": "system.contextClear.completed",
  "Context compacted": "system.compaction.completed",
  "Context compaction failed": "system.compaction.failed",
  "Context compaction interrupted": "system.compaction.interrupted",
  "Context compaction skipped": "system.compaction.skipped",
  "Context window exceeded": "system.error.contextWindowExceeded",
  "Deprecation notice": "system.warning.deprecation",
  "Folders missing on this machine": "system.operation.foldersMissing",
  "Maximum turns reached": "system.error.maxTurns",
  "Operation interrupted": "system.operation.interrupted",
  "Operation update": "system.operation.update",
  "Ownership change completed": "system.ownership.completed",
  "Ownership change failed": "system.ownership.failed",
  "Provider authorization failed": "system.error.unauthorized",
  "Provider billing issue": "system.error.billing",
  "Provider budget exceeded": "system.error.budgetExceeded",
  "Provider connection failed": "system.error.connectionFailed",
  "Provider environment resolved": "system.operation.providerEnvResolved",
  "Provider error": "system.error.provider",
  "Provider failed after too many attempts": "system.error.tooManyAttempts",
  "Provider internal error": "system.error.internal",
  "Provider output token limit reached": "system.error.maxOutputTokens",
  "Provider overloaded": "system.error.overloaded",
  "Provider policy blocked request": "system.error.policy",
  "Provider rate limit reached": "system.error.rateLimit",
  "Provider rejected request": "system.error.badRequest",
  "Provider sandbox error": "system.error.sandbox",
  "Provider stream disconnected": "system.error.streamDisconnected",
  "Provider turn stopped responding": "system.operation.turnUnresponsive",
  "Stopped — connection to host was lost": "system.interrupted.hostLost",
  "Stopped — host daemon restarted": "system.interrupted.daemonRestarted",
  "Stopped — provider turn stopped responding":
    "system.interrupted.turnUnresponsive",
  "Stopped because the aina server restarted":
    "system.interrupted.serverRestarted",
  "Stopped because the machine was removed":
    "system.interrupted.machineRemoved",
  "Stopped manually": "system.interrupted.manual",
  "Structured output retries exhausted": "system.error.structuredOutputRetries",
  "System error": "system.error.system",
  "Thread rollback failed": "system.error.threadRollbackFailed",
  "Turn is not steerable": "system.error.activeTurnNotSteerable",
  Warning: "system.warning.generic",
};

export interface SystemTitleTemplateRule {
  pattern: RegExp;
  key: TimelineTextKey;
  params: readonly string[];
}

export const SYSTEM_TITLE_TEMPLATE_RULES: readonly SystemTitleTemplateRule[] = [
  {
    pattern: /^Model fallback: (.+?) → (.+)$/u,
    key: "system.warning.modelFallback",
    params: ["from", "to"],
  },
  {
    pattern: /^Unhandled (.+) event$/u,
    key: "system.operation.unhandledProviderEvent",
    params: ["provider"],
  },
  {
    pattern: /^Ownership change (.+)$/u,
    key: "system.ownership.status",
    params: ["status"],
  },
  {
    pattern: /^Reconnecting\.\.\.\s+(\d+)\/(\d+)$/u,
    key: "system.reconnect.progress",
    params: ["attempt", "total"],
  },
];

export function translateTimelineSystemTitle(
  rawTitle: string,
  translate?: TimelineTextTranslate,
): string {
  const text = resolveTimelineText(translate);
  const exactKey = EXACT_SYSTEM_TITLE_KEYS[rawTitle];
  if (exactKey) {
    return text(exactKey);
  }
  for (const rule of SYSTEM_TITLE_TEMPLATE_RULES) {
    const match = rule.pattern.exec(rawTitle);
    if (match) {
      const values: Record<string, string> = {};
      rule.params.forEach((param, index) => {
        values[param] = match[index + 1] ?? "";
      });
      return text(rule.key, values);
    }
  }
  return rawTitle;
}
