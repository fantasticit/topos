import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { useState } from 'react';
import { Progress } from 'antd';
import { RefreshCw as ArrowsClockwise } from '@topos/ui/icons.js';
import { ActionButton, SettingsGroup, SettingsRow, Switch, TextField } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { formatBytes, type StoragePort, type StoragePreferences } from '../model/types.js';
import { StorageDirectoriesSection } from './StorageDirectoriesSection.js';
import { ArchivePolicySection } from './ArchivePolicySection.js';
import { HistoryMaintenanceSection } from './HistoryMaintenanceSection.js';
import { CacheManagementSection } from './CacheManagementSection.js';
import styles from './storage.module.css';
import { useStorageRead } from './use-storage-read.js';

export function StorageCenter(props: SettingsPageContext & { port: StoragePort | undefined }) {
  const preferences = useStorageRead(props.port, 'preferences', props.visible);
  const directories = useStorageRead(props.port, 'directories', props.visible);
  const prefs = preferences.value;
  if (!props.port) {
    return <p role="status">尚未连接后台服务。连接后可管理本机目录和任务历史。</p>;
  }
  return (
    <div className={styles.page}>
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
      <StorageUsageSection port={props.port} visible={props.visible} preferences={prefs} />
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
function StorageUsageSection({
  port,
  visible,
  preferences,
}: {
  port: StoragePort;
  visible: boolean;
  preferences: StoragePreferences | undefined;
}) {
  const state = useStorageRead(port, 'usage', visible);
  const usage = state.value;
  const busy = state.loading;
  const parts = usage?.parts;
  const threshold = preferences?.historyWarning.thresholdBytes;
  const warning =
    preferences !== undefined &&
    !preferences.historyWarning.muted &&
    threshold !== undefined &&
    parts !== null &&
    parts !== undefined &&
    parts.history >= threshold;
  return (
    <section
      className={styles.usageCard}
      data-settings-section="usage"
      aria-label="本机存储"
      tabIndex={-1}
    >
      <div className={styles.usageCopy}>
        <h3>本机存储空间</h3>
        <p>查看任务历史、备份和其他本机文件的占用。</p>
        {parts ? (
          <Progress
            percent={parts.history + parts.backups + parts.other > 0 ? 100 : 0}
            success={{
              percent:
                parts.history + parts.backups + parts.other > 0
                  ? (parts.history / (parts.history + parts.backups + parts.other)) * 100
                  : 0,
              strokeColor: 'var(--text-readable-secondary)',
            }}
            strokeColor="var(--text-primary)"
            showInfo={false}
            aria-label="已计量存储中任务历史所占比例"
            size={{ height: 8 }}
            trailColor="var(--border-subtle)"
          />
        ) : null}
      </div>
      <div className={styles.usageDetails}>
        <div className={styles.amount}>
          {parts ? formatBytes(parts.history + parts.backups + parts.other) : '—'}
        </div>
        {parts ? null : <small>尚未计量，扫描后可查看本机占用。</small>}
        {parts ? (
          <div className={styles.breakdown}>
            <span>任务历史 {formatBytes(parts.history)}</span>
            <span>维护备份 {formatBytes(parts.backups)}</span>
            <span>其他文件 {formatBytes(parts.other)}</span>
          </div>
        ) : null}
        <ActionButton
          icon={<ArrowsClockwise size={14} aria-hidden="true" />}
          loading={busy}
          onClick={state.retry}
        >
          刷新存储占用
        </ActionButton>
        {usage ? (
          <time className={styles.checkedAt}>
            最近检查：{new Date(usage.checkedAt).toLocaleString()}
          </time>
        ) : null}
      </div>
      {usage?.complete === false ? (
        <p role="status">计量不完整，已知占用仅为下界。请检查文件权限后刷新。</p>
      ) : null}
      {warning ? (
        <p role="status">任务历史已达到提醒阈值。可在下方扫描历史，核对后再决定清理内容。</p>
      ) : null}
      {busy ? <WaitSkeleton label="正在读取存储占用" rows={2} /> : null}
      {state.error ? <p role="alert">存储占用读取失败，请检查后台服务连接后刷新。</p> : null}
    </section>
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
