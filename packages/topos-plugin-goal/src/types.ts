export type GoalStatus =
  'active' | 'paused' | 'completed' | 'blocked' | 'limit-reached' | 'cleared';
export type GoalVerdict = 'continue' | 'complete' | 'blocked';
export interface GoalState {
  schemaVersion: 1;
  ref: { workspaceId: string; sessionId: string };
  revision: number;
  generation: number;
  objective: string;
  status: GoalStatus;
  maxTurns: number | null;
  maxTokens: number | null;
  turns: number;
  tokens: number | null;
  lastInputId?: string;
  countedInputId?: string;
  verdict?: GoalVerdict;
  sandboxMode: 'read-only' | 'workspace-write';
  modelProfileId?: string;
  reason?: string;
}
export interface GoalStore {
  runExclusive?<T>(operation: () => Promise<T>): Promise<T>;
  read(): Promise<GoalState | null>;
  write(state: GoalState): Promise<void>;
}
export interface SetGoalInput {
  objective: string;
  maxTurns: number | null;
  maxTokens: number | null;
  expectedRevision: number;
  sandboxMode?: 'read-only' | 'workspace-write';
  modelProfileId?: string;
}
