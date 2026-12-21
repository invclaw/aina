import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asNum,
  asStr,
  codeBlock,
  fsPath,
  parseRawInput,
  pick,
  toDisplayPath,
  toolCallUpdate,
} from "../utils";

export function readUpdate(stepRow: StepRow, cwd?: string): SessionUpdate {
  const { stepPayload, stepType } = stepRow;
  const toolRun = stepPayload.toolRun;

  const rawInput = parseRawInput(stepRow);
  const displayCwd = fsPath(cwd) ?? undefined;
  const name = toolRun?.call?.namePrimary ?? "";
  const view = stepPayload.viewFile;
  const list = stepPayload.listDirectory;

  let title = "Read";
  const content: Record<string, unknown>[] = [];
  const locations: Record<string, unknown>[] = [];

  if (list || name === "list_dir" || stepType === 9) {
    const dir =
      fsPath(asStr(list?.dirUri)) ??
      fsPath(asStr(pick(rawInput, "DirectoryPath", "directoryPath")));
    const shown = dir ? toDisplayPath(dir, displayCwd) : "";
    title = shown ? `Read ${shown}` : "Read directory";

    if (dir) locations.push({ path: dir });

    const entries = (list?.entries ?? []).filter(
      (e) => e.name.trim().length > 0,
    );
    if (entries.length > 0) {
      const body = entries
        .map((e) => `${e.name}${e.isDirectory !== 0 ? "/" : ""}`)
        .join("\n");
      content.push(codeBlock(body));
    } else if (stepRow.toolOutput && stepRow.toolOutput.trim().length > 0) {
      content.push(codeBlock(stepRow.toolOutput.trim()));
    }
  } else {
    const filePath =
      fsPath(
        asStr(pick(rawInput, "AbsolutePath", "absolutePath", "FilePath")),
      ) ?? fsPath(asStr(view?.fileUri));
    const shown = filePath ? toDisplayPath(filePath, displayCwd) : "";

    const startLine =
      asNum(pick(rawInput, "StartLine", "startLine")) ??
      asNum(view?.startLine) ??
      1;
    const endLine =
      asNum(pick(rawInput, "EndLine", "endLine")) ?? asNum(view?.endLine);

    title = shown ? `Read ${shown}` : "Read file";
    if (shown) {
      title +=
        endLine !== null
          ? `:${startLine === 0 ? 1 : startLine}-${endLine}`
          : "";
    }

    if (filePath) locations.push({ path: filePath, line: startLine });

    const body = asStr(view?.content) ?? stepRow.toolOutput;
    if (body && body.length > 0) {
      content.push(codeBlock(body));
    }
  }

  return toolCallUpdate({ stepRow, title, kind: "read", content, locations });
}
