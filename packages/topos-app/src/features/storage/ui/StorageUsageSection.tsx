import { useState } from 'react';
import { Progress } from 'antd';
import { RefreshCw } from 'lucide-react';
import { ActionButton } from '@topos/ui/v6.js';
import type { SettingsPageContext } from '@/shared/lib/settings-page.js';
import { formatBytes, type StoragePort, type StoragePreferences } from '../model/types.js';
import { useStorageRead } from './use-storage-read.js';
import styles from './storage.module.css';

export function StorageUsageSection({
  port,
  visible,
  preferences,
  navigate,
}: {
  port: StoragePort;
  visible: boolean;
  preferences: StoragePreferences | undefined;
  navigate: SettingsPageContext['navigate'];
}) {
  const state = useStorageRead(port, 'usage', visible);
  const [directoryError, setDirectoryError] = useState(false);
  const usage = state.value;
  const parts = usage?.parts;
  const total = parts ? parts.history + parts.backups + parts.other : undefined;
  const threshold = preferences?.historyWarning.thresholdBytes;
  const warning =
    !preferences?.historyWarning.muted &&
    threshold !== undefined &&
    parts !== null &&
    parts !== undefined &&
    parts.history >= threshold;
  const rows = parts
    ? [
        { title: '任务历史', bytes: parts.history, kind: 'history' },
        { title: '维护备份', bytes: parts.backups, kind: 'backup' },
        { title: '其他文件', bytes: parts.other, kind: 'other' },
      ]
    : [];
  let amount = formatBytes(total);
  if (state.loading) {
    amount = '计算中';
  } else if (state.error || !parts) {
    amount = '无法计量';
  }
  return (
    <section
      className={styles.usageCard}
      data-settings-section="usage"
      aria-label="本机存储空间"
      aria-busy={state.loading}
      tabIndex={-1}
    >
      <div className={styles.usageHeader}>
        <h3>本机存储空间</h3>
        <span
          className={styles.amount}
          data-measured={!state.loading && !state.error && total !== undefined}
          aria-live="polite"
        >
          {amount}
        </span>
        <p>查看任务历史、备份和其他本机文件的占用。</p>
        <ActionButton
          className={styles.refresh ?? ''}
          icon={<RefreshCw size={14} aria-hidden="true" />}
          aria-busy={state.loading}
          disabled={state.loading}
          onClick={state.retry}
        >
          {state.loading ? '正在刷新' : '刷新存储占用'}
        </ActionButton>
      </div>
      {state.error ? (
        <p role="alert">
          {state.error === 'timeout'
            ? '存储占用计算超时，请刷新重试。'
            : '后台服务未能返回存储占用，请检查连接或文件读取权限后刷新重试。'}
        </p>
      ) : null}
      {!state.loading && !state.error && parts ? (
        <div className={styles.breakdown}>
          {rows.map((row) => (
            <div className={styles.usageRow} key={row.kind}>
              <span>{row.title}</span>
              <Progress
                percent={total ? (row.bytes / total) * 100 : 0}
                strokeColor="var(--text-readable-secondary)"
                railColor="var(--border-subtle)"
                showInfo={false}
                size={{ height: 6 }}
                aria-label={`${row.title}占已计量存储的比例`}
              />
              <span className={styles.partAmount}>{formatBytes(row.bytes)}</span>
              {row.kind === 'history' && (
                <ActionButton onClick={() => navigate('storage', 'history')}>管理历史</ActionButton>
              )}
              {row.kind === 'backup' && (
                <ActionButton
                  onClick={() => {
                    setDirectoryError(false);
                    void port.reveal('backup').catch(() => setDirectoryError(true));
                  }}
                >
                  打开目录
                </ActionButton>
              )}
              {row.kind === 'other' && <span className={styles.partHint}>按类别管理</span>}
            </div>
          ))}
        </div>
      ) : null}
      {directoryError ? <p role="alert">备份目录未能打开，请检查目录权限后重试。</p> : null}
      {!state.loading && !state.error && usage?.complete === false ? (
        <p role="status">
          {parts
            ? '计量不完整，已知占用仅为下界。请检查文件权限后刷新。'
            : '当前存储无法计量文件占用。请检查存储服务后刷新重试。'}
        </p>
      ) : null}
      {warning ? (
        <p role="status">任务历史已达到提醒阈值。可在下方扫描历史，核对后再决定清理内容。</p>
      ) : null}
      {usage ? (
        <time className={styles.checkedAt} dateTime={new Date(usage.checkedAt).toISOString()}>
          最近检查：{new Date(usage.checkedAt).toLocaleString()}
        </time>
      ) : null}
    </section>
  );
}
