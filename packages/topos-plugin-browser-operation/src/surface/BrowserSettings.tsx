/**
 * 浏览器操作设置页（浏览器侦测 UX 初稿 v1，2026-12-02 已批准）：
 * 「本机浏览器」状态块 + 独立配置说明 →「安装位置」手填兜底 →「操作授权」→ 底注。
 * 状态与路径都以后端答复为准，前端不判可用性。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Skeleton, Switch } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { BrowserSettingsView } from './browser-status.js';
import { BrowserStatusBlock } from './BrowserStatusBlock.js';
import { BrowserPathField } from './BrowserPathField.js';

export function BrowserSettings({ client }: { client: PluginSurfaceClient }) {
  const [view, setView] = useState<BrowserSettingsView>();
  const [error, setError] = useState('');
  const [reads, setReads] = useState(0);
  const lock = useRef(false);
  const load = useCallback(
    async (method: 'read' | 'redetect') => {
      try {
        const next = (await client.callControl(
          `browser-operation.settings.${method}`,
        )) as BrowserSettingsView;
        setView(next);
        if (method === 'read') {
          setReads((count) => count + 1);
        }
        setError('');
      } catch {
        setError('浏览器设置读取失败，请重试。');
      }
    },
    [client],
  );
  useEffect(() => {
    void load('read');
  }, [load]);
  const save = async (executable: string) => {
    if (!view || lock.current) {
      throw new Error('BROWSER_SETTINGS_BUSY');
    }
    lock.current = true;
    setError('');
    try {
      const next = (await client.callControl('browser-operation.settings.save', {
        expectedRevision: view.revision,
        executable,
      })) as BrowserSettingsView;
      setView(next);
      return next;
    } catch (failure) {
      setError('设置未保存。请检查程序路径，或重新读取最新设置后重试。');
      throw failure;
    } finally {
      lock.current = false;
    }
  };
  return (
    <main className="q4-product">
      {error && (
        <div role="alert">
          {error} <Button onClick={() => void load('read')}>重新读取</Button>
        </div>
      )}
      {!view ? (
        <Skeleton active={false} />
      ) : (
        <>
          <SettingsGroup title="本机浏览器">
            <BrowserStatusBlock status={view.status} onRedetect={() => load('redetect')} />
            <SettingsRow
              title="浏览器配置"
              description="仅使用此工作区的独立配置。首次打开后请在浏览器窗口中手动登录。"
            >
              <span>专用配置</span>
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup title="安装位置">
            {/* 只有重新读取才重置输入；保存后保留「已保存」提示。 */}
            <BrowserPathField key={reads} view={view} onSave={save} />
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
          <p className="q4-product-note">不会读取其他浏览器的登录状态、扩展或下载记录。</p>
        </>
      )}
    </main>
  );
}
