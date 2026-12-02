import { dockIconAsset } from './dock-icon-assets.js';
import { navigateAppearanceChoice } from './appearance-choice-navigation.js';
import { useCallback, useEffect, useState } from 'react';
import { ActionButton, SettingsRow } from '@topos/ui/v6.js';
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
  const select = async (assetId: string) => {
    if (saving) {
      return;
    }
    setSaving(true);
    setError('');
    try {
      await call('appearance.selectDockIcon', { assetId });
      setState(await read());
    } catch {
      setError('图标未能应用，已保留上次选择。请重试。');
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
  if (state?.supported === false) {
    return null;
  }
  return (
    <SettingsRow title="应用图标" description="选择应用在 Dock 或任务栏中使用的图标。">
      {!state && !error ? <p role="status">正在读取桌面图标…</p> : null}
      {state ? (
        <div
          className="dock-icon-choices"
          role="radiogroup"
          aria-label="应用图标"
          onKeyDown={(event) => navigateAppearanceChoice(event, 'button[data-icon-choice]')}
        >
          {state.choices.map((id) => {
            const asset = dockIconAsset(id);
            return (
              <button
                key={id}
                type="button"
                role="radio"
                data-icon-choice={id}
                aria-label={asset.label}
                title={asset.label}
                aria-checked={state.effectiveAssetId === id}
                disabled={saving}
                onClick={() => void select(id)}
              >
                <img src={asset.url} alt="" draggable={false} />
              </button>
            );
          })}
        </div>
      ) : null}
      {error ? (
        <div role="alert">
          <p>{error}</p>
          <ActionButton disabled={saving} onClick={() => void retry()}>
            重新读取
          </ActionButton>
        </div>
      ) : null}
    </SettingsRow>
  );
}
