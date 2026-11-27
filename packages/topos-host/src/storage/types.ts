/** 三类位置互相独立，仅作为后续新建对象的默认值。 */
export type StorageDirectoryKind = 'dialogue' | 'projects' | 'exports';
export interface StoragePreferences {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly directories: Readonly<Partial<Record<StorageDirectoryKind, string>>>;
  readonly archive: { readonly enabled: boolean; readonly days: 7 | 30 | 90 };
  readonly historyWarning: { readonly thresholdBytes?: number; readonly muted: boolean };
  readonly backupDirectory?: string;
}
