import type { ProcessContext } from '@topos/core';

/** 通过清单 storageMaintenance 声明登记，平台只认识本协议，不认识提供方的目录。 */
export const STORAGE_MAINTENANCE_KIND = 'storage-maintenance';
export interface StorageSessionRef {
  readonly workspaceId: string;
  readonly sessionId: string;
}
export interface StorageMaintenanceContext {
  readonly process: ProcessContext;
  readonly userId: string;
}
export interface StorageCacheEntry {
  readonly id: string;
  readonly title: string;
  readonly bytes?: number;
  readonly fingerprint: string;
  readonly clearable: boolean;
  readonly reason?: string;
}
export interface StorageMaintenanceContribution {
  readonly protocolVersion: 1;
  /** 未返回明确的空数组时，宿主保留对应历史。 */
  retention?(
    context: StorageMaintenanceContext,
    ref: StorageSessionRef,
  ): Promise<readonly string[]>;
  preview?(context: StorageMaintenanceContext): Promise<readonly StorageCacheEntry[]>;
  clear?(
    context: StorageMaintenanceContext,
    entry: StorageCacheEntry,
  ): Promise<'deleted' | 'changed' | 'in-use'>;
}
