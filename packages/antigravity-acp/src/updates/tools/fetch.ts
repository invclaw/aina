import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asStr,
  codeBlock,
  parseRawInput,
  pick,
  textBlock,
  toolCallUpdate,
} from "../utils";

export function fetchUpdate(stepRow: StepRow): SessionUpdate {
  const { stepPayload } = stepRow;
  const toolRun = stepPayload.toolRun;

  const rawInput = parseRawInput(stepRow);
  const url = asStr(pick(rawInput, "Url", "url"))?.trim();

  const title =
    (url ? `Fetch ${url}` : null) ||
    asStr(toolRun?.titlePrimary)?.trim() ||
    asStr(toolRun?.titleSecondary)?.trim() ||
    "Fetch URL";

  const content: Record<string, unknown>[] = [];
  if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
    content.push(codeBlock(stepRow.toolOutput.trim()));
  } else if (url) {
    content.push(textBlock(url));
  }

  return toolCallUpdate({ stepRow, title, kind: "fetch", content });
}
