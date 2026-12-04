/**
 * 浏览器自动化设置页（本 change 初稿 v1 的 S1、S2）：
 * 第一组「本机浏览器」是状态行与路径行；第二组一行，说明独立资料并提供「打开浏览器」。
 * 状态与路径都以后端答复为准，前端不判可用性；浏览器不可用时第二组整组不出现。
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, Skeleton } from 'antd';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  SETTINGS_OPEN,
  SETTINGS_READ,
  SETTINGS_REDETECT,
  SETTINGS_SAVE,
} from '../settings-methods.js';
import {
  GROUP_TITLE,
  OPEN_BROWSER,
  PROFILE_HINT,
  PROFILE_TITLE,
  READ_AGAIN,
  READ_FAILED,
  SAVE_FAILED,
  type BrowserSettingsView,
} from './browser-status.js';
import { BrowserPathField } from './BrowserPathField.js';
import { BrowserStatusRow } from './BrowserStatusRow.js';

type LoadMethod = typeof SETTINGS_READ | typeof SETTINGS_REDETECT;

function ProfileGroup(props: { readonly opening: boolean; readonly onOpen: () => void }) {
  return (
    <div className="ba-card" data-wallpaper-surface data-browser-profile>
      <SettingsRow title={PROFILE_TITLE} description={PROFILE_HINT}>
        <Button
          className="ba-below"
          data-browser-open
          aria-busy={props.opening}
          aria-disabled={props.opening}
          onClick={props.onOpen}
        >
          {OPEN_BROWSER}
        </Button>
      </SettingsRow>
    </div>
  );
}

export function BrowserSettings({ client }: { client: PluginSurfaceClient }) {
  const [view, setView] = useState<BrowserSettingsView>();
  const [error, setError] = useState('');
  const [reads, setReads] = useState(0);
  const [opening, setOpening] = useState(false);
  const load = useCallback(
    async (method: LoadMethod) => {
      try {
        const next = (await client.callControl(method)) as BrowserSettingsView;
        setView(next);
        if (method === SETTINGS_READ) {
          setReads((count) => count + 1);
        }
        setError('');
      } catch {
        setError(READ_FAILED);
      }
    },
    [client],
  );
  useEffect(() => {
    void load(SETTINGS_READ);
  }, [load]);
  const save = async (executable: string) => {
    if (!view) {
      throw new Error('BROWSER_SETTINGS_NOT_LOADED');
    }
    setError('');
    try {
      const next = (await client.callControl(SETTINGS_SAVE, {
        expectedRevision: view.revision,
        executable,
      })) as BrowserSettingsView;
      setView(next);
      return next;
    } catch (failure) {
      setError(SAVE_FAILED);
      throw failure;
    }
  };
  const open = () => {
    if (opening) {
      return;
    }
    setOpening(true);
    // 启动不了由后端答成「无法启动」这一状态；调用本身失败就重新读取，读不到再由读取失败提示接手。
    client
      .callControl(SETTINGS_OPEN)
      .then(
        (next) => setView(next as BrowserSettingsView),
        () => load(SETTINGS_READ),
      )
      .finally(() => setOpening(false));
  };
  return (
    <main className="ba-settings">
      {error && (
        <div className="ba-alert" role="alert">
          <span>{error}</span>
          <Button onClick={() => void load(SETTINGS_READ)}>{READ_AGAIN}</Button>
        </div>
      )}
      {!view ? (
        <Skeleton active={false} />
      ) : (
        <>
          <SettingsGroup title={GROUP_TITLE}>
            <BrowserStatusRow status={view.status} onRedetect={() => load(SETTINGS_REDETECT)} />
            {/* 只有重新读取才重置输入；保存后保留「已保存」提示。 */}
            <BrowserPathField key={reads} view={view} onSave={save} />
          </SettingsGroup>
          {view.status.available ? <ProfileGroup opening={opening} onOpen={open} /> : null}
        </>
      )}
    </main>
  );
}
