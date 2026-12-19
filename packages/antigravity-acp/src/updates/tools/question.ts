import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asStr,
  parseRawInput,
  pick,
  textBlock,
  toolCallUpdate,
} from "../utils";

export function questionUpdate(stepRow: StepRow): SessionUpdate {
  const { stepPayload } = stepRow;
  const toolRun = stepPayload.toolRun;

  const rawInput = parseRawInput(stepRow);
  const questionsRaw = pick(rawInput, "questions", "Questions");
  const questions = Array.isArray(questionsRaw) ? questionsRaw : [];

  const firstQuestion = asStr(
    pick(questions[0], "question", "Question"),
  )?.trim();
  const title =
    firstQuestion ||
    asStr(toolRun?.titlePrimary)?.trim() ||
    asStr(toolRun?.titleSecondary)?.trim() ||
    "Ask question";

  const content: Record<string, unknown>[] = [];
  for (const q of questions) {
    const question = asStr(pick(q, "question", "Question"))?.trim();
    if (!question) continue;
    const optionsRaw = pick(q, "options", "Options");
    const options = Array.isArray(optionsRaw) ? optionsRaw : [];
    const lines = [question];
    for (const opt of options) {
      const label = asStr(opt) ?? asStr(pick(opt, "label", "Label"));
      if (label) lines.push(`  - ${label}`);
    }
    content.push(textBlock(lines.join("\n")));
  }

  return toolCallUpdate({ stepRow, title, kind: "other", content });
}
