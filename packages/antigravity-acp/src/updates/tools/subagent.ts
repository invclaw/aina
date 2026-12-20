import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asStr,
  codeBlock,
  parseRawInput,
  pick,
  toolCallUpdate,
} from "../utils";

export function subagentUpdate(stepRow: StepRow): SessionUpdate {
  const { stepPayload } = stepRow;
  const toolRun = stepPayload.toolRun;

  const rawInput = parseRawInput(stepRow);
  const subagentsRaw = pick(rawInput, "Subagents", "subagents");
  const subagents = Array.isArray(subagentsRaw) ? subagentsRaw : [];

  const title =
    subagents.length > 0
      ? `Delegate to ${subagents.length} subagent${subagents.length > 1 ? "s" : ""}`
      : asStr(toolRun?.titleSecondary)?.trim() ||
        asStr(toolRun?.titlePrimary)?.trim() ||
        "Invoke subagent";

  const content: Record<string, unknown>[] = [];
  for (const sub of subagents) {
    const prompt = asStr(pick(sub, "Prompt", "prompt"))?.trim();
    if (prompt) content.push(codeBlock(prompt));
  }

  return toolCallUpdate({ stepRow, title, kind: "other", content });
}
