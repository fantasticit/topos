import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow, Switch, TextField } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { type StoragePort, type StoragePreferences } from '../model/types.js';
import { StorageDirectoriesSection } from './StorageDirectoriesSection.js';
import { ArchivePolicySection } from './ArchivePolicySection.js';
import { HistoryMaintenanceSection } from './HistoryMaintenanceSection.js';
import { CacheManagementSection } from './CacheManagementSection.js';
import styles from './storage.module.css';
import { useStorageRead } from './use-storage-read.js';
import { StorageUsageSection } from './StorageUsageSection.js';

export function StorageCenter(props: SettingsPageContext & { port: StoragePort | undefined }) {
  const preferences = useStorageRead(props.port, 'preferences', props.visible);
  const directories = useStorageRead(props.port, 'directories', props.visible);
  const prefs = preferences.value;
  if (!props.port) {
    return <p role="status">尚未连接后台服务。连接后可管理本机目录和任务历史。</p>;
  }
  return (
    <div className={styles.page}>
      <StorageUsageSection
        port={props.port}
        visible={props.visible}
        preferences={prefs}
        navigate={props.navigate}
      />
      {preferences.error || directories.error ? (
        <div role="alert">
          <p>目录设置读取失败，请检查后台服务连接后重试。</p>
          <ActionButton
            onClick={() => {
              preferences.retry();
              directories.retry();
            }}
          >
            重试
          </ActionButton>
        </div>
      ) : null}
      {preferences.loading || directories.loading ? (
        <WaitSkeleton label="正在读取目录设置" rows={3} />
      ) : null}
      {prefs && !directories.loading && !directories.error ? (
        <StorageDirectoriesSection
          port={props.port}
          preferences={prefs}
          directories={directories.value}
          saved={preferences.saved}
          setDirty={props.setDirty}
        />
      ) : null}
      <CacheManagementSection port={props.port} />
      {prefs ? (
        <ArchivePolicySection port={props.port} preferences={prefs} saved={preferences.saved} />
      ) : null}
      <HistoryMaintenanceSection port={props.port} visible={props.visible} />
      {prefs ? (
        <WarningSection
          port={props.port}
          preferences={prefs}
          saved={preferences.saved}
          setDirty={props.setDirty}
        />
      ) : null}
    </div>
  );
}
function WarningSection(props: {
  port: StoragePort;
  preferences: StoragePreferences;
  saved(value: StoragePreferences): void;
  setDirty(dirty: boolean): void;
}) {
  const [threshold, setThreshold] = useState(
    props.preferences.historyWarning.thresholdBytes === undefined
      ? ''
      : String(props.preferences.historyWarning.thresholdBytes / 1e9),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (muted: boolean) => {
    setBusy(true);
    setError('');
    try {
      const bytes = threshold === '' ? undefined : Number(threshold) * 1e9;
      if (bytes !== undefined && (!Number.isSafeInteger(bytes) || bytes < 1e9 || bytes > 1e12)) {
        setError('请输入 1 至 1000 GB 的提醒阈值。');
        return;
      }
      props.saved(
        await props.port.update(props.preferences.revision, {
          historyWarning: { muted, ...(bytes === undefined ? {} : { thresholdBytes: bytes }) },
        }),
      );
      props.setDirty(false);
    } catch {
      setError('提醒设置未保存，请刷新后重试。');
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup title="提醒" id="warning">
      <SettingsRow
        title="任务历史提醒阈值"
        description="达到此大小后提醒查看，不会自动清理。未设置时不提醒。"
      >
        <div className={styles.actions}>
          <TextField
            label="任务历史提醒阈值（GB）"
            type="number"
            min={1}
            max={1000}
            value={threshold}
            onChange={(event) => {
              setThreshold(event.target.value);
              props.setDirty(true);
            }}
          />
          <span>GB</span>
          <ActionButton
            loading={busy}
            onClick={() => {
              void save(props.preferences.historyWarning.muted);
            }}
          >
            保存
          </ActionButton>
        </div>
      </SettingsRow>
      <SettingsRow title="不再提醒" description="只隐藏存储提醒，不影响任何任务和文件。">
        <Switch
          aria-label="不再提醒存储占用"
          checked={props.preferences.historyWarning.muted}
          disabled={busy}
          onChange={(value) => {
            void save(value);
          }}
        />
      </SettingsRow>
      {error ? <p role="alert">{error}</p> : null}
    </SettingsGroup>
  );
}
