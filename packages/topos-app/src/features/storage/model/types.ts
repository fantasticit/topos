export type DirectoryKind = 'dialogue' | 'projects' | 'exports';
export type StorageDirectories = Record<
  DirectoryKind,
  {
    path?: string;
    source: 'custom' | 'default' | 'workspace' | 'selection';
  }
>;
export interface StoragePreferences {
  schemaVersion: 1;
  revision: number;
  directories: Partial<Record<DirectoryKind, string>>;
  archive: { enabled: boolean; days: 7 | 30 | 90 };
  historyWarning: { thresholdBytes?: number; muted: boolean };
  backupDirectory?: string;
}
export interface StorageUsage {
  checkedAt: number;
  complete: boolean;
  issues: readonly string[];
  parts: { history: number; backups: number; other: number } | null;
}
export interface HistoryCandidate {
  id: string;
  workspaceId: string;
  workspaceName: string;
  sessionId: string;
  title: string;
  lastActivity: number;
  bytes: number;
  archived: boolean;
}
export interface HistoryScan {
  id: string;
  phase: 'scanning' | 'ready' | 'partial' | 'failed' | 'cancelled';
  examined: number;
  candidates: readonly HistoryCandidate[];
  issues: readonly string[];
}
export interface CleanupPlan {
  id: string;
  phase:
    'queued' | 'claimed' | 'cancelled' | 'completed' | 'partial' | 'failed' | 'recovery-required';
  createdAt: number;
  finishedAt?: number;
  count: number;
  reclaimedBytes?: number;
  backupDirectory?: string;
  message?: string;
  outcomes?: readonly { title: string; workspaceName: string; status: 'deleted' | 'retained' }[];
}
export interface CachePreview {
  id: string;
  checkedAt: number;
  issues: readonly string[];
  entries: readonly {
    id: string;
    title: string;
    bytes?: number;
    clearable: boolean;
    reason?: string;
  }[];
}
export interface ArchiveSummary {
  checkedAt: number;
  archived: number;
  retained: number;
  failed: number;
}
export interface StoragePort {
  readonly connectionKey: object | undefined;
  restartReadiness(): Promise<unknown>;
  preferences(): Promise<StoragePreferences>;
  directories?(): Promise<StorageDirectories>;
  update(
    revision: number,
    patch: Partial<Omit<StoragePreferences, 'schemaVersion' | 'revision'>>,
  ): Promise<StoragePreferences>;
  usage(): Promise<StorageUsage>;
  reveal(kind: DirectoryKind | 'backup'): Promise<unknown>;
  archiveStatus(): Promise<ArchiveSummary | null>;
  archiveNow(): Promise<ArchiveSummary>;
  scan(days: number, includeUnarchived: boolean): Promise<{ id: string }>;
  scanStatus(id: string): Promise<HistoryScan>;
  cancelScan(id: string): Promise<unknown>;
  schedule(params: {
    scanId: string;
    ids: readonly string[];
    requestId: string;
    backup: boolean;
    acknowledgeNoBackup: boolean;
    acknowledgeUnarchived: boolean;
  }): Promise<CleanupPlan>;
  plan(): Promise<CleanupPlan | null>;
  cancelPlan(id: string): Promise<CleanupPlan>;
  receipts(): Promise<readonly CleanupPlan[]>;
  previewCache(): Promise<CachePreview>;
  clearCache(
    id: string,
    ids: readonly string[],
  ): Promise<{ items: readonly { id: string; status: string; reclaimedBytes?: number }[] }>;
}
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) {
    return '尚未计量';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value)} ${units[unit]}`;
}
