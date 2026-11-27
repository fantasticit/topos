export interface MaintenanceFile {
  readonly name: string;
  readonly bytes: number;
  readonly digest: string;
  readonly modifiedAt: number;
}
export interface HistoryFileSnapshot {
  readonly directory: string;
  readonly files: readonly MaintenanceFile[];
  readonly fingerprint: string;
}
export interface HistoryMaintenanceReceipt {
  readonly id: string;
  readonly status: 'completed' | 'partial';
  readonly reclaimedBytes: number;
  readonly items: readonly {
    directory: string;
    status: 'deleted' | 'skipped';
    reason?: 'changed';
  }[];
  readonly backupDirectory?: string;
}
export interface LocalHistoryMaintenancePort {
  receipt(id: string): Promise<HistoryMaintenanceReceipt | undefined>;
  snapshot(directory: string, names: readonly string[]): Promise<HistoryFileSnapshot>;
  execute(
    id: string,
    snapshots: readonly HistoryFileSnapshot[],
    backupDirectory?: string,
  ): Promise<HistoryMaintenanceReceipt>;
  recover(): Promise<void>;
}
