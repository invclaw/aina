import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../../types";
import {
  asNum,
  asStr,
  fsPath,
  parseRawInput,
  pick,
  textBlock,
  toDisplayPath,
  toolCallUpdate,
} from "../utils";

function isPlanFile(targetFile: string): boolean {
  if (
    targetFile?.includes(".gemini") &&
    targetFile.includes("antigravity-cli") &&
    targetFile.includes("brain") &&
    targetFile.endsWith("md")
  ) {
    return true;
  }
  return false;
}
export function editUpdate(
  stepRow: StepRow,
  cwd?: string,
): SessionUpdate | SessionUpdate[] {
  const rawInput = parseRawInput(stepRow);
  const displayCwd = fsPath(cwd) ?? undefined;

  const targetFile = fsPath(asStr(pick(rawInput, "TargetFile", "targetFile")));
  const shown = targetFile ? toDisplayPath(targetFile, displayCwd) : "";
  const title = isPlanFile(targetFile || "")
    ? (shown.split(/[\\/]/).pop() ?? "Implementation Plan")
    : shown
      ? `Edit ${shown}`
      : "Edit";

  const content: Record<string, unknown>[] = [];
  const locations: Record<string, unknown>[] = [];

  const fullContent = asStr(pick(rawInput, "CodeContent", "codeContent"));
  if (fullContent !== null) {
    if (isPlanFile(targetFile || "")) {
      content.push(textBlock(fullContent));
    } else if (targetFile) {
      content.push({
        type: "diff",
        path: targetFile,
        oldText: null,
        newText: fullContent,
      });
    }
    if (targetFile) locations.push({ path: targetFile });
  } else {
    const chunksRaw = pick(rawInput, "ReplacementChunks", "replacementChunks");
    const chunks = Array.isArray(chunksRaw) ? chunksRaw : [rawInput];

    for (const chunk of chunks) {
      if (isPlanFile(targetFile || "")) continue;

      const oldText = asStr(pick(chunk, "TargetContent", "targetContent"));
      const newText = asStr(
        pick(chunk, "ReplacementContent", "replacementContent"),
      );
      if (newText === null) continue;

      if (targetFile) {
        content.push({
          type: "diff",
          path: targetFile,
          oldText,
          newText,
        });

        const line = asNum(pick(chunk, "StartLine", "startLine"));
        const loc: Record<string, unknown> = { path: targetFile };
        if (line !== null) loc.line = line;
        locations.push(loc);
      }
    }
  }

  if (isPlanFile(targetFile || "") && content.length === 0) return [];

  return toolCallUpdate({
    stepRow,
    title,
    kind: "edit",
    content,
    locations,
  });
}
