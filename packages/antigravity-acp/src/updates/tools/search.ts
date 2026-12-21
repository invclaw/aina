import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { SearchHit } from "../../gen/steps";
import type { StepRow } from "../../types";
import {
  asStr,
  codeBlock,
  fsPath,
  parseRawInput,
  pick,
  toDisplayPath,
  toolCallUpdate,
} from "../utils";

function renderHits(hits: SearchHit[] | undefined): string {
  if (!hits || hits.length === 0) return "";
  return hits
    .map((h) =>
      [h.field1, h.field2, h.field3, h.field4, h.field5]
        .filter((v) => v && v.trim().length > 0)
        .join(" | "),
    )
    .filter((l) => l.length > 0)
    .join("\n");
}

export function searchUpdate(stepRow: StepRow, cwd?: string): SessionUpdate {
  const { stepPayload, stepType } = stepRow;
  const toolRun = stepPayload.toolRun;
  const name = toolRun?.call?.namePrimary ?? "";

  const rawInput = parseRawInput(stepRow);
  const displayCwd = fsPath(cwd) ?? undefined;
  const grep = stepPayload.grepSearch;

  let title = "Search";
  const content: Record<string, unknown>[] = [];
  const locations: Record<string, unknown>[] = [];

  if (
    grep ||
    name === "grep_search" ||
    name === "find_by_name" ||
    stepType === 7
  ) {
    const query =
      asStr(grep?.query) ??
      asStr(pick(rawInput, "Query", "query", "Pattern", "pattern")) ??
      "";
    const searchPath =
      fsPath(
        asStr(
          pick(
            rawInput,
            "SearchPath",
            "searchPath",
            "SearchDirectory",
            "searchDirectory",
          ),
        ),
      ) ?? fsPath(asStr(grep?.cwdUri));
    const shown = searchPath ? toDisplayPath(searchPath, displayCwd) : "";
    title = shown ? `Search '${query}' ${shown}` : `Search '${query}'`;

    if (searchPath) locations.push({ path: searchPath });

    const body =
      asStr(grep?.textOutput)?.trim() ||
      renderHits(grep?.hits) ||
      asStr(grep?.shellCommand)?.trim() ||
      stepRow.toolOutput?.trim();
    if (body) {
      content.push(codeBlock(body));
    }
  } else {
    const query = asStr(pick(rawInput, "query", "Query"))?.trim() ?? "";
    title = query ? `Web search ${query}` : "Web search";
    if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
      content.push(codeBlock(stepRow.toolOutput.trim()));
    }
  }

  return toolCallUpdate({ stepRow, title, kind: "search", content, locations });
}
