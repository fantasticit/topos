import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, Skeleton, Switch } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { BrowserSettings as Preferences } from '../settings.js';
export function BrowserSettings({ client }: { client: PluginSurfaceClient }) {
  const [value, setValue] = useState<Preferences>();
  const [executable, setExecutable] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const refresh = useCallback(async () => {
    try {
      const next = (await client.callControl('browser-operation.settings.read')) as Preferences;
      setValue(next);
      setExecutable(next.executable);
      setError('');
    } catch {
      setError('浏览器设置读取失败，请重试。');
    }
  }, [client]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const save = async () => {
    if (!value || lock.current) {
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = (await client.callControl('browser-operation.settings.save', {
        expectedRevision: value.revision,
        executable: executable.trim(),
      })) as Preferences;
      setValue(next);
      setExecutable(next.executable);
      setSaved(true);
    } catch {
      setError('设置未保存。请检查程序路径，或重新读取最新设置后重试。');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return (
    <main className="q4-product">
      {error && (
        <div role="alert">
          {error} <Button onClick={() => void refresh()}>重新读取</Button>
        </div>
      )}
      {!value ? (
        <Skeleton active={false} />
      ) : (
        <>
          <SettingsGroup title="本机浏览器">
            <SettingsRow
              title="浏览器程序"
              description="填写本机 Chromium 可执行文件的完整路径。不会自动下载。macOS 需选择应用包内的可执行文件。"
            >
              <Input
                aria-label="浏览器程序"
                value={executable}
                maxLength={4096}
                disabled={busy}
                onChange={(event) => {
                  setExecutable(event.target.value);
                  setSaved(false);
                }}
              />
            </SettingsRow>
            <SettingsRow
              title="浏览器配置"
              description="仅使用此工作区的独立配置。首次打开后请在浏览器窗口中手动登录。"
            >
              <span>专用配置</span>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="操作授权">
            <SettingsRow
              title="每次任务单独授权"
              description="确认目标网站和允许的操作。切换网站后需要重新确认。"
            >
              <Switch checked disabled aria-label="每次任务单独授权" />
            </SettingsRow>
            <SettingsRow
              title="授权有效期"
              description="每次授权最长五分钟。停止会撤销授权并关闭独立浏览器。"
            >
              <span>5 分钟</span>
            </SettingsRow>
          </SettingsGroup>
          <p className="q4-product-note">
            不会读取其他浏览器的登录状态、扩展或下载记录。程序连接状态以任务工作面的实际启动结果为准。
          </p>
          <div className="q4-product-toolbar">
            <span role="status">{saved ? '已保存' : ''}</span>
            <Button
              type="primary"
              loading={busy}
              disabled={!executable.trim()}
              onClick={() => void save()}
            >
              保存
            </Button>
          </div>
        </>
      )}
    </main>
  );
}
