import { verifyHistory } from "../conversation/database";
import { MAX_SESSIONS } from "../constants";
import type { SessionStore } from "../store/sessionStore";
import { newSession, type Session } from "../types/session";

export class SessionManager {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly store: SessionStore) {}

  create(
    cwd: string,
    additionalDirs: string[] = [],
    preferredSessionId?: string,
  ): { sessionId: string; session: Session } {
    const sessionId = preferredSessionId || crypto.randomUUID();
    this.evictIfNeeded();
    const session = newSession(cwd, additionalDirs);
    if (preferredSessionId) {
      session.conversationId = preferredSessionId;
    }
    this.sessions.set(sessionId, session);
    return { sessionId, session };
  }

  peek(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  async ensure(sessionId: string): Promise<Session | null> {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;

    const stored = await this.store.restore(sessionId);
    if (!stored) return null;

    this.evictIfNeeded();
    const session: Session = { ...stored };
    this.sessions.set(sessionId, session);
    return session;
  }

  async restoreHistory(
    sessionId: string,
    dir: string,
    cwd: string,
  ): Promise<Session> {
    if (sessionId.startsWith("native:")) {
      const id = sessionId.slice("native:".length);
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
        throw new Error("Invalid native AGY history identity");
      const lastStepIdx = verifyHistory(dir, id);
      const session = await this.store.importNative(sessionId, {
        ...newSession(cwd),
        conversationId: id,
        lastStepIdx,
      });
      this.adopt(sessionId, session);
      return session;
    }
    const session = await this.ensure(sessionId);
    if (!session?.conversationId)
      throw new Error("Missing AGY session history mapping");
    verifyHistory(dir, session.conversationId);
    return session;
  }

  adopt(sessionId: string, session: Session): void {
    this.evictIfNeeded();
    this.sessions.set(sessionId, session);
  }

  evict(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  list(): Promise<Array<{ sessionId: string; session: Session }>> {
    return this.store.list();
  }

  async delete(sessionId: string): Promise<boolean> {
    const inMemory = this.sessions.has(sessionId);
    this.sessions.delete(sessionId);
    const inStore = await this.store.delete(sessionId);
    return inMemory || inStore;
  }

  persist(sessionId: string, session: Session): Promise<void> {
    return this.store.persist(sessionId, session);
  }

  private evictIfNeeded(): void {
    while (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }
}
