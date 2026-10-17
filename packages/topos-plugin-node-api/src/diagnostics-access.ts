import type { ChildSessionLog } from '@topos/core/observability';

export interface PluginDiagnosticsSessionIndex {
  readonly homeOf: ReadonlyMap<string, string>;
  readonly siblingsOf: ReadonlyMap<string, readonly string[]>;
  readonly derivedIds: ReadonlySet<string>;
  readonly unreadableWorkspaces: readonly string[];
}

export interface PluginDiagnosticsAccess {
  indexSessions(): Promise<PluginDiagnosticsSessionIndex>;
  collectSessions(
    refs: readonly {
      readonly sessionId: string;
      readonly workspaceId: string;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly viaRunRecord?: boolean;
    }[],
    index: PluginDiagnosticsSessionIndex,
  ): Promise<
    readonly {
      readonly sessionId: string;
      readonly workspaceId: string;
      readonly metadata?: Readonly<Record<string, unknown>>;
      readonly records: readonly unknown[];
      readonly children: readonly ChildSessionLog[];
      readonly note?: string;
    }[]
  >;
  listEntries(): Promise<
    readonly {
      readonly workspaceId: string;
      readonly unreadable: boolean;
      readonly entries: readonly {
        readonly sessionId: string;
        readonly createdAt?: number;
        readonly derived: boolean;
      }[];
    }[]
  >;
  firstText(workspaceId: string, sessionId: string): Promise<string | undefined>;
  doctor(): Promise<unknown>;
  heartbeat(at: number): Promise<unknown>;
}
