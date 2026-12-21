export interface Session {
  conversationId: string | null;
  lastStepIdx: number;
  modelId: string | null;
  thoughtLevel?: string | null;
  permissionMode: string | null;
  sandbox?: boolean;
  cwd: string;
  additionalDirs: string[];
  title: string | null;
  updatedAt: string;
}

export type StoredSession = Session;

export function newSession(
  cwd: string,
  additionalDirs: string[] = [],
): Session {
  return {
    conversationId: null,
    lastStepIdx: -1,
    modelId: null,
    thoughtLevel: null,
    permissionMode: null,
    sandbox: false,
    cwd,
    additionalDirs,
    title: null,
    updatedAt: new Date().toISOString(),
  };
}
