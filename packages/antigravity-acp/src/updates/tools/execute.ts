import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asStr,
  codeBlock,
  fsPath,
  parseRawInput,
  pick,
  toolCallUpdate,
} from "../utils";

export function executeUpdate(stepRow: StepRow, _cwd?: string): SessionUpdate {
  const { stepPayload } = stepRow;
  const toolRun = stepPayload.toolRun;

  const rawInput = parseRawInput(stepRow);

  const cmd = asStr(pick(rawInput, "CommandLine", "commandLine", "command"));
  const firstLine = (cmd?.split("\n")[0] ?? "").trim();

  const title =
    firstLine ||
    asStr(toolRun?.titlePrimary)?.trim() ||
    asStr(toolRun?.titleSecondary)?.trim() ||
    "Command Execution";

  const content: Record<string, unknown>[] = [];
  const output = stepRow.toolOutput;
  if (output && output.trim().length > 0) {
    content.push(codeBlock(output.trim()));
  } else if (cmd && cmd.trim().length > 0) {
    content.push(codeBlock(cmd));
  }

  const locations: Record<string, unknown>[] = [];
  const commandCwd = fsPath(asStr(pick(rawInput, "Cwd", "cwd")));
  if (commandCwd) {
    locations.push({ path: commandCwd });
  }

  return toolCallUpdate({
    stepRow,
    title,
    kind: "execute",
    content,
    locations,
    rawOutput: output != null ? { output } : undefined,
  });
}
