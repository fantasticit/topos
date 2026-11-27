import { useCallback, useEffect, useState } from 'react';
import { ActionButton, SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { DockIconState } from '@topos/plugin-ui-api';

type Call = (capability: string, input?: Readonly<Record<string, unknown>>) => Promise<unknown>;
function stateOf(value: unknown): DockIconState {
  const row = value as Partial<DockIconState> | null;
  if (
    !row ||
    typeof row.supported !== 'boolean' ||
    typeof row.effectiveAssetId !== 'string' ||
    !Array.isArray(row.choices) ||
    !row.choices.every((choice) => typeof choice === 'string') ||
    typeof row.additionalAssetsAvailable !== 'boolean'
  ) {
    throw new Error('图标状态无法确认。');
  }
  return row as DockIconState;
}
/** 只消费公开桌面外观桥；资产校验与系统应用由发行壳负责。 */
export function DockIconSettings({ call }: { call: Call }) {
  const [state, setState] = useState<DockIconState | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const read = useCallback(() => call('appearance.dockState').then(stateOf), [call]);
  useEffect(() => {
    let active = true;
    void read()
      .then((value) => {
        if (active) {
          setState(value);
          setError('');
        }
      })
      .catch(() => {
        if (active) {
          setError('桌面图标状态暂不可读取，请重试。');
        }
      });
    return () => {
      active = false;
    };
  }, [read]);
  const restore = async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await call('appearance.selectDockIcon', { assetId: 'default' });
      setState(await read());
    } catch {
      setError('图标未能恢复，请重试。');
    } finally {
      setSaving(false);
    }
  };
  const retry = async () => {
    try {
      setState(await read());
      setError('');
    } catch {
      setError('桌面图标状态暂不可读取，请重试。');
    }
  };
  return (
    <SettingsGroup title="Dock 图标" id="dock-icon">
      {!state && !error ? <p role="status">正在读取桌面图标…</p> : null}
      {state ? (
        <SettingsRow
          title="应用图标"
          description={
            state.supported
              ? '使用梅莉默认图标。当前发行包未提供其他授权图标。'
              : '当前环境不支持 Dock 图标选择。'
          }
        >
          <ActionButton
            disabled={!state.supported || !state.choices.includes('default')}
            loading={saving}
            onClick={() => void restore()}
          >
            恢复默认图标
          </ActionButton>
        </SettingsRow>
      ) : null}
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <ActionButton disabled={saving} onClick={() => void retry()}>
            重新读取
          </ActionButton>
        </div>
      ) : null}
    </SettingsGroup>
  );
}
