import { useState } from 'react';
import { SettingsGroup, SettingsRow, Switch } from '@topos/ui/v6.js';
import { useSystemSettings } from '../application/system-context.js';
import { useSystemResource } from '../application/use-system-resource.js';
import type { LogPolicy } from '../model/system-types.js';
import { ResourceState } from './SystemPrimitives.js';
export function LogPolicySection({
  visible,
  embedded = false,
}: {
  visible: boolean;
  embedded?: boolean;
}) {
  const { port } = useSystemSettings();
  const state = useSystemResource<LogPolicy>('diagnostics.log-policy.read', {}, visible);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const update = async (patch: Partial<LogPolicy['desired']>) => {
    if (!port || !state.data) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await port.request('diagnostics.log-policy.update', { ...state.data.desired, ...patch });
      await state.reload();
    } catch {
      setError('日志设置未保存，原设置已保留。请检查连接后重试。');
    } finally {
      setSaving(false);
    }
  };
  const rows = (
    <>
      <ResourceState
        {...state}
        error={port === undefined ? '' : state.error}
        retry={() => void state.reload()}
      />
      {error ? <p role="alert">{error}</p> : null}
      <SettingsRow
        title="调试日志"
        description="只记录当前用户的有限结构化操作，不包含对话、文件或凭据。"
      >
        <Switch
          aria-label="调试日志"
          checked={state.data?.desired.debugEnabled ?? false}
          disabled={!state.data || saving}
          onChange={(value) => void update({ debugEnabled: value })}
        />
      </SettingsRow>
      <SettingsRow
        title="异常退出后准备诊断"
        description={
          state.data?.capabilities.crashObservation === 'available'
            ? '下次打开后先预览，仍需手动导出。'
            : '当前无法可靠识别异常退出，此选项暂不可用。'
        }
      >
        <Switch
          aria-label="异常退出后准备诊断"
          checked={state.data?.effective.prepareAfterCrash ?? false}
          disabled={
            !state.data || saving || state.data.capabilities.crashObservation !== 'available'
          }
          onChange={(value) => void update({ prepareAfterCrash: value })}
        />
      </SettingsRow>
    </>
  );
  return embedded ? (
    rows
  ) : (
    <SettingsGroup title="日志设置" id="log-policy">
      {rows}
    </SettingsGroup>
  );
}
