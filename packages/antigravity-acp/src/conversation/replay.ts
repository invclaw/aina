import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { MAX_REPLAY_CACHE } from "../constants";
import { Lru } from "../utils/lru";
import { ConversationDb, type DbStat, statConversation } from "./database";
import { Translator } from "./translator";

export interface ReplayOptions {
  skipNarration: boolean;
  cwd?: string;
}

export interface ReplayResult {
  updates: SessionUpdate[];
  maxIdx: number;
}

interface CacheEntry extends ReplayResult {
  stat: DbStat;
  skipNarration: boolean;
  cwd: string | undefined;
}

function buildReplay(
  dir: string,
  id: string,
  opts: ReplayOptions,
): ReplayResult | null {
  const conn = ConversationDb.open(dir, id);
  if (!conn) return null;
  try {
    const translator = new Translator({ mode: "replay", ...opts });
    const updates = translator.translate(conn.readAfter(-1));
    return { updates, maxIdx: translator.lastStepIdx };
  } finally {
    conn.close();
  }
}

export class ReplayCache {
  private readonly cache = new Lru<string, CacheEntry>(MAX_REPLAY_CACHE);

  get(dir: string, id: string, opts: ReplayOptions): ReplayResult | null {
    const stat = statConversation(dir, id);
    if (!stat) return null;

    const entry = this.cache.get(id);
    const sameOptions =
      entry?.skipNarration === opts.skipNarration && entry?.cwd === opts.cwd;

    if (entry && sameOptions) {
      if (
        entry.stat.mtimeMs === stat.mtimeMs &&
        entry.stat.size === stat.size
      ) {
        return { updates: entry.updates, maxIdx: entry.maxIdx };
      }
      if (stat.size >= entry.stat.size) {
        const appended = this.appendTail(dir, id, opts, entry, stat);
        if (appended) return appended;
      }
    }

    const built = buildReplay(dir, id, opts);
    if (!built) return null;
    this.store(id, built, stat, opts);
    return built;
  }

  private appendTail(
    dir: string,
    id: string,
    opts: ReplayOptions,
    entry: CacheEntry,
    stat: DbStat,
  ): ReplayResult | null {
    const conn = ConversationDb.open(dir, id);
    if (!conn) return null;
    try {
      const newRows = conn.readAfter(entry.maxIdx);
      if (newRows.length === 0) {
        const refreshed: ReplayResult = {
          updates: entry.updates,
          maxIdx: entry.maxIdx,
        };
        this.store(id, refreshed, stat, opts);
        return refreshed;
      }
      const translator = new Translator({ mode: "replay", ...opts });
      const tail = translator.translate(newRows);
      const result: ReplayResult = {
        updates: entry.updates.concat(tail),
        maxIdx: Math.max(entry.maxIdx, translator.lastStepIdx),
      };
      this.store(id, result, stat, opts);
      return result;
    } finally {
      conn.close();
    }
  }

  private store(
    id: string,
    result: ReplayResult,
    stat: DbStat,
    opts: ReplayOptions,
  ): void {
    this.cache.set(id, {
      ...result,
      stat,
      skipNarration: opts.skipNarration,
      cwd: opts.cwd,
    });
  }
}
