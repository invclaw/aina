import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { filterNarration, isNarration } from "../narration";
import type { StepRow } from "../types";
import { toolCallId } from "../updates/utils";
import { buildUpdatefromStepPayload } from "./updates";

export type TranslateMode = "stream" | "replay";

export interface TranslatorOptions {
  mode: TranslateMode;
  skipNarration: boolean;
  cwd?: string;
}

function agentChunk(text: string): SessionUpdate {
  return {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text },
  };
}

export class Translator {
  private readonly agentTextLengths = new Map<number, number>();
  private readonly emittedSteps = new Set<number>();
  private readonly openToolSteps = new Map<number, string>();
  private readonly pendingAgentParts: string[] = [];

  private _lastTitle: string | null = null;
  private _lastStepIdx = -1;
  private _hadUpdates = false;

  constructor(private readonly opts: TranslatorOptions) {}

  get lastStepIdx(): number {
    return this._lastStepIdx;
  }

  get hadUpdates(): boolean {
    return this._hadUpdates;
  }

  translate(rows: StepRow[]): SessionUpdate[] {
    const out: SessionUpdate[] = [];
    for (const row of rows) this.translateRow(row, out);
    if (this.opts.mode === "replay") this.flushAgentBuffer(out);
    if (out.length > 0) this._hadUpdates = true;
    return out;
  }

  private translateRow(row: StepRow, out: SessionUpdate[]): void {
    this._lastStepIdx = Math.max(this._lastStepIdx, row.idx);

    switch (row.stepType) {
      case 15:
        this.handleAgentText(row, out);
        return;

      case 23:
        this.handleTitle(row, out);
        return;

      case 14:
        if (this.opts.mode === "stream") return;
        this.flushAgentBuffer(out);
        this.pushDispatched(row, out);
        return;

      default: {
        if (this.opts.mode === "replay") {
          this.flushAgentBuffer(out);
        } else if (this.emittedSteps.has(row.idx)) {
          this.emitToolStepTerminal(row, out);
          return;
        }
        this.emittedSteps.add(row.idx);
        for (const update of this.dispatchStep(row)) {
          out.push(update);
          this.trackOpenToolStep(row.idx, update);
        }
      }
    }
  }

  private trackOpenToolStep(idx: number, update: SessionUpdate): void {
    if (this.opts.mode !== "stream") return;
    if (update.sessionUpdate !== "tool_call") return;
    if (update.status === "completed" || update.status === "failed") return;
    this.openToolSteps.set(idx, update.toolCallId);
  }

  private emitToolStepTerminal(row: StepRow, out: SessionUpdate[]): void {
    if (!this.openToolSteps.has(row.idx)) return;
    for (const update of this.dispatchStep(row)) {
      if (update.sessionUpdate !== "tool_call") continue;
      if (update.status !== "completed" && update.status !== "failed") continue;
      out.push({ ...update, sessionUpdate: "tool_call_update" });
      this.openToolSteps.delete(row.idx);
    }
  }

  private dispatchStep(row: StepRow): SessionUpdate[] {
    const update = buildUpdatefromStepPayload(row, this.opts.cwd);
    if (Array.isArray(update)) return update;
    return update ? [update] : [];
  }

  private pushDispatched(row: StepRow, out: SessionUpdate[]): void {
    const update = buildUpdatefromStepPayload(row, this.opts.cwd);
    if (Array.isArray(update)) {
      out.push(...update);
    } else if (update) {
      out.push(update);
    }
  }

  private handleTitle(row: StepRow, out: SessionUpdate[]): void {
    const title = row.stepPayload.titleUpdate?.title ?? null;
    const blocks = title?.split("\n\n");
    const currentTitle = blocks?.shift() || null;
    if (currentTitle !== this._lastTitle) {
      this._lastTitle = currentTitle;
      out.push({ sessionUpdate: "session_info_update", title: currentTitle });
    }

    if (!blocks || blocks?.filter((b) => b.trim().length > 0).length === 0)
      return;

    out.push({
      sessionUpdate: "tool_call",
      toolCallId: toolCallId(row),
      title: "Think",
      kind: "think",
      status: "completed",
      content: [
        {
          type: "content",
          content: {
            type: "text",
            text: blocks?.join("\n\n") || (currentTitle ?? ""),
          },
        },
      ],
    });
    return;
  }

  private handleAgentText(row: StepRow, out: SessionUpdate[]): void {
    const text = row.stepPayload.agentText?.text ?? "";

    if (this.opts.mode === "replay") {
      if (text.length > 0) this.pendingAgentParts.push(text);
      return;
    }

    const emitted = this.agentTextLengths.get(row.idx) ?? 0;
    if (text.length <= emitted) return;
    this.agentTextLengths.set(row.idx, text.length);
    if (this.opts.skipNarration && isNarration(text)) return;
    const delta = text.slice(emitted);
    if (delta.length > 0) out.push(agentChunk(delta));
  }

  private flushAgentBuffer(out: SessionUpdate[]): void {
    if (this.pendingAgentParts.length === 0) return;
    const text = this.opts.skipNarration
      ? filterNarration(this.pendingAgentParts)
      : this.pendingAgentParts.join("\n");
    this.pendingAgentParts.length = 0;
    if (text && text.length > 0) out.push(agentChunk(text));
  }
}
