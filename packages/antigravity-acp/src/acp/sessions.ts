import { MAX_SESSIONS } from "../constants";
import type { SessionStore } from "../store/sessionStore";
import { newSession, type Session } from "../types/session";

export class SessionManager {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly store: SessionStore) {}

  create(
    cwd: string,
    additionalDirs: string[] = [],
  ): { sessionId: string; session: Session } {
    const sessionId = crypto.randomUUID();
    this.evictIfNeeded();
    const session = newSession(cwd, additionalDirs);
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
