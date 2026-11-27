import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  readDockState,
  restoreDockIcon,
  type DockState,
} from '@/platform/desktop/native-settings.js';

export function DockIconSettings() {
  const [state, setState] = useState<DockState | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void readDockState()
      .then((value) => {
        if (active) {
          setState(value);
        }
      })
      .catch(() => {
        if (active) {
          setError('图标状态暂不可读取，请重新打开设置。');
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const restore = async () => {
    setSaving(true);
    setError('');
    try {
      await restoreDockIcon();
      setState(await readDockState());
    } catch {
      setError('图标未能恢复，请重试。');
    } finally {
      setSaving(false);
    }
  };
  return (
    <SettingsGroup title="桌面外观" id="dock-icon">
      <SettingsRow
        title="Dock 图标"
        description={
          state?.supported
            ? '使用梅莉默认图标。当前发行包未提供其他授权图标。'
            : '当前环境不支持 Dock 图标选择。'
        }
      >
        <Button
          disabled={!state?.supported || !state.choices.includes('default')}
          loading={saving}
          onClick={() => void restore()}
        >
          恢复默认图标
        </Button>
      </SettingsRow>
      {error ? <p role="alert">{error}</p> : null}
    </SettingsGroup>
  );
}
