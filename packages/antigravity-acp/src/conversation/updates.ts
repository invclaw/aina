import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../types";
import { agentUpdate } from "../updates/agent";
import { LIFECYCLE_STEP_TYPES, lifecycleUpdate } from "../updates/lifecycle";
import { titleUpdate } from "../updates/title";
import { editUpdate } from "../updates/tools/edit";
import { executeUpdate } from "../updates/tools/execute";
import { fetchUpdate } from "../updates/tools/fetch";
import { otherUpdate } from "../updates/tools/other";
import { questionUpdate } from "../updates/tools/question";
import { readUpdate } from "../updates/tools/read";
import { searchUpdate } from "../updates/tools/search";
import { subagentUpdate } from "../updates/tools/subagent";
import { userPromptUpdate } from "../updates/userPrompt";

function buildByToolName(
  stepRow: StepRow,
  cwd?: string,
): SessionUpdate | SessionUpdate[] | null {
  const name = stepRow.stepPayload.toolRun?.call?.namePrimary ?? "";
  if (!name) return null;

  if (name === "view_file" || name === "list_dir")
    return readUpdate(stepRow, cwd);
  if (
    name === "grep_search" ||
    name === "search_web" ||
    name === "find_by_name"
  )
    return searchUpdate(stepRow, cwd);
  if (name === "run_command") return executeUpdate(stepRow, cwd);
  if (name === "read_url_content") return fetchUpdate(stepRow);
  if (name === "invoke_subagent") return subagentUpdate(stepRow);
  if (name === "ask_question") return questionUpdate(stepRow);
  if (
    name.includes("write") ||
    name.includes("replace") ||
    name.includes("edit") ||
    name.includes("patch")
  )
    return editUpdate(stepRow, cwd);

  return otherUpdate(stepRow);
}

export const buildUpdatefromStepPayload = (
  stepRow: StepRow,
  cwd?: string,
): SessionUpdate | SessionUpdate[] | null => {
  const { stepType } = stepRow;

  switch (stepType) {
    case 14:
      return userPromptUpdate(stepRow);

    case 15:
      return agentUpdate(stepRow);

    case 23:
      return titleUpdate(stepRow);

    case 5:
      return editUpdate(stepRow, cwd);

    case 17:
      return buildByToolName(stepRow, cwd);

    case 8:
    case 9:
      return readUpdate(stepRow, cwd);

    case 7:
    case 33:
      return searchUpdate(stepRow, cwd);

    case 21:
      return executeUpdate(stepRow, cwd);

    case 31:
      return fetchUpdate(stepRow);

    case 127:
      return subagentUpdate(stepRow);

    case 138:
      return questionUpdate(stepRow);

    case 132:
      return buildByToolName(stepRow, cwd);

    case 90:
    case 98:
    case 101:
      return lifecycleUpdate(stepRow);

    default:
      if (LIFECYCLE_STEP_TYPES.has(stepType)) return null;
      return buildByToolName(stepRow, cwd);
  }
};
