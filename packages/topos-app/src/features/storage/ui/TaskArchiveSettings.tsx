import { useEffect, useState } from 'react';
import { ActionButton } from '@topos/ui/v6.js';
import type { StoragePort, StoragePreferences } from '../model/types.js';
import { ArchivePolicySection } from './ArchivePolicySection.js';

/** 与存储页共用同一偏好版本与写入端口。 */
export function TaskArchiveSettings({
  port,
  visible,
}: {
  port: StoragePort | undefined;
  visible: boolean;
}) {
  const [preferences, setPreferences] = useState<StoragePreferences>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!port || !visible) {
      return;
    }
    let active = true;
    setError(false);
    void port.preferences().then(
      (value) => {
        if (active) {
          setPreferences(value);
        }
      },
      () => {
        if (active) {
          setError(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [port, visible, retry]);
  if (!port) {
    return <p role="status">连接后台服务后可设置自动归档。</p>;
  }
  if (error) {
    return (
      <div role="alert">
        自动归档设置无法读取。
        <ActionButton onClick={() => setRetry((value) => value + 1)}>重试</ActionButton>
      </div>
    );
  }
  return preferences ? (
    <ArchivePolicySection port={port} preferences={preferences} saved={setPreferences} />
  ) : (
    <p role="status">正在读取归档设置…</p>
  );
}
