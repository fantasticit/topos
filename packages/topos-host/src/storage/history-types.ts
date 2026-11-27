import type { HistoryFileSnapshot } from '@topos/core/deploy';
export interface HistoryFilters {
  readonly days: 7 | 30 | 90;
  readonly includeUnarchived: boolean;
}
export interface HistoryCandidate {
  readonly id: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly sessionId: string;
  readonly title: string;
  readonly lastActivity: number;
  readonly bytes: number;
  readonly archived: boolean;
  readonly snapshot: HistoryFileSnapshot;
}
export interface HistoryScan {
  readonly id: string;
  readonly filters: HistoryFilters;
  phase: 'scanning' | 'ready' | 'partial' | 'failed' | 'cancelled';
  readonly createdAt: number;
  examined: number;
  readonly candidates: HistoryCandidate[];
  readonly issues: string[];
}
export interface CleanupPlan {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly requestId: string;
  readonly requestDigest: string;
  readonly userId: string;
  readonly createdAt: number;
  readonly filters: HistoryFilters;
  readonly candidates: readonly HistoryCandidate[];
  readonly backupDirectory?: string;
  verifiedBackupDirectory?: string;
  phase:
    'queued' | 'cancelled' | 'claimed' | 'completed' | 'partial' | 'failed' | 'recovery-required';
  reclaimedBytes?: number;
  finishedAt?: number;
  message?: string;
  outcomes?: readonly {
    readonly title: string;
    readonly workspaceName: string;
    readonly status: 'deleted' | 'retained';
  }[];
}
