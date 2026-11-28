import styles from './storage.module.css';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { ActionButton } from '@topos/ui/v6.js';
import type { StoragePort } from '../model/types.js';
import { useStorageRead } from './use-storage-read.js';
import { ArchivePolicySection } from './ArchivePolicySection.js';

/** 与存储页共用同一偏好版本与写入端口。 */
export function TaskArchiveSettings({
  port,
  visible,
}: {
  port: StoragePort | undefined;
  visible: boolean;
}) {
  const state = useStorageRead(port, 'preferences', visible);
  if (!port) {
    return <p role="status">连接后台服务后可设置自动归档。</p>;
  }
  if (state.error) {
    return (
      <div role="alert">
        自动归档设置读取失败，请检查后台服务连接后重试。
        <ActionButton onClick={state.retry}>重试</ActionButton>
      </div>
    );
  }
  return state.value ? (
    <ArchivePolicySection port={port} preferences={state.value} saved={state.saved} />
  ) : (
    <WaitSkeleton className={styles.archiveLoading} label="正在读取归档设置" rows={5} />
  );
}
