import { useEffect, useState } from 'react';
import { ActionButton, SelectField, SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import type { ArchiveSummary, StoragePort, StoragePreferences } from '../model/types.js';

export function ArchivePolicySection(props: {
  port: StoragePort;
  preferences: StoragePreferences;
  saved(value: StoragePreferences): void;
}) {
  const [summary, setSummary] = useState<ArchiveSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void props.port
      .archiveStatus()
      .then((value) => {
        if (active) {
          setSummary(value);
        }
      })
      .catch(() => {
        if (active) {
          setError('归档记录无法读取，请刷新后重试。');
        }
      });
    return () => {
      active = false;
    };
  }, [props.port]);
  const save = (archive: StoragePreferences['archive']) => {
    setBusy(true);
    setError('');
    void props.port
      .update(props.preferences.revision, { archive })
      .then(props.saved)
      .catch(() => setError('归档政策未保存，请刷新设置后重试。'))
      .finally(() => setBusy(false));
  };
  return (
    <SettingsGroup
      title="自动归档"
      id="archive"
      description="归档仅收起闲置任务，保留任务历史与原文件。运行、等待确认或受到保护的任务不会归档。"
    >
      <SettingsRow title="自动归档闲置任务" description="默认关闭；后台服务运行期间定期检查。">
        <Switch
          aria-label="自动归档闲置任务"
          checked={props.preferences.archive.enabled}
          disabled={busy}
          onChange={(enabled) => save({ ...props.preferences.archive, enabled })}
        />
      </SettingsRow>
      <SettingsRow title="闲置时间超过" description="使用最近一次可核对的活动时间。">
        <SelectField
          label="自动归档闲置时长"
          value={props.preferences.archive.days}
          disabled={busy}
          onChange={(event) =>
            save({ ...props.preferences.archive, days: Number(event.target.value) as 7 | 30 | 90 })
          }
        >
          {[7, 30, 90].map((days) => (
            <option key={days} value={days}>
              {days} 天
            </option>
          ))}
        </SelectField>
      </SettingsRow>
      <SettingsRow
        title="归档检查记录"
        description={
          summary
            ? `最近检查：${new Date(summary.checkedAt).toLocaleString()}；归档 ${summary.archived} 项，保留 ${summary.retained} 项，失败 ${summary.failed} 项。可在已归档任务中恢复。`
            : '尚无归档检查记录。'
        }
      >
        <ActionButton
          disabled={!props.preferences.archive.enabled || busy}
          loading={busy}
          onClick={() => {
            setBusy(true);
            setError('');
            void props.port
              .archiveNow()
              .then(setSummary)
              .catch(() => setError('归档检查未完成，请稍后重试。'))
              .finally(() => setBusy(false));
          }}
        >
          立即检查
        </ActionButton>
      </SettingsRow>
      {error ? <p role="alert">{error}</p> : null}
    </SettingsGroup>
  );
}
