import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';
import { useState } from 'react';
import { Switch } from '@topos/ui/controls.js';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import { OperationError } from './OperationError.js';
import type { ExternalAgentPort } from '../model/types.js';

export function IncrementalContextSetting(props: { enabled: boolean; port: ExternalAgentPort }) {
  const [enabled, setEnabled] = useState(props.enabled);
  const [busy, setBusy] = useState(false);
  const showSaving = useWaitIndicator(busy);
  const [error, setError] = useState('');
  const save = async (next: boolean) => {
    setBusy(true);
    try {
      await props.port.setIncrementalContext?.(next);
      setEnabled(next);
      setError('');
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsGroup title="对话发送">
      <SettingsRow
        title="增量发送对话"
        description="只发送尚未确认接收的内容；关闭后每轮发送公开历史，运行记录仍完整保留。"
      >
        <Switch
          aria-label="增量发送对话"
          checked={enabled}
          loading={showSaving}
          aria-busy={busy}
          disabled={busy || !props.port.setIncrementalContext}
          onChange={(next) => void save(next)}
        />
      </SettingsRow>
      {error ? (
        <OperationError
          title="对话发送设置未确认更新"
          error={error}
          guidance="请求未成功完成。请检查连接后重新选择开关；当前显示上次确认的设置。"
        />
      ) : null}
    </SettingsGroup>
  );
}
