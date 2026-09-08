import type { ChildSessionLog } from '@topos/core/observability';
import type { AutomationOwner } from '../host-context.js';
export interface SessionRef {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly viaRunRecord?: boolean;
}
export interface ExportedSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly automationTaskId?: string;
  readonly records: readonly unknown[];
  readonly children: readonly ChildSessionLog[];
  readonly note?: string;
}
export interface SessionIndex {
  readonly homeOf: ReadonlyMap<string, string>;
  readonly siblingsOf: ReadonlyMap<string, readonly string[]>;
  readonly derivedIds: ReadonlySet<string>;
  readonly unreadableWorkspaces: readonly string[];
}
export interface DiagnosticsContext extends AutomationOwner {
  readonly pid: number;
  readonly platform: {
    readonly diagnostics: {
      indexSessions(): Promise<SessionIndex>;
      collectSessions(
        refs: readonly SessionRef[],
        index: SessionIndex,
      ): Promise<readonly ExportedSession[]>;
      listEntries(): Promise<
        readonly {
          workspaceId: string;
          unreadable: boolean;
          entries: readonly { sessionId: string; createdAt?: number; derived: boolean }[];
        }[]
      >;
      firstText(workspaceId: string, sessionId: string): Promise<string | undefined>;
      doctor(): Promise<unknown>;
      heartbeat(at: number): Promise<unknown>;
    };
  };
}
