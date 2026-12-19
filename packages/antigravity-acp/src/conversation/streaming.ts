import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { StepRow } from "../types";
import type { ErrorDetails } from "./columns";
import { ConversationDb, ERROR_MESSAGE_STEP_TYPE } from "./database";
import { newConversationId } from "./scan";
import { Translator } from "./translator";

export interface StreamOptions {
  dir: string;
  conversationId: string | null;
  baseStepIdx: number;
  skipNarration: boolean;
  cwd?: string;
  snapshot: Set<string> | null;
}

export class StreamPoller {
  private readonly translator: Translator;
  private db: ConversationDb | null = null;
  private boundId: string | null;
  private _quotaError: ErrorDetails | null = null;
  private _lastRows: StepRow[] = [];

  constructor(private readonly opts: StreamOptions) {
    this.boundId = opts.conversationId;
    this.translator = new Translator({
      mode: "stream",
      skipNarration: opts.skipNarration,
      cwd: opts.cwd,
    });
  }

  get conversationId(): string | null {
    return this.boundId;
  }

  get lastStepIdx(): number {
    return Math.max(this.translator.lastStepIdx, this.opts.baseStepIdx);
  }

  get quotaError(): ErrorDetails | null {
    return this._quotaError;
  }

  get hadUpdates(): boolean {
    return this.translator.hadUpdates;
  }

  get lastRows(): StepRow[] {
    return this._lastRows;
  }

  bindConversationId(conversationId: string): boolean {
    if (this.boundId === null) {
      this.boundId = conversationId;
      return true;
    }
    return this.boundId === conversationId;
  }

  nextStepIndex(): number {
    if (this.boundId === null) throw new Error("No active conversation");
    this.db ??= ConversationDb.open(this.opts.dir, this.boundId);
    if (!this.db) throw new Error("Could not read active conversation");
    return this.db.nextStepIndex();
  }

  poll(): SessionUpdate[] {
    if (this.boundId === null && this.opts.snapshot !== null) {
      this.boundId = newConversationId(this.opts.dir, this.opts.snapshot);
    }
    if (this.boundId === null) return [];

    if (this.db === null) {
      this.db = ConversationDb.open(this.opts.dir, this.boundId);
      if (this.db === null) return [];
    }

    const rows = this.db.readAfter(this.opts.baseStepIdx);
    this._lastRows = rows;
    for (const { stepType, error } of rows) {
      if (
        error &&
        stepType === ERROR_MESSAGE_STEP_TYPE &&
        (error.message || error.detail).includes("RESOURCE_EXHAUSTED")
      )
        this._quotaError = error;
    }
    return this.translator.translate(rows);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}
